"""Stage 2: Parse. The neutral reader and linker. Command: `codexray parse`.

Spec: spec.md §6.

Reads every unique file content once and works out which file uses which, with no
language-specific code. The only per-language input is settings/grammars.yaml.

Reads:   snapshot_files (Stage 1) and file contents by blob_sha.
Writes:  the tables in core/schema/02_parse.sql, and the `parse` part of the manifest's
         `coverage` and `limits`.
Settings: settings/parse.yaml, settings/grammars.yaml.
AI:      none.

How `run` works
- The clone is Stage 1's, in `repos/<repo_id>` under the working directory.
- `reader.read_new_blobs` reads every blob of the run that has no `blobs_read` row. The
  per-file facts depend on the reading settings (`parse.concepts` and the grammars); their
  digest is kept in the manifest. When it differs from the last parse of this run, the
  per-file tables are dropped and created again, and every blob is read again, so facts
  from two settings are never mixed.
- `linker.link_snapshot` links every distinct snapshot commit in `snapshots`, oldest
  first, and `coverage.snapshot_coverage` counts its imports. `links` and
  `parse_coverage` rows of the repo are replaced in one transaction, written sorted.
- The manifest keeps everything Stage 1 wrote. `coverage["parse"]` is replaced and the
  limits that start with `LIMIT_PREFIX` are replaced; both are computed from the
  database only, so a second run writes the same bytes and Stage 1 still finds the run
  complete (same END_SHA and params_hash).

Done when (spec.md §6.8):
  - the four gaps in §6.5 are closed or listed in the coverage record;
  - it runs on all three repos plus one small project in a fourth language;
  - the silent-miss check (§6.6) passes or reports a number on each.
"""

from __future__ import annotations

import hashlib
import json
from collections import Counter
from pathlib import Path
from typing import Any

from codexray.core import contracts, db, runs
from codexray.core.errors import CodeXrayError
from codexray.core.runs import RunPaths
from codexray.parse import coverage as cov
from codexray.parse import linker, reader

LANE = "parse"
SPEC = "§6"

CLONES_DIR = Path("repos")
LIMIT_PREFIX = "Parse: "

# The gaps of spec.md §6.5 and how this stage leaves them.
GAPS = {
    "reexports_with_source": "closed: an export that names a source is stored and linked as an "
    "import",
    "leading_dot_relative_imports": "closed: leading dots resolve from the importing file's "
    "folder, one folder up per extra dot",
    "top_level_functions_as_definitions": "closed: in a file with no class-like definition, "
    "top-level functions are definitions for the same-folder rule",
    "path_aliases_from_project_settings": "open: aliases declared in project settings are not "
    "read; an aliased path still links when its last segments match a file (rule 1)",
}


def _digest(data: Any) -> str:
    text = json.dumps(data, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def reading_digest(settings: dict[str, Any]) -> str:
    """Digest of the settings the per-file facts depend on."""
    return _digest({"concepts": settings["parse"]["concepts"], "grammars": settings["grammars"]})


def _load_manifest(run: RunPaths) -> contracts.Manifest:
    if not run.manifest.is_file() or not run.db.is_file():
        raise CodeXrayError(
            f"the run in {run.root} is not complete; run `codexray ingest` again first"
        )
    try:
        return contracts.Manifest.model_validate(
            json.loads(run.manifest.read_text(encoding="utf-8"))
        )
    except ValueError as exc:
        raise CodeXrayError(f"{run.manifest} is not a valid manifest: {exc}") from exc


def _limits(end: dict[str, cov.LanguageCoverage], gaps_open: list[str]) -> list[str]:
    out = [
        "Linking accuracy is agreement with separate language-specific linkers written for "
        "comparison (spec.md §6.4), not with a compiler: the links are not compiler-checked.",
        "Links made while the program runs are not seen: files loaded by a computed path, "
        "parts wired together in settings files, calls made by name through reflection "
        "(spec.md §6.7). Older-style code that loads files by computed paths shows fewer "
        "links than it has.",
        "An import whose name appears only in comments still counts as a link; this run does "
        "not record which links those are.",
        "Imports of a language's own library are counted apart (imports_platform), from the "
        "patterns in settings; they are neither in the project nor declared dependencies.",
        "Dependencies are compared with imports by name patterns from settings, not by a "
        "package manager, so a library whose import names differ from its declared name, or "
        "one that arrives through another library without being declared, is counted as "
        "unexplained.",
        "An import of a whole folder (a wildcard) or of one of the project's own packages by "
        "its package name makes no link unless its path ends like a file of the project.",
        "The same-folder rule links by name: a name that only happens to match something "
        "defined next door (a field or attribute name, or the original name in an aliased "
        "import) can make a link that is not a use.",
        "A file whose extension has no grammar is not read: it has history facts only and no "
        "links from it.",
    ]
    for gap in gaps_open:
        out.append(f"Open gap of spec.md §6.5: {gap}.")
    for language in sorted(end):
        row = end[language]
        if row.imports_total:
            unexplained = row.counts[cov.UNEXPLAINED]
            out.append(
                f"At END, {unexplained} of {row.imports_total} {language} imports are "
                "unexplained: not linked, not a declared dependency, not the language's own "
                f"library ({row.ambiguous} matched several files equally, {row.no_path} had "
                "no readable path)."
            )
    return [LIMIT_PREFIX + text for text in out]


def _blob_counts(con: Any, repo: str) -> dict[str, int]:
    read, without, not_read, problems = con.execute(
        """
        WITH b AS (
            SELECT r.blob_sha, r.grammar,
                   bool_or(f.language IS NOT NULL) AS has_language
            FROM blobs_read r JOIN snapshot_files f ON f.blob_sha = r.blob_sha
            WHERE f.repo = ? GROUP BY r.blob_sha, r.grammar
        )
        SELECT count(*) FILTER (WHERE grammar IS NOT NULL),
               count(*) FILTER (WHERE grammar IS NULL AND NOT has_language),
               count(*) FILTER (WHERE grammar IS NULL AND has_language),
               (SELECT count(DISTINCT p.blob_sha) FROM read_problems p
                WHERE p.blob_sha IN (SELECT blob_sha FROM b))
        FROM b
        """,
        [repo],
    ).fetchone()
    return {
        "read": read,
        "without_grammar": without,
        "not_read_binary_or_too_large": not_read,
        "with_read_problems": problems,
    }


def _grammars(con: Any, repo: str) -> dict[str, str]:
    rows = con.execute(
        "SELECT DISTINCT r.grammar, r.grammar_version FROM blobs_read r "
        "WHERE r.grammar IS NOT NULL AND r.blob_sha IN "
        "(SELECT blob_sha FROM snapshot_files WHERE repo = ?) ORDER BY 1, 2",
        [repo],
    ).fetchall()
    return {g: v for g, v in rows}


def _no_grammar_at(con: Any, repo: str, snapshot_sha: str) -> dict[str, Any]:
    rows = con.execute(
        "SELECT lower(regexp_extract(path, '(\\.[^./]+)$', 1)) AS ext, count(*) "
        "FROM snapshot_files WHERE repo = ? AND snapshot_sha = ? AND language IS NULL "
        "GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10",
        [repo, snapshot_sha],
    ).fetchall()
    total = con.execute(
        "SELECT count(*) FROM snapshot_files WHERE repo = ? AND snapshot_sha = ? "
        "AND language IS NULL",
        [repo, snapshot_sha],
    ).fetchone()[0]
    return {"files": total, "top_extensions": [[e or "(none)", n] for e, n in rows]}


def run(run: RunPaths, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    manifest = _load_manifest(run)
    repo = manifest.repo
    clone_dir = CLONES_DIR / run.repo_id
    if not clone_dir.is_dir():
        raise CodeXrayError(
            f"the clone {clone_dir} is missing; run `codexray ingest` from this folder first"
        )
    parse_settings = settings["parse"]
    linking = parse_settings["linking"]
    digest = reading_digest(settings)
    previous = (manifest.coverage.get("parse") or {}).get("reading_settings_digest")

    con = db.connect(run.db)
    try:
        if not con.execute("SELECT count(*) FROM snapshots WHERE repo = ?", [repo]).fetchone()[0]:
            raise CodeXrayError(f"the run has no snapshots for {repo}; run `codexray ingest`")
        if previous is not None and previous != digest:
            print("the reading settings changed since the last parse: reading again", flush=True)
            con.execute("BEGIN TRANSACTION")
            for table in reader.TABLES:
                con.execute(f'DROP TABLE "{table}"')
            db.apply_schema(con)
            con.execute("COMMIT")

        print(f"reading file contents of {repo}", flush=True)
        summary = reader.read_new_blobs(con, clone_dir, repo, settings)
        print(
            f"read {summary.blobs_read} new file contents ({summary.already_read} already "
            f"read, {summary.blobs_with_read_problems} new ones with unread regions)",
            flush=True,
        )

        cutter = linker.ImportCutter(linking["import_text"])
        manifests = cov.ManifestReader(clone_dir, parse_settings.get("dependency_manifests") or [])
        platform = cov.Platform(linking.get("platform_imports"))
        shas = linker.snapshot_shas(con, repo)
        end_sha = con.execute(
            "SELECT snapshot_sha FROM snapshots WHERE repo = ? AND role = 'end' "
            "ORDER BY snapshot_date DESC LIMIT 1",
            [repo],
        ).fetchone()
        end_sha = end_sha[0] if end_sha else shas[-1]

        print(f"linking {len(shas)} snapshots", flush=True)
        by_rule_end: Counter[str] = Counter()
        by_rule_all: Counter[str] = Counter()
        end_coverage: dict[str, cov.LanguageCoverage] = {}
        end_manifests: dict[str, Any] = {}
        con.execute("BEGIN TRANSACTION")
        try:
            con.execute("DELETE FROM links WHERE repo = ?", [repo])
            con.execute("DELETE FROM parse_coverage WHERE repo = ?", [repo])
            for sha in shas:
                deps = manifests.at(con, repo, sha)
                result = linker.link_snapshot(
                    con, repo, sha, linking, cutter, cov.KnownOutside(deps, platform)
                )
                counts = cov.snapshot_coverage(result, deps, platform)
                linker.insert_links(con, repo, sha, result.rows)
                cov.insert_coverage(con, repo, sha, counts)
                rules = Counter(r[2] for r in result.rows)
                by_rule_all.update(rules)
                if sha == end_sha:
                    by_rule_end = rules
                    end_coverage = counts
                    end_manifests = {
                        "files": deps.manifests,
                        "unreadable": deps.unreadable,
                        "languages_with_dependencies": sorted(deps.by_language),
                    }
            con.execute("COMMIT")
        except BaseException:
            con.execute("ROLLBACK")
            raise

        blobs = _blob_counts(con, repo)
        grammars = _grammars(con, repo)
        no_grammar = _no_grammar_at(con, repo, end_sha)
        con.execute("CHECKPOINT")
    finally:
        con.close()

    gaps_open = [
        k.replace("_", " ") + " (" + v.split(": ", 1)[1] + ")"
        for k, v in GAPS.items()
        if v.startswith("open")
    ]
    parse_record = {
        "reading_settings_digest": digest,
        "linking_settings_digest": _digest(
            {"linking": linking, "dependency_manifests": parse_settings.get("dependency_manifests")}
        ),
        "grammars": grammars,
        "blobs": blobs,
        "snapshots_linked": len(shas),
        "links": {
            "end": {rule: by_rule_end.get(rule, 0) for rule in linker.RULES},
            "all_snapshots": {rule: by_rule_all.get(rule, 0) for rule in linker.RULES},
        },
        "end": {
            "snapshot_sha": end_sha,
            "languages": {
                language: {
                    **row.row(),
                    "unexplained_ambiguous": row.ambiguous,
                    "unexplained_no_path": row.no_path,
                    "unexplained_most_common": row.top_unexplained(),
                }
                for language, row in end_coverage.items()
            },
            "files_without_grammar": no_grammar,
            "dependency_manifests": end_manifests,
        },
        "gaps": GAPS,
        "accuracy": "agreement with comparison linkers (spec.md §6.4), not compiler-checked",
    }
    kept = [limit for limit in manifest.limits if not limit.startswith(LIMIT_PREFIX)]
    updated = manifest.model_copy(
        update={
            "coverage": {**manifest.coverage, "parse": parse_record},
            "limits": kept + _limits(end_coverage, gaps_open),
        }
    )
    contracts.Manifest.model_validate(contracts.to_plain(updated))
    runs.write_json(run.manifest, contracts.to_plain(updated))

    print(
        "links at END: "
        + ", ".join(f"{rule} {by_rule_end.get(rule, 0)}" for rule in linker.RULES)
        + f"; over all {len(shas)} snapshots: "
        + ", ".join(f"{rule} {by_rule_all.get(rule, 0)}" for rule in linker.RULES),
        flush=True,
    )
    if end_coverage:
        print(
            "imports not explained at END (not linked, not declared, not the language's own "
            "library): "
            + ", ".join(
                f"{language} {row.counts[cov.UNEXPLAINED]} of {row.imports_total}"
                for language, row in end_coverage.items()
                if row.imports_total
            ),
            flush=True,
        )
    print(f"coverage recorded in {run.manifest.relative_to(run.runs_dir)}", flush=True)
