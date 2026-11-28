"""Writes the synthetic web bundle in web/public/bundles/fixture/.

The fixture lets the web app be built before the pipeline produces real output. Nothing
in it comes from a real repository, and the app says so on screen. Run this again after
changing core/contracts.py:

    uv run python scripts/make_fixture_bundle.py

tests/core/test_contracts.py fails when the committed fixture is out of date.
"""

from __future__ import annotations

from pathlib import Path

from codexray.core import contracts as c
from codexray.core.runs import canonical_json, write_text_atomic

REPO = "example/fixture"
REPO_ID = "fixture"
SHA_BEFORE = "0" * 39 + "1"
SHA_END = "0" * 39 + "2"
PARAMS_HASH = "0" * 64
DATE_BEFORE = "2025-03-01"
DATE_END = "2026-11-27"
NOTE = "Synthetic fixture. Not measured on any real repository."

OUT = Path(__file__).resolve().parent.parent / "web" / "public" / "bundles"


def _lines(eid: str, path: str, start: int, end: int, role: str) -> c.Evidence:
    return c.Evidence(
        id=eid,
        repo=REPO,
        snapshot_sha=SHA_END,
        kind="lines",
        role=role,
        path=path,
        start_line=start,
        end_line=end,
        blob_sha="b" * 40,
    )


def build() -> dict[str, c.Record]:
    offending = _lines("E1", "shared/money/Rounding.src", 3, 3, "offending import")
    declaration = _lines("E2", "billing/tax/TaxTable.src", 1, 18, "imported declaration")
    outline = _lines("E3", "orders/OrderManager.src", 1, 640, "class outline")

    modules = ["M:orders", "M:catalog", "M:billing", "M:shared"]
    nodes = [
        c.Node(id="R:fixture", parent_id=None, level="repo", path="", kind="production", loc=9200)
    ]
    nodes += [
        c.Node(id=m, parent_id="R:fixture", level="module", path=m[2:], kind="production", loc=loc)
        for m, loc in zip(modules, [3400, 1500, 2600, 1700], strict=True)
    ]

    def edge(src: str, dst: str, count: int, refs: list[c.Evidence] | None = None) -> c.Edge:
        return c.Edge(
            id=f"{src}>{dst}",
            src=src,
            dst=dst,
            kind="uses",
            how="import-path",
            count=count,
            refs=refs or [],
        )

    edges = [
        edge("M:orders", "M:catalog", 4),
        edge("M:orders", "M:billing", 9),
        edge("M:orders", "M:shared", 14),
        edge("M:catalog", "M:shared", 6),
        edge("M:billing", "M:shared", 22),
        edge("M:shared", "M:billing", 1, [offending]),  # against the grain: the cheap loop
    ]

    decisions = [
        c.Decision(
            id="fixture/acyclic-modules",
            statement="No loops between modules.",
            shape="acyclic",
            args={"scope": "M:*"},
            source=c.DecisionSource(
                kind="written", path="docs/decisions/0003-no-module-loops.md", lines=[1, 12]
            ),
            scope={"modules_covered": 4},
            proposed_by="hand",
            reviewed=True,
        ),
        c.Decision(
            id="fixture/web-uses-service",
            statement="Web-facing code uses service code, never the reverse.",
            shape="direction",
            args={"from": "role:web", "to": "role:service"},
            source=c.DecisionSource(kind="habit"),
            scope={"modules_covered": 3},
            proposed_by="computed",
            reviewed=True,
        ),
        c.Decision(
            id="fixture/one-team-per-module",
            statement="Each module is owned by one team.",
            shape=None,
            source=c.DecisionSource(
                kind="written", path="docs/decisions/0001-ownership.md", lines=[1, 9]
            ),
            proposed_by="hand",
            reviewed=True,
        ),
    ]

    def check(
        decision: str,
        sha: str,
        date: str,
        opp: int,
        exc: int,
        per_kloc: float,
        mods: int,
        status: str,
    ):
        return c.DecisionCheck(
            decision_id=decision,
            snapshot_sha=sha,
            snapshot_date=date,
            opportunities=opp,
            exceptions=exc,
            conformance=round(1 - exc / opp, 4),
            exceptions_per_kloc=per_kloc,
            modules_covered=mods,
            status=status,
        )

    checks = [
        check("fixture/acyclic-modules", SHA_BEFORE, DATE_BEFORE, 5, 0, 0.0, 4, "holding"),
        check("fixture/acyclic-modules", SHA_END, DATE_END, 6, 1, 0.11, 4, "broken"),
        check("fixture/web-uses-service", SHA_BEFORE, DATE_BEFORE, 31, 0, 0.0, 3, "holding"),
        check("fixture/web-uses-service", SHA_END, DATE_END, 40, 0, 0.0, 3, "holding"),
    ]

    run = c.FindingRun(
        end_sha=SHA_END, snapshot_sha=SHA_END, snapshot_date=DATE_END, params_hash=PARAMS_HASH
    )
    origin_note = "explicit markers only; lower bound"

    loop = c.Finding(
        id="fixture/cheap_loop/M:billing|M:shared",
        run=run,
        type="cheap_loop",
        decision_id="fixture/acyclic-modules",
        title="shared uses billing through 1 link; billing uses shared 22 times",
        targets=[
            c.Target(node_id="M:shared", role="source"),
            c.Target(node_id="M:billing", role="target"),
        ],
        facts=[
            c.Fact(key="weak_links", value=1, unit="links", source="stage3.edges"),
            c.Fact(key="strong_links", value=22, unit="links", source="stage3.edges"),
            c.Fact(key="direct_users", value=3, unit="files", source="stage3.edges"),
        ],
        evidence=[offending, declaration],
        priority=c.Priority(S=1.0, R=1.0, P=1.0, A=0.9, ease=1.0, score=0.9, rank=1),
        trend=c.Trend(
            first_seen=DATE_END,
            status="new_since_2025_03",
            series=[
                c.TrendPoint(snapshot_date=DATE_BEFORE, value=0),
                c.TrendPoint(snapshot_date=DATE_END, value=1),
            ],
        ),
        origin=c.Origin(lines_after_2025_03=1.0, lines_ai_marked=0.0, note=origin_note),
        link_quality=c.LinkQuality(how="import-path"),
        judgement=c.Judgement(
            finding_id="fixture/cheap_loop/M:billing|M:shared",
            verdict="insufficient_evidence",
            confidence="low",
            claim=(
                "`shared` has 1 link(s) into `billing` (shared/money/Rounding.src:3), while "
                "`billing` uses `shared` 22 times. `shared` is used by 3 files, so the loop "
                "couples them."
            ),
            facts_used=["weak_links", "strong_links", "direct_users"],
            citations=[c.Citation(evidence_id="E1", start_line=3, end_line=3)],
            fix=c.Fix(
                text="Moving `TaxTable` removes the link.",
                action="move_symbol",
                symbol="TaxTable",
                from_="M:billing",
                to="M:shared",
            ),
            status="template",
        ),
        simulation=c.Simulation(
            simulated=True,
            target_link_removed=True,
            loops_before=1,
            loops_after=0,
            links_removed=1,
            links_added=0,
        ),
        caveats=[NOTE],
    )

    overloaded = c.Finding(
        id="fixture/overloaded_class/F:orders/OrderManager.src#OrderManager",
        run=run,
        type="overloaded_class",
        title="OrderManager has 640 lines, depends on 27 project classes and is used by 14 files",
        targets=[c.Target(node_id="F:orders/OrderManager.src#OrderManager", role="class")],
        facts=[
            c.Fact(key="lines", value=640, unit="lines", source="stage2.definitions"),
            c.Fact(key="dependencies", value=27, unit="classes", source="stage3.edges"),
            c.Fact(key="direct_users", value=14, unit="files", source="stage3.edges"),
        ],
        evidence=[outline],
        priority=c.Priority(S=1.0, R=1.0, P=1.0, A=0.8, ease=0.6, score=0.48, rank=2),
        trend=c.Trend(
            first_seen=DATE_BEFORE,
            status="worse",
            series=[
                c.TrendPoint(snapshot_date=DATE_BEFORE, value=410),
                c.TrendPoint(snapshot_date=DATE_END, value=640),
            ],
        ),
        origin=c.Origin(lines_after_2025_03=0.36, lines_ai_marked=0.0, note=origin_note),
        simulation=c.Simulation(simulated=False),
        caveats=[NOTE],
    )

    return {
        "index.json": c.BundleList(
            bundles=[
                c.BundleListEntry(
                    repo_id=REPO_ID, label="Synthetic fixture", path="fixture/index.json"
                )
            ]
        ),
        "fixture/index.json": c.BundleIndex(
            repo_id=REPO_ID,
            repo=REPO,
            host_url=None,
            end_sha=SHA_END,
            params_hash=PARAMS_HASH,
            synthetic=True,
            snapshots=[
                c.SnapshotRef(date=DATE_BEFORE, sha=SHA_BEFORE, role="sponsor_date"),
                c.SnapshotRef(date=DATE_END, sha=SHA_END, role="end"),
            ],
            files={"findings": "findings.json", "decisions": "decisions.json", "map": "map.json"},
        ),
        "fixture/findings.json": c.FindingsFile(findings=[loop, overloaded]),
        "fixture/decisions.json": c.DecisionsFile(decisions=decisions, checks=checks),
        "fixture/map.json": c.MapFile(
            snapshot_sha=SHA_END, nodes=nodes, edges=edges, module_order=modules
        ),
    }


def render() -> dict[str, str]:
    return {name: canonical_json(c.to_plain(record)) for name, record in build().items()}


if __name__ == "__main__":
    for name, text in render().items():
        write_text_atomic(OUT / name, text)
        print(f"wrote {(OUT / name).relative_to(OUT.parent.parent.parent)}")
