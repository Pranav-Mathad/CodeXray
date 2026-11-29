"""Decision registry and AI job A. Command: `codexray decisions propose`.

Spec: spec.md §8.1, §9.1.

Collects decision sources (architecture tests, import bans, decision documents, rule
files for AI agents), has job A propose one rule per source in one of four fixed
shapes, and writes a rules file a person reviews. Only reviewed rules can produce a
finding. The measured-habit and built-in decisions are added by `codexray analyze`
(`registry.computed_decisions`) and need no proposal.

Reads:   repository files at END (`snapshot_files`, the clone in repos/); the map at END,
         for the selectors the model may use and for the dry run of every proposal.
Writes:  proposals.yaml in the run folder: every proposal that is about structure, with
         `reviewed: false`, in the rules-file format. A person sets `reviewed: true` on
         the right ones and commits the result to rules/<repo_id>.yaml. (decisions.yaml
         in the run folder is written by `codexray analyze`: the decisions it used.)
         proposals.json: every source with its outcome, the checks it failed, and the
         dry run of each checkable proposal (links it applies to, exceptions, examples),
         plus the sources skipped and the counts per kind of source.
         judgements/cache/ (one gateway answer file per cache key), judgements/calls_a.json
         (this run's job A calls, cache hits included), and usage.json, the ledger of
         every call the gateway answered for this run folder.
Settings: settings/judge.yaml (jobs.A, job_a), settings/analyze.yaml (the map's links).
AI:      job A, one source at a time. The key comes from the environment only.

Record: core.contracts.Decision.
"""

from __future__ import annotations

import json
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from codexray.core.runs import RunPaths

LANE = "decisions"
SPEC = "§8.1, §9.1"
PROPOSALS_YAML = "proposals.yaml"
PROPOSALS_JSON = "proposals.json"
STATUSES = ("rule", "not_checkable", "not_structure", "failed", "no_answer")


def run(run: RunPaths, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run; answers come from the cache."""
    from codexray.analyze.snapshot import load_snapshot
    from codexray.core import contracts, db
    from codexray.core.errors import CodeXrayError
    from codexray.core.runs import write_json, write_text_atomic
    from codexray.decisions.propose import Outcome, propose, system_text, to_decision
    from codexray.decisions.registry import dump_decisions
    from codexray.decisions.sources import find_sources
    from codexray.judge.client import Gateway
    from codexray.repository import CLONES_DIR, git

    job_a = settings["judge"]["job_a"]
    if not run.manifest.is_file():
        raise CodeXrayError("this run has no manifest; run `codexray ingest` first")
    manifest = contracts.Manifest.model_validate(json.loads(run.manifest.read_text("utf-8")))
    if "model" not in manifest.coverage:
        raise CodeXrayError("this run has no map yet; run `codexray model` first")
    clone_dir = CLONES_DIR / run.repo_id
    if not clone_dir.is_dir():
        raise CodeXrayError(
            f"the clone {clone_dir} is missing; run `codexray decisions propose` from the "
            "folder that holds repos/"
        )

    con = db.connect(run.db, read_only=True)
    try:
        repo = manifest.repo
        end = con.execute(
            "SELECT snapshot_sha, snapshot_date FROM snapshots WHERE repo = ? AND role = 'end'",
            [repo],
        ).fetchone()
        if end is None:
            raise CodeXrayError(f"the run has no END snapshot for {repo}")
        end_sha, end_date = end
        smap = load_snapshot(con, repo, end_sha, end_date, "end", settings["analyze"])
        files = con.execute(
            "SELECT path, blob_sha FROM snapshot_files WHERE repo = ? AND snapshot_sha = ? "
            "ORDER BY path",
            [repo, end_sha],
        ).fetchall()
    finally:
        con.close()

    def read(blob_sha: str) -> list[str] | None:
        for item in git.cat_file(clone_dir, [blob_sha]):
            if item.content is None or b"\x00" in item.content[:8192]:
                return None
            return item.content.decode("utf-8", errors="replace").splitlines()
        return None

    sources, skipped = find_sources(files, read, job_a)
    system, version = system_text(smap)
    retries = int(settings["judge"]["stability"]["retries"])

    calls_dir = run.judgements / "calls_a"
    shutil.rmtree(calls_dir, ignore_errors=True)
    local = threading.local()
    lock = threading.Lock()
    workers: list[int] = []

    def one(source: Any) -> Outcome:
        if not hasattr(local, "gateway"):
            with lock:
                number = len(workers)
                workers.append(number)
            local.gateway = Gateway(
                settings["judge"], run.judgements / "cache", calls_dir / f"{number}.json"
            )
        return propose(local.gateway, source, system, version, smap, job_a, retries=retries)

    try:
        # The first source goes alone, so the shared system text is in the gateway's prompt
        # cache before the others are sent side by side.
        outcomes = [one(s) for s in sources[:1]]
        with ThreadPoolExecutor(max_workers=int(job_a["workers"])) as pool:
            outcomes += list(pool.map(one, sources[1:]))
    finally:
        # Every answered call reaches the ledger, even when a later one stops the run.
        calls = _merge_usage(run, calls_dir)

    taken: set[str] = set()
    proposals = []
    records = []
    examples = int(job_a["examples_per_rule"])
    for outcome in outcomes:
        source = outcome.source
        record: dict[str, Any] = {
            "source": source.id,
            "path": source.path,
            "lines": [source.first, source.last],
            "kind": source.kind,
            "label": source.label,
            "status": outcome.status,
            "calls": outcome.calls,
            "problems": outcome.problems,
        }
        answer = outcome.answer or {}
        if outcome.status in ("not_checkable", "not_structure"):
            record["reason"] = " ".join(str(answer.get("reason") or "").split())
        if outcome.status in ("rule", "not_checkable"):
            decision_id = _unique(f"{run.repo_id}/{answer['name']}", taken)
            decision, measured = to_decision(outcome, decision_id, smap, examples)
            proposals.append(decision)
            record["decision_id"] = decision_id
            record["statement"] = decision.statement
            if measured is not None:
                record["dry_run"] = measured
        records.append(record)

    write_text_atomic(run.root / PROPOSALS_YAML, dump_decisions(proposals))
    write_json(
        run.root / PROPOSALS_JSON,
        {
            "schema": "codexray.proposals/1",
            "snapshot_sha": end_sha,
            "counts": _counts(records),
            "sources": records,
            "skipped": [
                {"path": s.path, "label": s.label, "reason": s.reason}
                for s in sorted(skipped, key=lambda s: s.path)
            ],
        },
    )

    status = {s: sum(1 for r in records if r["status"] == s) for s in STATUSES}
    fresh = sum(
        1 for c in calls if not c["served_from_cache"] and (c["input_tokens"] or c["output_tokens"])
    )
    cost = sum(c["cost_usd"] for c in calls)
    print(
        f"decisions propose: {len(sources)} sources ({len(skipped)} files skipped); "
        f"{status['rule']} checkable rules, {status['not_checkable']} written but not "
        f"checkable, {status['not_structure']} not about structure, {status['failed']} "
        f"failed the checks, {status['no_answer']} without an answer; {len(calls)} calls, "
        f"{fresh} answered by the gateway (${cost:.2f}); review {run.root / PROPOSALS_YAML}"
    )


def _unique(candidate: str, taken: set[str]) -> str:
    decision_id, n = candidate, 2
    while decision_id in taken:
        decision_id, n = f"{candidate}-{n}", n + 1
    taken.add(decision_id)
    return decision_id


def _counts(records: list[dict[str, Any]]) -> dict[str, Any]:
    """Per label: sources and files by outcome. A file counts as checkable if any of its
    parts gave a checkable rule, and as about structure if any part was."""
    counts: dict[str, Any] = {}
    for label in sorted({r["label"] for r in records}):
        mine = [r for r in records if r["label"] == label]
        by_file: dict[str, set[str]] = {}
        for r in mine:
            by_file.setdefault(r["path"], set()).add(r["status"])
        counts[label] = {
            "sources": {s: sum(1 for r in mine if r["status"] == s) for s in STATUSES},
            "files": len(by_file),
            "files_with_a_checkable_rule": sum(1 for s in by_file.values() if "rule" in s),
            "files_about_structure": sum(
                1 for s in by_file.values() if s & {"rule", "not_checkable"}
            ),
        }
    return counts


def _merge_usage(run: RunPaths, calls_dir: Path) -> list[dict[str, Any]]:
    """Write this run's job A calls to judgements/calls_a.json and add the ones the
    gateway answered to `usage.json`. Cache hits and calls that failed before an answer
    (no tokens) are not added, so a re-run answered from the cache leaves it unchanged."""
    from codexray.core import contracts
    from codexray.core.runs import write_json

    calls = [
        call
        for path in sorted(calls_dir.glob("*.json"))
        for call in json.loads(path.read_text("utf-8"))["calls"]
    ]
    calls.sort(key=lambda c: (c["job"], c["subject"], c["cache_key"], c["served_from_cache"]))
    write_json(run.judgements / "calls_a.json", {"schema": "codexray.usage/1", "calls": calls})
    shutil.rmtree(calls_dir, ignore_errors=True)
    ledger = []
    if run.usage.is_file():
        ledger = json.loads(run.usage.read_text("utf-8"))["calls"]
    ledger += [
        c for c in calls if not c["served_from_cache"] and (c["input_tokens"] or c["output_tokens"])
    ]
    ledger.sort(
        key=lambda c: (
            c["job"],
            c["subject"],
            c["cache_key"],
            c["input_tokens"],
            c["output_tokens"],
        )
    )
    usage = contracts.UsageFile.model_validate({"calls": ledger})
    write_json(run.usage, contracts.to_plain(usage))
    return calls
