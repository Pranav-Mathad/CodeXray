"""Stage 1: Repository. The history miner. Command: `codexray ingest <repo-url>`.

Spec: spec.md §5.

Turns a repository's history into clean, labelled tables. No code is interpreted here.

Reads:   a Git repository URL; pull requests and issues where the host offers them.
Writes:  the tables in core/schema/01_repository.sql, manifest.json, and the CURRENT
         pointer (core.runs.set_current) that later commands use to find the run.
Settings: settings/repository.yaml.
AI:      none.

Done when (spec.md §5.9):
  - it runs on all three repos with no hand-editing;
  - two runs produce identical tables (compare core.db.fingerprint);
  - any row can be followed to a commit or file on the host.

How `run` works
- The clone lives in `repos/<repo_id>` under the working directory and is reused as it is.
- END_SHA is the pin in `repos.yaml` (working directory) when it lists the repo id, else
  the clone's head. It is never moved after that.
- `params_hash` covers the `git log` command actually used (with the merge-heavy
  decision), the tool versions (git, this package and a digest of this stage's source,
  the interpreter's minor version, the packages in `run.versioned_packages` and the grammar
  packages in grammars.yaml) and all settings in a canonical JSON form.
- A run is complete when its `manifest.json` exists, is a valid manifest for the same
  END_SHA and `params_hash`, and the database file is there. The manifest is written
  last, so an interrupted run is never complete; the next run starts it again.
- After the history pass and the snapshots, `ignore-revs.txt` is written to the run folder
  and every production file at END is blamed with it (origin.write_line_origin). Each line
  range is credited to its landed change (the first-parent commit that brought the blamed
  commit into the mainline) and gets that change's era and AI label.
- Pull requests are fetched only for the changes in `structural_events`, up to the bound
  in `prs` settings, from the configured host and only with a token
  (origin.write_prs). They are cached in `pr-cache/` in the run folder, which the cleanup
  of an interrupted run keeps, so a re-run needs no network. Without a token, on another
  host or without network, `prs` is empty or partial and the run is still complete.
- A complete run is not redone, with one exception: when its manifest says pull requests
  are missing (`coverage["prs"]["not_fetched"]` above 0) and a token is now set, the
  missing ones are fetched into the same cache and the `prs` table is rewritten
  (_top_up_prs). Of the manifest only the pull-request parts change: `coverage["prs"]`,
  the `prs` count in `coverage["rows"]` and the pull-request limits, in place. What later
  stages added is kept as it is, and the result is the same as a run that had the token
  from the start.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from collections.abc import Mapping
from importlib import metadata, resources
from pathlib import Path
from typing import Any
from urllib.parse import urlparse, urlunparse

import yaml

from codexray import __version__
from codexray.core import contracts, db, runs
from codexray.core.errors import CodeXrayError
from codexray.core.runs import RunPaths
from codexray.repository import git, history, origin, snapshots

LANE = "repository"
SPEC = "§5"

CLONES_DIR = Path("repos")
PINS_FILE = Path("repos.yaml")
IGNORE_REVS_FILE = "ignore-revs.txt"
STAGE_TABLES = (*snapshots.TABLES, *history.TABLES, "line_origin", "prs")


# --- Pinning -----------------------------------------------------------------------------


def _pin(repo_id: str) -> dict[str, Any] | None:
    """The entry for `repo_id` in `repos.yaml` in the working directory, if any."""
    if not PINS_FILE.is_file():
        return None
    data = yaml.safe_load(PINS_FILE.read_text(encoding="utf-8")) or {}
    for entry in data.get("repos") or []:
        if entry.get("id") == repo_id:
            return entry
    return None


def _is_local(repo_url: str) -> bool:
    return "://" not in repo_url and Path(repo_url).exists()


def repo_name(repo_url: str, repo_id: str) -> str:
    """`owner/name` from a URL; the repo id for a local path or a URL without an owner."""
    if _is_local(repo_url) or repo_url.startswith("file://"):
        return repo_id
    path = urlparse(repo_url).path if "://" in repo_url else repo_url.split(":", 1)[-1]
    parts = [p for p in path.strip("/").removesuffix(".git").split("/") if p]
    return "/".join(parts[-2:]) if len(parts) >= 2 else repo_id


def public_url(repo_url: str) -> str:
    """The URL as recorded in the manifest: without credentials, and never a local path
    (a local folder is recorded by its name only)."""
    if _is_local(repo_url):
        return f"local:{Path(repo_url).resolve().name}"
    if "://" in repo_url:
        parts = urlparse(repo_url)
        host = parts.hostname or ""
        if parts.port:
            host = f"{host}:{parts.port}"
        return urlunparse(parts._replace(netloc=host))
    return repo_url


# --- params_hash -------------------------------------------------------------------------


def _source_digest() -> str:
    """SHA-256 over this stage's source files and its schema, so changed code is a new run."""
    digest = hashlib.sha256()
    package = resources.files("codexray.repository")
    files = sorted((f for f in package.iterdir() if f.name.endswith(".py")), key=lambda f: f.name)
    schema = resources.files("codexray.core") / "schema" / "01_repository.sql"
    for item in [*files, schema]:
        digest.update(item.name.encode("utf-8") + b"\0" + item.read_bytes() + b"\0")
    return digest.hexdigest()


def _distribution_version(name: str) -> str:
    try:
        return metadata.version(name)
    except metadata.PackageNotFoundError:
        return "not installed"


def tool_versions(settings: Mapping[str, Any]) -> dict[str, str]:
    """Versions of every tool that can change what Stage 1 or Stage 2 writes."""
    modules = sorted({entry["module"] for entry in settings["grammars"]["by_extension"].values()})
    owners = metadata.packages_distributions()
    names = set(settings["repository"]["run"]["versioned_packages"])
    for module in modules:
        names.update(owners.get(module) or [module.replace("_", "-")])
    versions = {name: _distribution_version(name) for name in sorted(names)}
    versions.update(
        {
            "git": git.version(),
            "codexray": __version__,
            "codexray.repository source": _source_digest(),
            sys.implementation.name: f"{sys.version_info.major}.{sys.version_info.minor}",
        }
    )
    return dict(sorted(versions.items()))


def plain_settings(settings: Mapping[str, Any]) -> dict[str, Any]:
    """The settings as plain JSON data (dates become ISO text)."""
    return json.loads(json.dumps(settings, sort_keys=True, default=str, ensure_ascii=False))


def settings_text(settings: Mapping[str, Any]) -> str:
    """All settings in a canonical form: comments and layout of the YAML do not count."""
    return json.dumps(plain_settings(settings), sort_keys=True, separators=(",", ":"))


def git_command(clone_dir: Path, end_sha: str, settings: Mapping[str, Any]) -> list[str]:
    """The history pass's git command, as `history.mine` will run it."""
    total, merges = history.merge_counts(clone_dir, end_sha)
    merge_heavy = history.is_merge_heavy(total, merges, settings)
    return [
        *git.config_args(git.PINNED_CONFIG),
        *history.log_config(settings, end_sha),
        "log",
        *history.log_args(settings, merge_heavy),
        history.LOG_FORMAT,
        end_sha,
    ]


# --- The run folder ----------------------------------------------------------------------


def is_complete(run: RunPaths) -> bool:
    """True when the run's manifest was written for this END_SHA and params_hash."""
    if not (run.manifest.is_file() and run.db.is_file()):
        return False
    try:
        manifest = contracts.Manifest.model_validate(
            json.loads(run.manifest.read_text(encoding="utf-8"))
        )
    except ValueError:
        return False
    return manifest.end_sha == run.end_sha and manifest.params_hash == run.params_hash


def _clear_partial(run: RunPaths) -> None:
    """Remove what an interrupted run may have left, so the run starts from nothing."""
    for path in (
        run.manifest,
        run.manifest.with_name(run.manifest.name + ".tmp"),
        run.db,
        run.db.with_name(run.db.name + ".wal"),
        run.root / IGNORE_REVS_FILE,
        run.root / (IGNORE_REVS_FILE + ".tmp"),
    ):
        path.unlink(missing_ok=True)


def _replace_block(items: list[str], old: list[str], new: list[str]) -> list[str]:
    """`items` with the run of `old` replaced by `new` at the same place."""
    if not old:
        raise CodeXrayError("the manifest names no pull-request limits to replace")
    for start in range(len(items) - len(old) + 1):
        if items[start : start + len(old)] == old:
            return [*items[:start], *new, *items[start + len(old) :]]
    raise CodeXrayError(
        "the manifest's pull-request limits are not the ones this run wrote; run ingest in a "
        "new runs folder"
    )


def _top_up_prs(
    run: RunPaths, repo: str, repo_url: str, settings: Mapping[str, Any]
) -> tuple[origin.PrSummary, origin.PrSummary] | None:
    """Fetch the pull requests a complete run is missing, when a token is now set.

    Returns (before, after), or None when there is nothing to do: no token, or none
    missing. Only the `prs` table and the pull-request parts of the manifest change.
    """
    config = settings["repository"]["prs"]
    if not (os.environ.get(str(config["token_env"])) or "").strip():
        return None
    manifest = contracts.Manifest.model_validate(
        json.loads(run.manifest.read_text(encoding="utf-8"))
    )
    coverage = manifest.coverage.get("prs") or {}
    if int(coverage.get("not_fetched") or 0) <= 0:
        return None
    before = origin.PrSummary.from_coverage(coverage)

    con = db.connect(run.db)
    try:
        after = origin.write_prs(con, repo, repo_url, run.root, settings)
        stored = con.execute("SELECT count(*) FROM prs WHERE repo = ?", [repo]).fetchone()[0]
        con.execute("CHECKPOINT")
    finally:
        con.close()

    rows = {**(manifest.coverage.get("rows") or {}), "prs": stored}
    updated = manifest.model_copy(
        update={
            "coverage": {**manifest.coverage, "prs": after.coverage(), "rows": rows},
            "limits": _replace_block(manifest.limits, before.limits, after.limits),
        }
    )
    runs.write_json(run.manifest, contracts.to_plain(updated))
    return before, after


def _ignore_revs_text(shas: list[str]) -> str:
    header = (
        "# Commits labelled as planned restructuring (spec.md section 5.3), one per line.\n"
        "# For `git blame --ignore-revs-file`.\n"
    )
    return header + "".join(f"{sha}\n" for sha in shas)


def _row_counts(con: Any, repo: str) -> dict[str, int]:
    return {
        table: con.execute(f'SELECT count(*) FROM "{table}" WHERE repo = ?', [repo]).fetchone()[0]
        for table in sorted(STAGE_TABLES)
    }


def _limits(
    summary: history.HistorySummary,
    snap: snapshots.SnapshotSummary,
    pinned_by: str,
    lines: origin.LineOriginSummary,
    pulls: origin.PrSummary,
) -> list[str]:
    out = [
        f"END_SHA is {summary.end_sha}, taken from {pinned_by}; every table holds history up "
        "to that commit only.",
        "One first-parent commit is one landed change; time windows use the committer date "
        "in UTC, measured from END's date.",
    ]
    share = summary.first_parent_merges / summary.first_parent_commits
    if summary.merge_heavy:
        out.append(
            f"The mainline is merge-heavy ({share:.0%} of first-parent commits are merges), so "
            "each merge is diffed against its first parent."
        )
    else:
        out.append(
            f"The mainline is not merge-heavy ({share:.0%} of first-parent commits are "
            "merges), so no extra diff option was added."
        )
    if summary.unresolved_renames:
        out.append(
            f"{summary.unresolved_renames} file changes could not be followed to a path at END "
            "and are mapped to <deleted>."
        )
    if summary.duplicate_paths:
        out.append(
            f"{summary.duplicate_paths} paths were listed twice in one commit's diff and were "
            "merged into one row."
        )
    for warning in summary.git_warnings:
        out.append(f"git reported during the history pass: {warning}")
    out += snap.limits
    out += [
        "AI markers are a minimum: tools can be set to leave none. A change without an "
        "explicit marker is labelled no AI signal; that does not say who wrote it.",
        "The detected adoption date describes when markers appear; with three repositories "
        "and no comparison group, the before-and-after view describes and does not show "
        "cause.",
        "A file whose extension has no grammar gets history-only facts (no language).",
    ]
    out += lines.limits
    out += pulls.limits
    return out


# --- Entry point -------------------------------------------------------------------------


def run(repo_url: str, repo_id: str, runs_dir: Path, settings: dict[str, Any]) -> RunPaths:
    """Entry point called by the command line. Safe to re-run."""
    clone_dir = CLONES_DIR / repo_id
    reused = clone_dir.is_dir() and any(clone_dir.iterdir())
    print(f"{'using the clone in' if reused else 'cloning into'} {clone_dir}", flush=True)
    git.clone(repo_url, clone_dir, settings)

    pin = _pin(repo_id)
    if pin is not None:
        end_sha = git.require_sha(str(pin["end_sha"]))
        repo = str(pin["name"])
        pinned_by = f"the pin in {PINS_FILE}"
        if not git.has_commit(clone_dir, end_sha):
            raise CodeXrayError(
                f"{PINS_FILE} pins '{repo_id}' to {end_sha}, but the clone in {clone_dir} "
                "does not contain that commit. Check the pin, or remove the clone and run again."
            )
    else:
        end_sha = git.head_commit(clone_dir)
        repo = repo_name(repo_url, repo_id)
        pinned_by = "the clone's head"
    print(f"pinned {repo} at {end_sha} ({pinned_by})", flush=True)

    command = git_command(clone_dir, end_sha, settings)
    versions = tool_versions(settings)
    params_hash = runs.compute_params_hash(
        git_flags=command, tool_versions=versions, settings_text=settings_text(settings)
    )
    run_paths = runs.run_paths(runs_dir, repo_id, end_sha, params_hash)

    if is_complete(run_paths):
        runs.set_current(run_paths)
        topped = _top_up_prs(run_paths, repo, repo_url, settings)
        if topped is None:
            print(f"already complete, nothing to do: {run_paths.root}", flush=True)
            return run_paths
        before, after = topped
        still = f", {after.not_fetched} still missing" if after.not_fetched else ""
        print(
            f"already complete; fetched {after.stored - before.stored} of the "
            f"{before.not_fetched} missing pull requests ({after.stored} of {after.asked} now "
            f"stored{still}): {run_paths.root}",
            flush=True,
        )
        return run_paths

    _clear_partial(run_paths)
    con = db.connect(run_paths.db)
    try:
        print("reading the history", flush=True)
        summary = history.mine(con, clone_dir, repo, end_sha, settings)
        if summary.log_command != command:
            raise CodeXrayError("the history pass ran a different git command than was hashed")
        print("listing files at each snapshot", flush=True)
        snap = snapshots.write(con, clone_dir, repo, end_sha, settings)
        revs = history.ignore_revs(con, repo)
        ignore_file = run_paths.root / IGNORE_REVS_FILE
        runs.write_text_atomic(ignore_file, _ignore_revs_text(revs))
        print("blaming the production files at END", flush=True)
        lines = origin.write_line_origin(
            con, clone_dir, repo, end_sha, ignore_file, len(revs), settings
        )
        print("reading pull requests", flush=True)
        pulls = origin.write_prs(con, repo, repo_url, run_paths.root, settings)
        counts = _row_counts(con, repo)
        bots, strong = con.execute(
            "SELECT count(*) FILTER (WHERE is_bot), "
            "count(*) FILTER (WHERE ai_label = 'ai_attributed' AND ai_strength = 'strong') "
            "FROM commits WHERE repo = ?",
            [repo],
        ).fetchone()
        con.execute("CHECKPOINT")
    finally:
        con.close()

    adoption = summary.adoption.as_dict()
    manifest = contracts.Manifest(
        repo_id=repo_id,
        repo=repo,
        repo_url=public_url(repo_url),
        end_sha=end_sha,
        params_hash=params_hash,
        tool_versions=versions,
        settings=plain_settings(settings),
        coverage={
            "end": {
                "sha": end_sha,
                "committer_date": summary.end_committer_date.isoformat(),
                "pinned_by": "repos.yaml" if pin is not None else "clone head",
            },
            "history": {
                "first_parent_commits": summary.first_parent_commits,
                "first_parent_merges": summary.first_parent_merges,
                "merge_heavy": summary.merge_heavy,
                "log_command": summary.log_command,
                "unresolved_renames": summary.unresolved_renames,
                "duplicate_paths": summary.duplicate_paths,
                "git_warnings": summary.git_warnings,
                "bot_commits": bots,
                "strong_ai_attributed_commits": strong,
            },
            "adoption": adoption,
            "snapshots": snap.coverage(),
            "ignore_revs": {"file": IGNORE_REVS_FILE, "commits": len(revs)},
            "line_origin": lines.coverage(),
            "prs": pulls.coverage(),
            "rows": counts,
        },
        limits=_limits(summary, snap, pinned_by, lines, pulls),
    )
    runs.write_json(run_paths.manifest, contracts.to_plain(manifest))
    runs.set_current(run_paths)

    end = snap.snapshots[-1] if snap.snapshots else None
    print(
        f"history: {summary.first_parent_commits} first-parent commits "
        f"({bots} bot, {strong} with a strong AI marker), "
        f"merge-heavy: {'yes' if summary.merge_heavy else 'no'}",
        flush=True,
    )
    if end is not None:
        print(
            f"snapshots: {len(snap.snapshots)}, END has {end.file_count} files and "
            f"{end.line_count} lines",
            flush=True,
        )
    print(
        f"line origin: {lines.files_blamed} files, {lines.ranges} ranges, {lines.lines} lines "
        f"({lines.lines_left_out} left out)",
        flush=True,
    )
    print(f"pull requests: {pulls.asked} asked for, {pulls.stored} stored", flush=True)
    detected = adoption["detected_date"] or "none"
    print(f"adoption: sponsor date {adoption['sponsor_date']}, detected {detected}", flush=True)
    print(f"run written to {run_paths.root}", flush=True)
    return run_paths
