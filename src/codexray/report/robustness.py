"""The stability table: how much the ranking moves under the five tests of spec.md §11.3.

Run after `codexray report`: `make robustness REPO=<id>`. It writes robustness.json in the
run folder and runs `codexray report` again, so report.json carries the table.

Every test is compared with the baseline: the final order of the findings at END, built
from the run as it is, without AI text (the AI never moves a finding). The measures are
the share of the first 5 and of the first 10 that both orders hold, and rank-biased
overlap at p = 0.9 over the whole order (`report.stability`).

- identical_rerun: a copy of the run's database goes through `codexray analyze` again and
  is ranked again. Also recorded: whether the findings come out byte for byte the same,
  and whether every analyze table has the same fingerprint (`core.db.fingerprint`).
- fresh_ai_run: the order with the stored AI verdicts against the order without them.
  The AI cannot move a finding, so this is 1.0 by design; what it measures is recorded
  beside it: each judged finding has several votes, each a separate gateway call with its
  own sample, and their agreement is counted. No new call is made here.
- commits_removed_5pct: a copy of the database with a seeded share of the commits removed
  from `commits` and `file_changes`, the two history tables analyze and report read, goes
  through `codexray analyze`. The map is not touched: it does not depend on history.
- end_date_minus_1_month: the whole pipeline again with END pinned to the last mainline
  commit before 00:00 UTC on END's date one month earlier, in its own working folder
  under the run folder (its own repos.yaml; repos/ and rules/ are links to the real ones).
  The facts read for each file content are copied from this run before parsing, so only
  file contents this run never read are read; they depend on the content and the reading
  settings alone.
- weights_changed_20pct: each of the three weights raised and lowered by the share,
  renormalised (`report.stability.weight_variants`). The row holds the variant that kept
  the fewest of the top 5 (then of the top 10, then the lowest overlap); all six are kept.

Finding ids name the repo, the type and the targets, and no commit, so the same finding
has the same id in every variant.

Settings: settings/report.yaml (`stability`).
"""

from __future__ import annotations

import copy
import json
import shutil
import subprocess
import sys
from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import yaml

from codexray.core import contracts, db, runs
from codexray.core.errors import CodeXrayError
from codexray.core.runs import RunPaths
from codexray.report.stability import drop_sample, rbo, top_k_overlap, weight_variants

TESTS = (
    "identical_rerun",
    "fresh_ai_run",
    "commits_removed_5pct",
    "end_date_minus_1_month",
    "weights_changed_20pct",
)
VARIANTS_DIR = "robustness"
BLOB_TABLES = ("blobs_read", "definitions", "imports", "names_used", "functions", "read_problems")
CLI = "from codexray.cli import app; app()"


def ranking_of(
    run: RunPaths, settings: Mapping[str, Any], judgements: Mapping[str, Any] | None = None
) -> tuple[list[str], str]:
    """Finding ids in final order, and the findings as canonical JSON."""
    from codexray.decisions import registry
    from codexray.model.rollup import load_tree
    from codexray.report import assemble, line_shares

    manifest = contracts.Manifest.model_validate(json.loads(run.manifest.read_text("utf-8")))
    decisions = {d.id: d for d in registry.load_decisions(run.decisions)}
    con = db.connect(run.db, read_only=True)
    try:
        end = next((s for s in assemble.snapshots(con, manifest.repo) if s.role == "end"), None)
        if end is None:
            raise CodeXrayError(f"{run.root} has no END snapshot")
        tree = load_tree(con, manifest.repo, end.sha)
        origin = line_shares.load(con, manifest, end.sha, settings)
        findings, _ = assemble.assemble(
            con, manifest, settings, decisions, tree, end, dict(judgements or {}), origin
        )
    finally:
        con.close()
    text = runs.canonical_json(contracts.to_plain(contracts.FindingsFile(findings=findings)))
    return [f.id for f in findings], text


def compare(test: str, base: Sequence[str], other: Sequence[str], p: float) -> dict[str, Any]:
    """One stability row: shares of the top 5 and top 10 kept, and rank-biased overlap."""

    def share(k: int) -> float:
        n = min(k, len(base))
        return round(top_k_overlap(base, other, k) / n, 6) if n else 1.0

    return {
        "test": test,
        "top5_overlap": share(5),
        "top10_overlap": share(10),
        "rbo": round(rbo(list(base), list(other), p), 6),
        "top10": list(other[:10]),
    }


def measure(run: RunPaths, settings: dict[str, Any]) -> dict[str, Any]:
    """Every test of spec.md §11.3 on `run`, as the content of robustness.json."""
    from codexray import analyze
    from codexray.report import assemble

    cfg = settings["report"]["stability"]
    p = float(cfg["rbo_p"])
    base, base_text = ranking_of(run, settings)
    rows: list[dict[str, Any]] = []

    print("robustness: identical re-run (analyze and rank a copy)", flush=True)
    variant = _copy_run(run, "identical_rerun")
    analyze.run(variant, settings)
    order, text = ranking_of(variant, settings)
    row = compare("identical_rerun", base, order, p)
    row["same_findings_bytes"] = text == base_text
    row["tables_differing"] = _differing_tables(run, variant, list(analyze.TABLES))
    rows.append(row)
    _drop(variant)

    print("robustness: fresh AI run (order with and without the AI verdicts)", flush=True)
    judgements = assemble.load_ai_judgements(run.judgements)
    order, _ = ranking_of(run, settings, judgements)
    row = compare("fresh_ai_run", base, order, p)
    row["verdict_votes"] = _vote_agreement(judgements)
    rows.append(row)

    print("robustness: 5% of commits removed (analyze a copy with less history)", flush=True)
    variant = _copy_run(run, "commits_removed_5pct")
    removed = _remove_commits(
        variant, float(cfg["commit_drop_share"]), int(cfg["commit_drop_seed"])
    )
    analyze.run(variant, settings)
    order, _ = ranking_of(variant, settings)
    row = compare("commits_removed_5pct", base, order, p)
    row |= {"commits_removed": removed, "seed": int(cfg["commit_drop_seed"])}
    rows.append(row)
    _drop(variant)

    print("robustness: END moved back one month (the whole pipeline)", flush=True)
    variant, end_sha, end_day = _shifted_run(run, settings, int(cfg["end_date_shift_months"]))
    order, _ = ranking_of(variant, settings)
    row = compare("end_date_minus_1_month", base, order, p)
    row |= {"end_sha": end_sha, "end_date": end_day}
    rows.append(row)

    print("robustness: each weight changed by 20% (rank again)", flush=True)
    weights = settings["report"]["ranking"]["weights"]
    variants = []
    for moved in weight_variants(weights, float(cfg["weight_change_share"])):
        changed = copy.deepcopy(settings)
        changed["report"]["ranking"]["weights"] = moved
        order, _ = ranking_of(run, changed)
        variants.append(compare("weights_changed_20pct", base, order, p) | {"weights": moved})
    worst = min(variants, key=lambda r: (r["top5_overlap"], r["top10_overlap"], r["rbo"]))
    rows.append({k: v for k, v in worst.items() if k != "weights"} | {"variants": variants})

    target = int(cfg["target_top5_unchanged"])
    return {
        "schema": "codexray.robustness/1",
        "end_sha": run.end_sha,
        "baseline_top10": base[:10],
        "findings": len(base),
        "target_top5_unchanged": target,
        "tests": [r | {"target_met": round(r["top5_overlap"] * 5) >= target} for r in rows],
    }


def stability_rows(path: Path) -> list[contracts.StabilityRow]:
    """The stability table for report.json, from robustness.json; [] when not measured."""
    if not path.is_file():
        return []
    tests = json.loads(path.read_text("utf-8")).get("tests") or []
    return [
        contracts.StabilityRow(
            test=t["test"],
            top5_overlap=t["top5_overlap"],
            top10_overlap=t["top10_overlap"],
            rbo=t["rbo"],
        )
        for t in tests
    ]


def _variant_dir(run: RunPaths, test: str) -> Path:
    return run.root / VARIANTS_DIR / test


def _copy_run(run: RunPaths, test: str) -> RunPaths:
    folder = _variant_dir(run, test)
    shutil.rmtree(folder, ignore_errors=True)
    variant = RunPaths(folder / "runs", run.repo_id, run.end_sha, run.params_hash)
    variant.root.mkdir(parents=True)
    shutil.copyfile(run.manifest, variant.manifest)
    shutil.copyfile(run.db, variant.db)
    return variant


def _drop(variant: RunPaths) -> None:
    shutil.rmtree(variant.runs_dir.parent, ignore_errors=True)


def _differing_tables(run: RunPaths, variant: RunPaths, tables: list[str]) -> list[str]:
    prints = []
    for paths in (run, variant):
        con = db.connect(paths.db, read_only=True)
        try:
            prints.append(db.fingerprint(con, tables))
        finally:
            con.close()
    return sorted(t for t in tables if prints[0].get(t) != prints[1].get(t))


def _vote_agreement(judgements: Mapping[str, contracts.Judgement]) -> dict[str, Any] | None:
    """How often the separate votes on one finding agree with the verdict they gave."""
    voted = [j for j in judgements.values() if j.votes]
    if not voted:
        return None
    votes = sum(len(j.votes) for j in voted)
    return {
        "findings_judged": len(voted),
        "findings_all_votes_agree": sum(1 for j in voted if len(set(j.votes)) == 1),
        "votes": votes,
        "votes_matching_the_verdict": sum(v == j.verdict for j in voted for v in j.votes),
    }


def _remove_commits(variant: RunPaths, share: float, seed: int) -> int:
    con = db.connect(variant.db)
    try:
        shas = [r[0] for r in con.execute("SELECT sha FROM commits ORDER BY sha").fetchall()]
        kept = set(drop_sample(shas, share, seed))
        gone = sorted(set(shas) - kept)
        con.execute("CREATE TEMP TABLE removed (sha VARCHAR)")
        con.executemany("INSERT INTO removed VALUES (?)", [(s,) for s in gone])
        for table in ("file_changes", "commits"):
            con.execute(f"DELETE FROM {table} WHERE sha IN (SELECT sha FROM removed)")
    finally:
        con.close()
    return len(gone)


def _months_back(day: date, months: int) -> date:
    year, month = divmod(day.year * 12 + day.month - 1 - months, 12)
    month += 1
    last = (date(year + month // 12, month % 12 + 1, 1) - timedelta(days=1)).day
    return date(year, month, min(day.day, last))


def _shifted_run(run: RunPaths, settings: dict[str, Any], months: int) -> tuple[RunPaths, str, str]:
    from codexray import analyze, model, parse
    from codexray.repository import CLONES_DIR, git, snapshots

    manifest = contracts.Manifest.model_validate(json.loads(run.manifest.read_text("utf-8")))
    clone_dir = CLONES_DIR / run.repo_id
    chain = snapshots.first_parent_chain(clone_dir, run.end_sha)
    end_day = datetime.fromtimestamp(chain[0][0], tz=UTC).date()
    day = _months_back(end_day, months)
    cutoff = int(datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp())
    end_sha = next((sha for ts, sha in chain if ts < cutoff), None)
    if end_sha is None:
        raise CodeXrayError(f"no mainline commit before {day}")

    folder = _variant_dir(run, "end_date_minus_1_month")
    folder.mkdir(parents=True, exist_ok=True)
    for name, target in (("repos", CLONES_DIR), ("rules", Path("rules"))):
        link = folder / name
        if not link.is_symlink():
            link.unlink(missing_ok=True)
            if target.is_dir():
                link.symlink_to(target.resolve(), target_is_directory=True)
    pin = {"id": run.repo_id, "name": manifest.repo, "url": manifest.repo_url, "end_sha": end_sha}
    runs.write_text_atomic(folder / "repos.yaml", yaml.safe_dump({"repos": [pin]}, sort_keys=False))
    # The clone's own origin: ingest reuses a clone only when given the URL it came from.
    origin = git.run(clone_dir, ["config", "--get", "remote.origin.url"], check=False)
    url = origin.stdout.decode("utf-8").strip() or manifest.repo_url
    done = subprocess.run(
        [sys.executable, "-c", CLI, "ingest", url, "--id", run.repo_id],
        cwd=folder,
        check=False,
    )
    if done.returncode != 0:
        raise CodeXrayError(f"ingest at {end_sha} failed with exit code {done.returncode}")
    variant = runs.current_run(folder / "runs", run.repo_id)

    con = db.connect(variant.db)
    try:
        con.execute(f"ATTACH '{run.db.resolve()}' AS source (READ_ONLY)")
        for table in BLOB_TABLES:
            con.execute(
                f'INSERT INTO "{table}" SELECT * FROM source."{table}" s WHERE s.blob_sha IN '
                f"(SELECT DISTINCT blob_sha FROM snapshot_files) AND s.blob_sha NOT IN "
                f'(SELECT blob_sha FROM "{table}")'
            )
        con.execute("DETACH source")
    finally:
        con.close()
    parse.run(variant, settings)
    model.run(variant, settings)
    analyze.run(variant, settings)
    return variant, end_sha, day.isoformat()


def main(argv: Sequence[str] | None = None) -> None:
    """`make robustness REPO=<id>`: measure, write robustness.json, then build the report."""
    from codexray import report
    from codexray.core import settings as settings_module

    args = list(sys.argv[1:] if argv is None else argv)
    if len(args) != 1:
        raise SystemExit("usage: make robustness REPO=<repo id>")
    settings = settings_module.load()
    run = runs.current_run(runs.DEFAULT_RUNS_DIR, args[0])
    try:
        result = measure(run, settings)
    except CodeXrayError as error:
        raise SystemExit(f"codexray: {error}") from error
    runs.write_json(run.robustness, result)
    report.run(run, settings)
    for row in result["tests"]:
        print(
            f"{row['test']}: top 5 {round(row['top5_overlap'] * 5)} of 5, top 10 "
            f"{round(row['top10_overlap'] * 10)} of 10, rbo {row['rbo']:.3f}"
            + ("" if row["target_met"] else "  (target not met)"),
            flush=True,
        )


if __name__ == "__main__":
    main()
