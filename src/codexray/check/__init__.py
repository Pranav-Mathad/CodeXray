"""Per-change check. Command: `codexray check <base>..<head>`.

Spec: spec.md §11.5.

Lists which decisions a proposed change breaks, with lines. It is the same two-snapshot
comparison as the bonus, run on the two ends of a change.

Reads:   the repository at <base> and <head> (the clone in repos/); the decisions the
         last `codexray analyze` used (decisions.yaml in the run folder), of which the
         reviewed, checkable ones are checked; the run's database for everything already
         read.
Writes:  a list of broken decisions to standard output, and exits with 1 when there is
         one. A scratch run under <run>/check/ is deleted afterwards.
AI:      none.

How it works
- The scratch run has two snapshots, <base> and <head>, listed by Stage 1's own code.
- Everything Stage 2 read for a file content is keyed by its blob, so the facts of every
  blob the run already read are copied over, and `codexray parse` reads only the blobs
  the change added. Parse then links both snapshots and `codexray model` builds both
  maps, with the run's settings.
- Each decision is checked on both maps (`analyze.checks.check_decision`). A change
  breaks a decision when, at <head>, it has an exception between two files that it does
  not have at <base>, or has more link lines there. Each is listed with its lines.
- Files are matched by path, so a file the change moves shows its exceptions as new.
"""

from __future__ import annotations

import contextlib
import copy
import io
import json
import shutil
from datetime import timedelta
from typing import Any

from codexray.core.runs import RunPaths

LANE = "check"
SPEC = "§11.5"
BLOB_TABLES = ("blobs_read", "definitions", "imports", "names_used", "functions", "read_problems")


def run(run: RunPaths, base: str, head: str, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    from codexray import model, parse
    from codexray.analyze.checks import check_decision
    from codexray.analyze.snapshot import load_snapshot
    from codexray.core import contracts, db
    from codexray.core.errors import CodeXrayError
    from codexray.core.runs import write_json
    from codexray.decisions.registry import load_decisions
    from codexray.repository import CLONES_DIR, snapshots

    if not run.manifest.is_file() or not run.decisions.is_file():
        raise CodeXrayError("this run has not been analysed yet; run `codexray analyze` first")
    manifest = contracts.Manifest.model_validate(json.loads(run.manifest.read_text("utf-8")))
    clone_dir = CLONES_DIR / run.repo_id
    if not clone_dir.is_dir():
        raise CodeXrayError(
            f"the clone {clone_dir} is missing; run `codexray check` from the folder that "
            "holds repos/"
        )
    base_sha, head_sha = _commit(clone_dir, base), _commit(clone_dir, head)
    if base_sha == head_sha:
        raise CodeXrayError(f"{base} and {head} are the same commit; there is no change")
    decisions = [d for d in load_decisions(run.decisions) if d.reviewed and d.shape is not None]
    repo = manifest.repo

    scratch = RunPaths(run.root / "check", run.repo_id, head_sha, run.params_hash)
    shutil.rmtree(run.root / "check", ignore_errors=True)
    try:
        write_json(
            scratch.manifest,
            contracts.to_plain(manifest.model_copy(update={"end_sha": head_sha})),
        )
        # One snapshot per call: no dated snapshots, only the commit given as END.
        single = copy.deepcopy(settings)
        single["repository"]["snapshots"].update(
            {"first_quarter": "2000-04-01", "last_quarter": "2000-01-01", "extra_dates": []}
        )
        con = db.connect(scratch.db)
        try:
            snapshots.write(con, clone_dir, repo, base_sha, single)
            base_rows = {
                table: con.execute(f'SELECT * FROM "{table}" WHERE repo = ?', [repo]).fetchall()
                for table in ("snapshots", "snapshot_files")
            }
            snapshots.write(con, clone_dir, repo, head_sha, single)
            head_date = con.execute(
                "SELECT snapshot_date FROM snapshots WHERE repo = ?", [repo]
            ).fetchone()[0]
            # `snapshots` is keyed by date: base sits a day before head when they share one.
            (_, base_date, _, _, files, lines) = base_rows["snapshots"][0]
            base_date = min(base_date, head_date - timedelta(days=1))
            con.execute(
                "INSERT INTO snapshots VALUES (?, ?, ?, 'quarter', ?, ?)",
                [repo, base_date, base_sha, files, lines],
            )
            con.executemany(
                "INSERT INTO snapshot_files VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                base_rows["snapshot_files"],
            )
            con.execute(f"ATTACH '{run.db.resolve()}' AS source (READ_ONLY)")
            con.execute("INSERT INTO path_map SELECT * FROM source.path_map WHERE repo = ?", [repo])
            for table in BLOB_TABLES:
                con.execute(
                    f'INSERT INTO "{table}" SELECT * FROM source."{table}" WHERE blob_sha IN '
                    "(SELECT DISTINCT blob_sha FROM snapshot_files)"
                )
            con.execute("DETACH source")
        finally:
            con.close()

        # The two stages print their progress; the check prints only its answer.
        with contextlib.redirect_stdout(io.StringIO()):
            parse.run(scratch, settings)
            model.run(scratch, settings)

        con = db.connect(scratch.db, read_only=True)
        try:
            maps = {
                role: load_snapshot(con, repo, sha, day, role, settings["analyze"])
                for role, sha, day in (
                    ("base", base_sha, base_date),
                    ("head", head_sha, head_date),
                )
            }
        finally:
            con.close()
    finally:
        shutil.rmtree(run.root / "check", ignore_errors=True)

    broken = []
    fixed = 0
    for decision in sorted(decisions, key=lambda d: d.id):
        before, after = (check_decision(decision, maps[r]) for r in ("base", "head"))
        if before is None or after is None:
            continue
        was = {_pair(lk, maps["base"]): lk.count for lk in before.exception_links}
        now = {_pair(lk, maps["head"]): lk for lk in after.exception_links}
        new = [(pair, link) for pair, link in sorted(now.items()) if link.count > was.get(pair, 0)]
        fixed += sum(1 for pair in was if pair not in now)
        if new:
            broken.append((decision, new))

    short = f"{base_sha[:12]}..{head_sha[:12]}"
    checked = f"{len(decisions)} reviewed decisions checked"
    if not broken:
        print(f"check {short}: the change breaks no decision ({checked}; {fixed} exceptions gone)")
        return
    links = sum(len(new) for _, new in broken)
    print(f"check {short}: the change breaks {len(broken)} decision(s) with {links} new link(s)")
    for decision, new in broken:
        print(f"\n{decision.id}: {decision.statement}")
        for (src, dst), link in new:
            lines = sorted(
                {
                    int(r["start_line"])
                    for r in link.refs
                    if r.get("path") == src and r.get("start_line")
                }
            )
            where = ",".join(str(n) for n in lines) or "?"
            print(f"  {src}:{where} uses {dst}", flush=True)
    raise CodeXrayError(f"the change breaks {len(broken)} decision(s); {checked}")


def _commit(clone_dir: Any, revision: str) -> str:
    from codexray.core.errors import CodeXrayError
    from codexray.repository import git

    done = git.run(
        clone_dir, ["rev-parse", "--verify", "--quiet", f"{revision}^{{commit}}"], check=False
    )
    if done.returncode != 0:
        raise CodeXrayError(f"{revision!r} is not a commit in {clone_dir}")
    return git.require_sha(done.stdout.decode("ascii").strip())


def _pair(link: Any, smap: Any) -> tuple[str, str]:
    return smap.files[link.src].path, smap.files[link.dst].path
