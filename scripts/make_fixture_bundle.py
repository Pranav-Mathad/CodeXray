"""Writes the synthetic web bundles in web/public/bundles/.

Two bundles let the web app be built before the pipeline produces real output:

- `fixture`: small, four modules and two findings. The web tests assert on it.
- `fixture-wide`: fourteen modules with file nodes, three snapshots and findings of every
  type, so each screen has something to draw.

Nothing in either comes from a real repository, and the app says so on screen. Every
cited file is written out as made-up text at `code/<blob_sha>.json`, where the blob id is
the git blob id of that text. Each bundle is checked for internal consistency before
anything is written. Run this again after changing core/contracts.py:

    uv run python scripts/make_fixture_bundle.py

tests/core/test_contracts.py fails when the committed bundles are out of date.
"""

from __future__ import annotations

import hashlib
import math
from collections.abc import Callable
from pathlib import Path
from typing import NamedTuple

from codexray.core import contracts as c
from codexray.core.runs import canonical_json, write_json
from codexray.report.bundle import bundle_list

NOTE = "Synthetic fixture. Not measured on any real repository."
ORIGIN_NOTE = "explicit markers only; lower bound"
SOURCE_HEADER = "// Synthetic fixture file. Not from any real repository."
SPONSOR_DATE = "2025-03-01"
WEIGHTS = {"S": 0.4, "R": 0.4, "P": 0.2}
FILES = {
    "findings": "findings.json",
    "decisions": "decisions.json",
    "map": "map.json",
    "layouts": "layouts.json",
    "before_after": "before_after.json",
    "report": "report.json",
}

OUT = Path(__file__).resolve().parent.parent / "web" / "public" / "bundles"

Pair = tuple[str, str]


# --- Made-up source text -----------------------------------------------------------


def _code_filler(n: int) -> str:
    return ["", "fn part_{n}() {{", "    let value = read({n})", "    return value", "}}"][
        n % 5
    ].format(n=n)


def _text_filler(n: int) -> str:
    return f"Synthetic text, line {n}."


def synthetic_text(
    loc: int,
    lines: dict[int, str],
    *,
    header: str | None = SOURCE_HEADER,
    filler: Callable[[int], str] = _code_filler,
) -> str:
    """`loc` lines of made-up text. `lines` fixes chosen line numbers."""
    assert all(1 <= n <= loc for n in lines), "a fixed line lies outside the file"
    out = []
    for n in range(1, loc + 1):
        if n in lines:
            out.append(lines[n])
        elif n == 1 and header is not None:
            out.append(header)
        else:
            out.append(filler(n))
    return "\n".join(out) + "\n"


def git_blob_sha(text: str) -> str:
    """The id git gives this text as a blob, so the evidence names a real blob id."""
    data = text.encode("utf-8")
    return hashlib.sha1(b"blob %d\0" % len(data) + data, usedforsecurity=False).hexdigest()


def synthetic_sha(label: str) -> str:
    """A stable 40-character id for a made-up commit."""
    return hashlib.sha1(f"synthetic {label}".encode(), usedforsecurity=False).hexdigest()


def _fraction(label: str) -> float:
    """A stable number in [0, 1) derived from a label: no clock, no random state."""
    return int(hashlib.sha256(label.encode()).hexdigest()[:8], 16) / 0x1_0000_0000


# --- Bundle building blocks --------------------------------------------------------


class FileSpec(NamedTuple):
    """One file node. A value left as None is spread from its module's total."""

    path: str
    loc: int
    share: float | None = None
    links_in: int | None = None
    links_out: int | None = None
    changes: int | None = None
    exceptions: int = 0


class ModuleSpec(NamedTuple):
    name: str
    changes_12m: int
    files: list[FileSpec]

    @property
    def id(self) -> str:
        return f"M:{self.name}"


class Sources:
    """The cited files of one bundle and the evidence that points into them."""

    def __init__(self, repo: str, snapshot_sha: str) -> None:
        self.repo = repo
        self.snapshot_sha = snapshot_sha
        self.code: dict[str, c.CodeFile] = {}
        self.by_path: dict[str, str] = {}

    def add(self, path: str, text: str, language: str | None = None) -> str:
        blob = git_blob_sha(text)
        self.code[blob] = c.CodeFile(blob_sha=blob, path=path, language=language, text=text)
        self.by_path[path] = blob
        return blob

    def lines(self, eid: str, path: str, start: int, end: int, role: str) -> c.Evidence:
        return c.Evidence(
            id=eid,
            repo=self.repo,
            snapshot_sha=self.snapshot_sha,
            kind="lines",
            role=role,
            path=path,
            start_line=start,
            end_line=end,
            blob_sha=self.by_path[path],
        )

    def commits(self, eid: str, role: str, commits: list[str]) -> c.Evidence:
        return c.Evidence(
            id=eid,
            repo=self.repo,
            snapshot_sha=self.snapshot_sha,
            kind="commits",
            role=role,
            commits=commits,
        )


def spread(total: int, files: list[FileSpec], pinned: dict[str, int]) -> dict[str, int]:
    """Share `total` over files by line count, after the pinned values; integers only."""
    rest = total - sum(pinned.values())
    free = [f for f in files if f.path not in pinned]
    assert rest >= 0 and (free or rest == 0), "pinned values exceed the module total"
    weight = sum(f.loc for f in free)
    out = dict(pinned)
    remainders = []
    for f in free:
        out[f.path] = rest * f.loc // weight
        remainders.append((-(rest * f.loc % weight), f.path))
    for _, path in sorted(remainders)[: rest - sum(out[f.path] for f in free)]:
        out[path] += 1
    return out


def file_id(path: str) -> str:
    return f"F:{path}"


def _join(names: list[str]) -> str:
    quoted = [f"`{n}`" for n in names]
    return quoted[0] if len(quoted) == 1 else ", ".join(quoted[:-1]) + " and " + quoted[-1]


def build_map(
    repo_id: str,
    snapshot_sha: str,
    modules: list[ModuleSpec],
    edges: list[c.Edge],
    ai_descriptions: dict[str, str],
) -> c.MapFile:
    """Nodes at repo, module and file level, module edges, and stats for every module
    and file node. Module numbers are the sums of their files' numbers."""
    order = [m.id for m in modules]
    links_out = {m: sum(e.count for e in edges if e.src == m) for m in order}
    links_in = {m: sum(e.count for e in edges if e.dst == m) for m in order}
    root = f"R:{repo_id}"
    nodes = [
        c.Node(
            id=root,
            parent_id=None,
            level="repo",
            path="",
            kind="production",
            loc=sum(f.loc for m in modules for f in m.files),
        )
    ]
    stats: list[c.NodeStats] = []
    descriptions: list[c.NodeDescription] = []
    for m in modules:
        loc = sum(f.loc for f in m.files)
        nodes.append(
            c.Node(id=m.id, parent_id=root, level="module", path=m.name, kind="production", loc=loc)
        )

        def pins(attr: str, files: list[FileSpec] = m.files) -> dict[str, int]:
            return {f.path: getattr(f, attr) for f in files if getattr(f, attr) is not None}

        f_in = spread(links_in[m.id], m.files, pins("links_in"))
        f_out = spread(links_out[m.id], m.files, pins("links_out"))
        f_changes = spread(m.changes_12m, m.files, pins("changes"))
        shares = {
            f.path: f.share if f.share is not None else round(0.05 + 0.8 * _fraction(f.path), 2)
            for f in m.files
        }
        for f in m.files:
            nodes.append(
                c.Node(
                    id=file_id(f.path),
                    parent_id=m.id,
                    level="file",
                    path=f.path,
                    kind="production",
                    loc=f.loc,
                )
            )
            stats.append(
                c.NodeStats(
                    node_id=file_id(f.path),
                    files=1,
                    loc=f.loc,
                    links_in=f_in[f.path],
                    links_out=f_out[f.path],
                    changes_12m=f_changes[f.path],
                    exceptions=f.exceptions,
                    share_after_2025_03=shares[f.path],
                )
            )
        stats.append(
            c.NodeStats(
                node_id=m.id,
                files=len(m.files),
                loc=loc,
                links_in=links_in[m.id],
                links_out=links_out[m.id],
                changes_12m=m.changes_12m,
                exceptions=sum(f.exceptions for f in m.files),
                share_after_2025_03=round(sum(f.loc * shares[f.path] for f in m.files) / loc, 4),
            )
        )
        uses = [e.dst[2:] for e in edges if e.src == m.id]
        users = [e.src[2:] for e in edges if e.dst == m.id]
        if m.id in ai_descriptions:
            descriptions.append(
                c.NodeDescription(node_id=m.id, text=ai_descriptions[m.id], source="ai")
            )
        else:
            text = (
                f"{len(m.files)} files, {loc:,} lines. "
                + (f"Uses {_join(uses)}. " if uses else "Uses no other module. ")
                + (f"Used by {_join(users)}." if users else "Used by no other module.")
            )
            descriptions.append(c.NodeDescription(node_id=m.id, text=text, source="computed"))
    stats.sort(key=lambda s: s.node_id)
    descriptions.sort(key=lambda d: d.node_id)
    return c.MapFile(
        snapshot_sha=snapshot_sha,
        nodes=nodes,
        edges=edges,
        module_order=order,
        stats=stats,
        descriptions=descriptions,
    )


def two_way_pairs(counts: dict[Pair, int]) -> int:
    live = {pair for pair, n in counts.items() if n > 0}
    return sum(1 for a, b in live if a < b and (b, a) in live)


def against_the_grain_share(counts: dict[Pair, int], order: list[str]) -> float:
    total = sum(counts.values())
    against = sum(n for (src, dst), n in counts.items() if order.index(src) > order.index(dst))
    return round(against / total, 4) if total else 0.0


def cells(before: dict[Pair, int], after: dict[Pair, int], order: list[str]) -> list[c.CellChange]:
    pairs = {p for p, n in before.items() if n} | {p for p, n in after.items() if n}
    return [
        c.CellChange(
            src=src, dst=dst, before=before.get((src, dst), 0), after=after.get((src, dst), 0)
        )
        for src, dst in sorted(pairs, key=lambda p: (order.index(p[0]), order.index(p[1])))
    ]


def module_of(node_id: str, the_map: c.MapFile) -> str | None:
    """The module node that holds a node, a file, or a class inside a file."""
    by_id = {n.id: n for n in the_map.nodes}
    node = by_id.get(node_id) or by_id.get(node_id.split("#", 1)[0])
    while node is not None and node.level != "module":
        node = by_id.get(node.parent_id) if node.parent_id else None
    return node.id if node else None


def build_layouts(findings: list[c.Finding], the_map: c.MapFile) -> c.LayoutsFile:
    """One close-up per finding: its modules on a circle, in grid order."""
    order = the_map.module_order
    layouts = []
    for finding in findings:
        modules = {module_of(t.node_id, the_map) for t in finding.targets}
        modules |= {module_of(file_id(e.path), the_map) for e in finding.evidence if e.path}
        modules.discard(None)
        if len(modules) == 1:
            (only,) = modules
            modules |= {e.dst for e in the_map.edges if e.src == only}
        ordered = sorted(modules, key=order.index)  # type: ignore[arg-type]
        radius = 160.0
        positions = []
        for i, node_id in enumerate(ordered):
            angle = 2 * math.pi * i / len(ordered) - math.pi / 2
            positions.append(
                c.Position(
                    node_id=node_id,
                    x=round(radius * math.cos(angle), 1) + 0.0,
                    y=round(radius * math.sin(angle), 1) + 0.0,
                )
            )
        layouts.append(c.CloseUpLayout(finding_id=finding.id, positions=positions))
    return c.LayoutsFile(layouts=layouts)


def series(dates: list[str], values: list[float]) -> list[c.TrendPoint]:
    return [c.TrendPoint(snapshot_date=d, value=v) for d, v in zip(dates, values, strict=True)]


def trend(dates: list[str], values: list[float]) -> c.Trend:
    before = [v for d, v in zip(dates, values, strict=True) if d <= SPONSOR_DATE]
    if all(v == 0 for v in before) and values[-1] > 0:
        status = "new_since_2025_03"
    elif values[-1] > values[0]:
        status = "worse"
    elif values[-1] < values[0]:
        status = "better"
    else:
        status = "unchanged"
    first = next(d for d, v in zip(dates, values, strict=True) if v > 0)
    return c.Trend(first_seen=first, status=status, series=series(dates, values))


def hotspot(node_id: str, path: str, recent: int, prior: float) -> c.Hotspot:
    return c.Hotspot(
        node_id=node_id,
        path=path,
        recent=recent,
        prior=prior,
        z=round((recent - prior) / math.sqrt(prior + 1), 4),
    )


def yardsticks_at_end(
    counts: dict[Pair, int], order: list[str], checks_at_end: list[c.DecisionCheck]
) -> list[c.Yardstick]:
    out = [
        c.Yardstick(
            name="against_the_grain_share",
            value=against_the_grain_share(counts, order),
            unit="share",
        ),
        c.Yardstick(name="two_way_module_pairs", value=two_way_pairs(counts), unit="pairs"),
        c.Yardstick(
            name="exceptions_per_kloc",
            value=round(sum(ch.exceptions_per_kloc for ch in checks_at_end), 2),
            unit="per 1,000 lines",
        ),
    ]
    for status in ["broken", "slipping", "spreading", "holding", "mostly_holding"]:
        n = sum(1 for ch in checks_at_end if ch.status == status)
        out.append(c.Yardstick(name=f"decisions_{status}", value=n, unit="decisions"))
    return out


def yardstick_series(
    dates: list[str],
    counts_by_date: list[dict[Pair, int]],
    order: list[str],
    checks: list[c.DecisionCheck],
) -> list[c.YardstickSeries]:
    def at(date: str) -> list[c.DecisionCheck]:
        return [ch for ch in checks if ch.snapshot_date == date]

    return [
        c.YardstickSeries(
            name="against_the_grain_share",
            series=series(dates, [against_the_grain_share(k, order) for k in counts_by_date]),
        ),
        c.YardstickSeries(
            name="two_way_module_pairs",
            series=series(dates, [two_way_pairs(k) for k in counts_by_date]),
        ),
        c.YardstickSeries(
            name="exceptions_per_kloc",
            series=series(
                dates, [round(sum(ch.exceptions_per_kloc for ch in at(d)), 2) for d in dates]
            ),
        ),
        c.YardstickSeries(
            name="decisions_holding",
            series=series(dates, [sum(ch.status == "holding" for ch in at(d)) for d in dates]),
        ),
    ]


def batch_simulation(findings: list[c.Finding], counts: dict[Pair, int]) -> c.BatchSimulation:
    """Every cheap-loop fix whose own simulation succeeded, applied together (§8.5)."""
    loops = sorted((f for f in findings if f.type == "cheap_loop"), key=lambda f: f.id)
    applied = [
        f
        for f in loops
        if f.simulation and f.simulation.simulated and not f.simulation.new_exceptions
    ]
    after = dict(counts)
    for f in applied:
        for change in f.simulation.cell_changes:  # type: ignore[union-attr]
            after[(change.src, change.dst)] = change.after
    changed = [
        c.CellChange(src=s, dst=d, before=counts[(s, d)], after=after[(s, d)])
        for (s, d) in sorted(counts)
        if counts[(s, d)] != after[(s, d)]
    ]
    return c.BatchSimulation(
        fixes_applied=len(applied),
        fixes_skipped=len(loops) - len(applied),
        loops_before=two_way_pairs(counts),
        loops_after=two_way_pairs(after),
        links_removed=sum(f.simulation.links_removed for f in applied),  # type: ignore[union-attr]
        links_added=sum(f.simulation.links_added for f in applied),  # type: ignore[union-attr]
        cell_changes=changed,
    )


def code_records(sources: Sources) -> dict[str, c.Record]:
    return {f"code/{blob}.json": sources.code[blob] for blob in sorted(sources.code)}


def make_edges(counts: dict[Pair, int], refs: dict[Pair, list[c.Evidence]]) -> list[c.Edge]:
    return [
        c.Edge(
            id=f"{src}>{dst}",
            src=src,
            dst=dst,
            kind="uses",
            how="import-path",
            count=n,
            refs=refs.get((src, dst), []),
        )
        for (src, dst), n in counts.items()
        if n > 0
    ]


# --- Template sentences (spec.md §8.7) ---------------------------------------------


def cheap_loop_summary(src: str, dst: str, n: int, at: str, m: int, users: int, symbol: str) -> str:
    return (
        f"`{src}` has {n} link(s) into `{dst}` ({at}), while `{dst}` uses `{src}` {m} times. "
        f"`{src}` is used by {users} files, so the loop couples them. "
        f"The candidate fix is to move `{symbol}` into `{src}`."
    )


def overloaded_summary(name: str, lines: int, deps: int, users: int, functions: str) -> str:
    return (
        f"`{name}` has {lines} lines, depends on {deps} project classes and is used by "
        f"{users} files. Its longest functions are {functions}."
    )


def broken_rule_summary(src: str, dst: str, n: int, at: str, statement: str, source: str) -> str:
    return (
        f"`{src}` uses `{dst}` in {n} place(s) ({at}), which the decision "
        f'"{statement}" does not allow. The decision comes from {source}.'
    )


def foundation_summary(
    name: str, users: int, total: int, instability: float, feature: str, n: int, at: str
) -> str:
    return (
        f"`{name}` is used by {users} of {total} modules and has instability {instability}, "
        f"yet it uses the feature module `{feature}` through {n} link(s) ({at})."
    )


def shaky_summary(path: str, users: int, changes: int) -> str:
    return (
        f"`{path}` is used directly by {users} files and changed {changes} times in the "
        "last 12 months."
    )


def hidden_partners_summary(a: str, b: str, n: int, pct: int) -> str:
    return (
        f"`{a}` and `{b}` changed together in {n} commits, {pct}% of their changes over "
        "24 months, with no link between them."
    )


def large_complex_summary(path: str, changes: int, branches: int, functions: str) -> str:
    return (
        f"`{path}` changed {changes} times in 12 months and has {branches} branches. "
        f"Its two functions with the most branches are {functions}."
    )


def priority(S: float, R: float, P: float, A: float, ease: float, rank: int = 0) -> c.Priority:
    impact = A * (WEIGHTS["S"] * S + WEIGHTS["R"] * R + WEIGHTS["P"] * P)
    return c.Priority(S=S, R=R, P=P, A=A, ease=ease, score=round(impact * ease, 2), rank=rank)


# --- The small fixture -------------------------------------------------------------

REPO = "example/fixture"
REPO_ID = "fixture"
SHA_BEFORE = "0" * 39 + "1"
SHA_END = "0" * 39 + "2"
PARAMS_HASH = "0" * 64
DATE_BEFORE = "2025-03-01"
DATE_END = "2026-11-27"


def build_fixture() -> dict[str, c.Record]:
    src = Sources(repo=REPO, snapshot_sha=SHA_END)
    src.add(
        "shared/money/Rounding.src",
        synthetic_text(
            60,
            {
                2: "module shared.money",
                3: "import billing.tax.TaxTable",
                4: "",
                5: "fn round_tax(amount) {",
                6: "    return TaxTable.round(amount)",
                7: "}",
            },
        ),
    )
    declaration = {
        1: "type TaxTable {",
        2: "    // Synthetic fixture declaration. Not from any real repository.",
    }
    declaration |= {n: f"    rate_{n - 2}: Rate" for n in range(3, 17)}
    declaration |= {17: "    fn round(amount) -> Amount", 18: "}"}
    src.add("billing/tax/TaxTable.src", synthetic_text(120, declaration))
    outline = {1: "class OrderManager {", 2: "    " + SOURCE_HEADER, 640: "}"}
    for start, end, name in [
        (40, 129, "placeOrder"),
        (200, 279, "recalculate"),
        (400, 469, "applyDiscounts"),
    ]:
        outline |= {start: f"    fn {name}(order) {{", end: "    }"}
    src.add("orders/OrderManager.src", synthetic_text(640, outline))

    offending = src.lines("E1", "shared/money/Rounding.src", 3, 3, "offending import")
    declaration_ev = src.lines("E2", "billing/tax/TaxTable.src", 1, 18, "imported declaration")
    outline_ev = src.lines("E3", "orders/OrderManager.src", 1, 640, "class outline")

    modules = [
        ModuleSpec(
            "orders",
            140,
            [
                FileSpec("orders/OrderManager.src", 640, share=0.36, changes=18),
                FileSpec("orders/OrderController.src", 1210),
                FileSpec("orders/OrderRepository.src", 980),
                FileSpec("orders/Checkout.src", 570),
            ],
        ),
        ModuleSpec(
            "catalog",
            35,
            [FileSpec("catalog/Product.src", 620), FileSpec("catalog/ProductSearch.src", 880)],
        ),
        ModuleSpec(
            "billing",
            88,
            [
                FileSpec("billing/Invoice.src", 1300),
                FileSpec("billing/tax/TaxTable.src", 120, links_in=1),
                FileSpec("billing/Payments.src", 1180),
            ],
        ),
        ModuleSpec(
            "shared",
            52,
            [
                FileSpec("shared/money/Rounding.src", 60, share=1.0, links_out=1, exceptions=1),
                FileSpec("shared/text/Format.src", 740),
                FileSpec("shared/time/Clock.src", 900),
            ],
        ),
    ]
    order = [m.id for m in modules]
    end_counts = {
        ("M:orders", "M:catalog"): 4,
        ("M:orders", "M:billing"): 9,
        ("M:orders", "M:shared"): 14,
        ("M:catalog", "M:shared"): 6,
        ("M:billing", "M:shared"): 22,
        ("M:shared", "M:billing"): 1,  # against the grain: the cheap loop
    }
    before_counts = {
        ("M:orders", "M:catalog"): 3,
        ("M:orders", "M:billing"): 8,
        ("M:orders", "M:shared"): 12,
        ("M:catalog", "M:shared"): 5,
        ("M:billing", "M:shared"): 19,
    }
    edges = make_edges(end_counts, {("M:shared", "M:billing"): [offending]})
    the_map = build_map(REPO_ID, SHA_END, modules, edges, {})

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
    ) -> c.DecisionCheck:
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

    loop_claim = (
        "`shared` has 1 link(s) into `billing` (shared/money/Rounding.src:3), while "
        "`billing` uses `shared` 22 times. `shared` is used by 3 files, so the loop "
        "couples them."
    )
    loop = c.Finding(
        id="fixture/cheap_loop/M:billing|M:shared",
        run=run,
        type="cheap_loop",
        decision_id="fixture/acyclic-modules",
        title="shared uses billing through 1 link; billing uses shared 22 times",
        summary=cheap_loop_summary(
            "shared", "billing", 1, "shared/money/Rounding.src:3", 22, 3, "TaxTable"
        ),
        targets=[
            c.Target(node_id="M:shared", role="source"),
            c.Target(node_id="M:billing", role="target"),
        ],
        facts=[
            c.Fact(key="weak_links", value=1, unit="links", source="stage3.edges"),
            c.Fact(key="strong_links", value=22, unit="links", source="stage3.edges"),
            c.Fact(key="direct_users", value=3, unit="files", source="stage3.edges"),
        ],
        evidence=[offending, declaration_ev],
        priority=c.Priority(S=1.0, R=1.0, P=1.0, A=0.9, ease=1.0, score=0.9, rank=1),
        trend=c.Trend(
            first_seen=DATE_END,
            status="new_since_2025_03",
            series=[
                c.TrendPoint(snapshot_date=DATE_BEFORE, value=0),
                c.TrendPoint(snapshot_date=DATE_END, value=1),
            ],
        ),
        origin=c.Origin(lines_after_2025_03=1.0, lines_ai_marked=0.0, note=ORIGIN_NOTE),
        link_quality=c.LinkQuality(how="import-path"),
        judgement=c.Judgement(
            finding_id="fixture/cheap_loop/M:billing|M:shared",
            verdict="insufficient_evidence",
            confidence="low",
            claim=loop_claim,
            facts_used=["weak_links", "strong_links", "direct_users"],
            citations=[c.Citation(evidence_id="E1", start_line=3, end_line=3)],
            fix=c.Fix(
                text="The candidate fix is to move `TaxTable` into `shared`.",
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
            cell_changes=[c.CellChange(src="M:shared", dst="M:billing", before=1, after=0)],
        ),
        caveats=[NOTE],
    )

    functions = (
        "`placeOrder` (lines 40–129), `recalculate` (lines 200–279) and "
        "`applyDiscounts` (lines 400–469)"
    )
    overloaded = c.Finding(
        id="fixture/overloaded_class/F:orders/OrderManager.src#OrderManager",
        run=run,
        type="overloaded_class",
        title="OrderManager has 640 lines, depends on 27 project classes and is used by 14 files",
        summary=overloaded_summary("OrderManager", 640, 27, 14, functions),
        targets=[c.Target(node_id="F:orders/OrderManager.src#OrderManager", role="class")],
        facts=[
            c.Fact(key="lines", value=640, unit="lines", source="stage2.definitions"),
            c.Fact(key="dependencies", value=27, unit="classes", source="stage3.edges"),
            c.Fact(key="direct_users", value=14, unit="files", source="stage3.edges"),
            c.Fact(key="longest_functions", value=functions, source="stage2.definitions"),
        ],
        evidence=[outline_ev],
        priority=c.Priority(S=1.0, R=1.0, P=1.0, A=0.8, ease=0.6, score=0.48, rank=2),
        trend=c.Trend(
            first_seen=DATE_BEFORE,
            status="worse",
            series=[
                c.TrendPoint(snapshot_date=DATE_BEFORE, value=410),
                c.TrendPoint(snapshot_date=DATE_END, value=640),
            ],
        ),
        origin=c.Origin(lines_after_2025_03=0.36, lines_ai_marked=0.0, note=ORIGIN_NOTE),
        simulation=c.Simulation(simulated=False),
        caveats=[NOTE],
    )
    findings = [loop, overloaded]

    before_ref = c.SnapshotRef(date=DATE_BEFORE, sha=SHA_BEFORE, role="sponsor_date")
    end_ref = c.SnapshotRef(date=DATE_END, sha=SHA_END, role="end")
    dates = [DATE_BEFORE, DATE_END]
    before_after = c.BeforeAfterFile(
        before=before_ref,
        after=end_ref,
        adoption_date=None,
        module_order=order,
        cells=cells(before_counts, end_counts, order),
        changes=[
            c.StructuralChange(
                id="fixture/change/link_added/M:shared>M:billing",
                title="New link: shared uses billing",
                kind="link_added",
                label="no_stated_intent",
                basis=None,
                source="computed",
                evidence=[offending],
            )
        ],
        yardsticks=yardstick_series(dates, [before_counts, end_counts], order, checks),
    )

    report = c.ReportFile(
        yardsticks=yardsticks_at_end(
            end_counts, order, [ch for ch in checks if ch.snapshot_sha == SHA_END]
        ),
        weights=WEIGHTS,
        batch_simulation=batch_simulation(findings, end_counts),
        coverage=[
            c.CoverageRow(
                language="synthetic (.src)",
                files_read=sum(len(m.files) for m in modules),
                files_with_unread=0,
                imports_linked_share=0.95,
                imports_outside_share=0.04,
                imports_unexplained=1,
                link_agreement=None,
            )
        ],
        limits=[
            NOTE,
            "AI share counts explicit markers only, so it is a lower bound.",
            "No adoption date was detected; only the sponsor date is compared.",
        ],
        stability=[
            c.StabilityRow(test=t, top5_overlap=1.0, top10_overlap=1.0, rbo=1.0)
            for t in [
                "identical_rerun",
                "fresh_ai_run",
                "commits_removed_5pct",
                "end_date_minus_1_month",
                "weights_changed_20pct",
            ]
        ],
        usage=[],
        hotspots=[hotspot("F:orders/OrderManager.src", "orders/OrderManager.src", 12, 2.0)],
    )

    return {
        "index.json": c.BundleIndex(
            repo_id=REPO_ID,
            repo=REPO,
            host_url=None,
            end_sha=SHA_END,
            params_hash=PARAMS_HASH,
            synthetic=True,
            snapshots=[before_ref, end_ref],
            files=FILES,
        ),
        "findings.json": c.FindingsFile(findings=findings),
        "decisions.json": c.DecisionsFile(decisions=decisions, checks=checks),
        "map.json": the_map,
        "layouts.json": build_layouts(findings, the_map),
        "before_after.json": before_after,
        "report.json": report,
        **code_records(src),
    }


# --- The wide fixture --------------------------------------------------------------

WIDE = "example/fixture-wide"
WIDE_ID = "fixture-wide"
WIDE_DATES = ["2024-12-01", "2025-03-01", "2026-11-27"]
WIDE_SHAS = ["0" * 37 + "101", "0" * 37 + "102", "0" * 37 + "103"]
WIDE_PARAMS_HASH = "0" * 63 + "1"

# name, changes in 12 months, files as (path, lines)
WIDE_MODULES: list[tuple[str, int, list[tuple[str, int]]]] = [
    (
        "web",
        64,
        [("Home.view", 140), ("Cart.view", 120), ("Profile.view", 90), ("Layout.view", 210)],
    ),
    (
        "admin",
        30,
        [("UserAdmin.src", 310), ("AuditLog.src", 220), ("Export.src", 180), ("Settings.src", 150)],
    ),
    ("reports", 18, [("Monthly.src", 300), ("Exports.src", 240), ("Charts.src", 200)]),
    (
        "api",
        75,
        [("Routes.src", 380), ("Handlers.src", 520), ("Auth.src", 210), ("Errors.src", 100)],
    ),
    (
        "search",
        52,
        [("SortKey.src", 25), ("QueryParser.src", 610), ("Ranking.src", 330), ("Suggest.src", 180)],
    ),
    ("checkout", 61, [("CartTotals.src", 280), ("Flow.src", 350), ("Coupons.src", 200)]),
    (
        "orders",
        120,
        [
            ("OrderStatus.src", 30),
            ("OrderService.src", 720),
            ("OrderQueue.src", 340),
            ("Returns.src", 280),
        ],
    ),
    (
        "accounts",
        40,
        [("Profile.src", 230), ("Session.src", 190), ("Login.src", 260), ("Roles.src", 150)],
    ),
    ("catalog", 33, [("Listing.src", 300), ("Product.src", 420), ("Pricing.src", 260)]),
    (
        "billing",
        70,
        [
            ("CurrencyCode.src", 40),
            ("Invoice.src", 560),
            ("PriceRules.src", 240),
            ("Payments.src", 380),
        ],
    ),
    ("shipping", 25, [("Rates.src", 300), ("Labels.src", 220), ("Tracking.src", 260)]),
    ("notify", 28, [("Channel.src", 120), ("Message.src", 90), ("Mailer.src", 210)]),
    (
        "storage",
        36,
        [("Ledger.src", 260), ("Records.src", 400), ("Index.src", 330), ("Cache.src", 210)],
    ),
    (
        "core",
        80,
        [("Config.src", 260), ("Events.src", 200), ("Startup.src", 150), ("Errors.src", 120)],
    ),
]

# Per-file values that the findings depend on; everything else is spread by line count.
WIDE_PINS: dict[str, dict[str, float | int]] = {
    "web/Home.view": {"exceptions": 1, "share": 1.0},
    "web/Cart.view": {"exceptions": 1},
    "web/Profile.view": {"exceptions": 1},
    "admin/UserAdmin.src": {"exceptions": 2},
    "admin/AuditLog.src": {"exceptions": 1},
    "admin/Export.src": {"exceptions": 1},
    "storage/Ledger.src": {"exceptions": 1},
    "accounts/Profile.src": {"exceptions": 1},
    "accounts/Session.src": {"exceptions": 1},
    "catalog/Listing.src": {"exceptions": 1},
    "core/Events.src": {"exceptions": 2, "links_out": 2},
    "core/Startup.src": {"exceptions": 1, "links_out": 1},
    "core/Errors.src": {"exceptions": 1, "links_out": 1},
    "core/Config.src": {"links_out": 0, "links_in": 90, "changes": 46},
    "billing/CurrencyCode.src": {"links_in": 3},
    "orders/OrderStatus.src": {"links_in": 6},
    "search/SortKey.src": {"links_in": 2},
    "orders/OrderService.src": {"changes": 27, "share": 0.15},
    "search/QueryParser.src": {"changes": 19},
}

# Module links at the three snapshots. notify is added after the sponsor date.
WIDE_EDGES: dict[Pair, tuple[int, int, int]] = {
    ("web", "api"): (30, 34, 41),
    ("web", "search"): (8, 9, 12),
    ("web", "checkout"): (12, 14, 18),
    ("web", "accounts"): (6, 6, 7),
    ("web", "storage"): (0, 0, 3),
    ("web", "core"): (20, 22, 25),
    ("admin", "reports"): (4, 4, 5),
    ("admin", "api"): (10, 11, 14),
    ("admin", "accounts"): (9, 10, 12),
    ("admin", "storage"): (1, 1, 4),
    ("admin", "core"): (11, 12, 13),
    ("reports", "api"): (7, 8, 9),
    ("reports", "storage"): (3, 3, 0),
    ("reports", "core"): (6, 6, 8),
    ("api", "search"): (5, 6, 6),
    ("api", "checkout"): (9, 10, 12),
    ("api", "orders"): (14, 15, 18),
    ("api", "accounts"): (11, 12, 13),
    ("api", "catalog"): (8, 9, 10),
    ("api", "core"): (15, 16, 19),
    ("search", "catalog"): (12, 13, 16),
    ("search", "storage"): (6, 6, 7),
    ("search", "core"): (5, 5, 6),
    ("checkout", "orders"): (16, 18, 21),
    ("checkout", "accounts"): (4, 4, 5),
    ("checkout", "billing"): (9, 10, 12),
    ("checkout", "core"): (7, 8, 9),
    ("orders", "accounts"): (25, 27, 30),
    ("orders", "catalog"): (14, 15, 17),
    ("orders", "billing"): (18, 19, 22),
    ("orders", "shipping"): (10, 11, 13),
    ("orders", "notify"): (0, 0, 6),
    ("orders", "storage"): (20, 22, 26),
    ("orders", "core"): (22, 24, 28),
    ("accounts", "orders"): (0, 1, 2),
    ("accounts", "notify"): (0, 0, 4),
    ("accounts", "storage"): (12, 13, 15),
    ("accounts", "core"): (9, 10, 11),
    ("catalog", "search"): (1, 1, 1),
    ("catalog", "storage"): (14, 15, 17),
    ("catalog", "core"): (8, 8, 9),
    ("billing", "notify"): (0, 0, 3),
    ("billing", "storage"): (16, 17, 20),
    ("billing", "core"): (12, 13, 15),
    ("shipping", "notify"): (0, 0, 2),
    ("shipping", "storage"): (6, 7, 8),
    ("shipping", "core"): (5, 5, 6),
    ("notify", "storage"): (0, 0, 3),
    ("notify", "core"): (0, 0, 7),
    ("storage", "billing"): (0, 0, 1),
    ("storage", "core"): (10, 11, 12),
    ("core", "notify"): (0, 0, 4),
}


def _wide_sources() -> Sources:
    src = Sources(repo=WIDE, snapshot_sha=WIDE_SHAS[-1])

    def imports(path: str, loc: int, at: dict[int, str]) -> None:
        module = path.split("/", 1)[0]
        src.add(path, synthetic_text(loc, {2: f"module {module}"} | at))

    def declaration(path: str, loc: int, kind: str, name: str, end: int) -> None:
        lines = {1: f"{kind} {name} {{", 2: "    " + SOURCE_HEADER, end: "}"}
        lines |= {n: f"    value_{n - 2}: Code" for n in range(3, end)}
        src.add(path, synthetic_text(loc, lines))

    def functions(
        path: str, loc: int, spans: list[tuple[int, int, str]], extra: dict[int, str]
    ) -> None:
        lines = dict(extra)
        for start, end, name in spans:
            lines |= {start: f"    fn {name}(input) {{", end: "    }"}
        src.add(path, synthetic_text(loc, lines))

    imports("web/Home.view", 140, {4: "import storage.Records"})
    imports("web/Cart.view", 120, {5: "import storage.Records"})
    imports("web/Profile.view", 90, {3: "import storage.Index"})
    imports("admin/UserAdmin.src", 310, {6: "import storage.Records", 7: "import storage.Index"})
    imports("admin/AuditLog.src", 220, {5: "import storage.Ledger"})
    imports("admin/Export.src", 180, {4: "import storage.Records"})
    imports("storage/Ledger.src", 260, {3: "import billing.CurrencyCode"})
    imports("accounts/Profile.src", 230, {4: "import orders.OrderStatus"})
    imports("accounts/Session.src", 190, {3: "import orders.OrderStatus"})
    imports("catalog/Listing.src", 300, {3: "import search.SortKey"})
    imports("core/Events.src", 200, {3: "import notify.Channel", 4: "import notify.Message"})
    imports("core/Startup.src", 150, {5: "import notify.Mailer"})
    imports("core/Errors.src", 120, {4: "import notify.Message"})
    declaration("billing/CurrencyCode.src", 40, "type", "CurrencyCode", 14)
    declaration("orders/OrderStatus.src", 30, "enum", "OrderStatus", 12)
    declaration("search/SortKey.src", 25, "enum", "SortKey", 10)
    functions(
        "orders/OrderService.src",
        720,
        [(60, 170, "submit"), (250, 340, "reprice"), (500, 575, "cancel")],
        {2: "module orders", 3: "import core.Config", 5: "class OrderService {", 720: "}"},
    )
    functions(
        "billing/Invoice.src",
        560,
        [(40, 130, "render"), (200, 270, "totals"), (330, 390, "send")],
        {2: "module billing", 3: "import core.Config", 5: "class Invoice {", 560: "}"},
    )
    functions(
        "search/QueryParser.src",
        610,
        [(30, 110, "parseClause"), (140, 200, "parseRange")],
        {2: "module search"},
    )
    functions("checkout/CartTotals.src", 280, [(30, 90, "applyPriceRules")], {2: "module checkout"})
    functions("billing/PriceRules.src", 240, [(20, 75, "rulesFor")], {2: "module billing"})

    rule_lines = {
        10: "[rule web-not-storage]",
        11: "from = web",
        12: "to = storage",
        13: "action = fail-build",
        14: "note = web code goes through api",
    }
    src.add(
        "build/rules.cfg",
        synthetic_text(
            30,
            rule_lines,
            header="# Synthetic fixture file. Not from any real repository.",
            filler=lambda n: f"# setting {n}",
        ),
    )
    doc_lines = [
        "# 0004 Admin code reaches storage only through api",
        "",
        "Synthetic fixture document. Not from any real repository.",
        "",
        "## Context",
        "",
        "Admin screens read and change stored records.",
        "Reading storage directly skips the checks in api.",
        "",
        "## Decision",
        "",
        "Admin code calls api for every stored record.",
        "api is the only door into storage for admin.",
        "",
        "## Consequences",
        "Admin code must not import storage directly.",
    ]
    src.add(
        "docs/decisions/0004-admin-storage-via-api.md",
        synthetic_text(
            24,
            {n: line for n, line in enumerate(doc_lines, start=1)},
            header=None,
            filler=_text_filler,
        ),
        language="markdown",
    )
    return src


def _status(previous: c.DecisionCheck | None, conformance: float, modules: int) -> str:
    """The first matching status of spec.md §9.2, on conformance and modules covered."""
    if conformance < 0.9:
        return "broken"
    if previous and previous.conformance - conformance > 0.01:
        return "slipping"
    if previous and modules > previous.modules_covered:
        return "spreading"
    if conformance >= 0.98:
        return "holding"
    return "mostly_holding"


def build_wide() -> dict[str, c.Record]:
    src = _wide_sources()
    dates, shas = WIDE_DATES, WIDE_SHAS
    modules = [
        ModuleSpec(
            name,
            changes,
            [
                FileSpec(f"{name}/{file}", loc, **WIDE_PINS.get(f"{name}/{file}", {}))  # type: ignore[arg-type]
                for file, loc in files
            ],
        )
        for name, changes, files in WIDE_MODULES
    ]
    order = [m.id for m in modules]
    counts = [
        {(f"M:{a}", f"M:{b}"): values[i] for (a, b), values in WIDE_EDGES.items()} for i in range(3)
    ]
    counts = [
        dict(sorted(k.items(), key=lambda kv: (order.index(kv[0][0]), order.index(kv[0][1]))))
        for k in counts
    ]
    end = counts[-1]

    def n(a: str, b: str) -> int:
        return end[(f"M:{a}", f"M:{b}")]

    ev_count = 0

    def lines(path: str, start: int, end_line: int, role: str) -> c.Evidence:
        nonlocal ev_count
        ev_count += 1
        return src.lines(f"E{ev_count}", path, start, end_line, role)

    def commits(role: str, labels: list[str]) -> c.Evidence:
        nonlocal ev_count
        ev_count += 1
        return src.commits(f"E{ev_count}", role, [synthetic_sha(x) for x in labels])

    web_storage = [
        lines("web/Home.view", 4, 4, "offending import"),
        lines("web/Cart.view", 5, 5, "offending import"),
        lines("web/Profile.view", 3, 3, "offending import"),
    ]
    web_rule = lines("build/rules.cfg", 10, 14, "rule source")
    admin_storage = [
        lines("admin/UserAdmin.src", 6, 6, "offending import"),
        lines("admin/UserAdmin.src", 7, 7, "offending import"),
        lines("admin/AuditLog.src", 5, 5, "offending import"),
        lines("admin/Export.src", 4, 4, "offending import"),
    ]
    admin_rule = lines("docs/decisions/0004-admin-storage-via-api.md", 1, 16, "rule source")
    storage_billing = lines("storage/Ledger.src", 3, 3, "offending import")
    currency = lines("billing/CurrencyCode.src", 1, 14, "imported declaration")
    accounts_orders = [
        lines("accounts/Profile.src", 4, 4, "offending import"),
        lines("accounts/Session.src", 3, 3, "offending import"),
    ]
    order_status = lines("orders/OrderStatus.src", 1, 12, "imported declaration")
    catalog_search = lines("catalog/Listing.src", 3, 3, "offending import")
    sort_key = lines("search/SortKey.src", 1, 10, "imported declaration")
    core_notify = [
        lines("core/Events.src", 3, 4, "offending import"),
        lines("core/Startup.src", 5, 5, "offending import"),
        lines("core/Errors.src", 4, 4, "offending import"),
    ]
    config_users = [
        lines("orders/OrderService.src", 3, 3, "direct user"),
        lines("billing/Invoice.src", 3, 3, "direct user"),
    ]
    config_commits = commits("changes", [f"config change {i}" for i in range(1, 6)])
    partners = [
        lines("checkout/CartTotals.src", 30, 90, "partner file"),
        lines("billing/PriceRules.src", 20, 75, "partner file"),
    ]
    partner_commits = commits("shared commits", [f"shared change {i}" for i in range(1, 8)])
    service_outline = lines("orders/OrderService.src", 5, 720, "class outline")
    invoice_outline = lines("billing/Invoice.src", 5, 560, "class outline")
    parser_functions = [
        lines("search/QueryParser.src", 30, 110, "complex function"),
        lines("search/QueryParser.src", 140, 200, "complex function"),
    ]
    reports_commits = commits("restructuring commits", ["reports via api 1", "reports via api 2"])
    notify_commits = commits(
        "pull request commits", ["add notify 1", "add notify 2", "add notify 3"]
    )
    orders_commits = commits("restructuring commits", ["orders folders 1", "orders folders 2"])

    refs = {
        ("M:web", "M:storage"): web_storage,
        ("M:admin", "M:storage"): admin_storage,
        ("M:storage", "M:billing"): [storage_billing],
        ("M:accounts", "M:orders"): accounts_orders,
        ("M:catalog", "M:search"): [catalog_search],
        ("M:core", "M:notify"): core_notify,
    }
    edges = make_edges(end, refs)
    the_map = build_map(
        WIDE_ID,
        shas[-1],
        modules,
        edges,
        {
            "M:orders": (
                "Synthetic stand-in for a generated description. Takes made-up orders "
                "from intake to hand-off and keeps their status."
            ),
            "M:billing": (
                "Synthetic stand-in for a generated description. Turns made-up orders "
                "into invoices and applies price rules."
            ),
        },
    )

    # Decisions and their checks at the three snapshots.
    decisions = [
        c.Decision(
            id="fixture-wide/acyclic-modules",
            statement="No loops between modules.",
            shape="acyclic",
            args={"scope": "M:*"},
            source=c.DecisionSource(
                kind="written", path="docs/decisions/0002-no-module-loops.md", lines=[1, 14]
            ),
            scope={"modules_covered": 14},
            proposed_by="ai",
            reviewed=True,
        ),
        c.Decision(
            id="fixture-wide/admin-storage-via-api",
            statement="Admin code reaches storage only through api.",
            shape="only_via",
            args={"from": "M:admin", "target": "M:storage", "via": "M:api"},
            source=c.DecisionSource(
                kind="written", path="docs/decisions/0004-admin-storage-via-api.md", lines=[1, 16]
            ),
            scope={"modules_covered": 3},
            proposed_by="ai",
            reviewed=True,
        ),
        c.Decision(
            id="fixture-wide/one-owner-per-module",
            statement="Each module has one owning team.",
            shape=None,
            source=c.DecisionSource(
                kind="written", path="docs/decisions/0001-ownership.md", lines=[1, 8]
            ),
            proposed_by="hand",
            reviewed=True,
        ),
        c.Decision(
            id="fixture-wide/production-not-tests",
            statement="Production code does not depend on test code.",
            shape="direction",
            args={"from": "kind:production", "to": "kind:test"},
            source=c.DecisionSource(kind="universal"),
            scope={"modules_covered": 14},
            proposed_by="computed",
            reviewed=True,
        ),
        c.Decision(
            id="fixture-wide/web-not-storage",
            statement="Web code does not use storage directly.",
            shape="forbid",
            args={"from": "M:web", "to": "M:storage"},
            source=c.DecisionSource(kind="enforced", path="build/rules.cfg", lines=[10, 14]),
            scope={"modules_covered": 2},
            proposed_by="ai",
            reviewed=True,
        ),
        c.Decision(
            id="fixture-wide/web-uses-service",
            statement="Web-facing code uses service code, never the reverse.",
            shape="direction",
            args={"from": "role:web", "to": "role:service"},
            source=c.DecisionSource(kind="habit"),
            scope={"modules_covered": 3},
            proposed_by="computed",
            reviewed=True,
        ),
    ]
    loc_end = sum(f.loc for m in modules for f in m.files)
    loc_by_date = [round(loc_end * 0.8), round(loc_end * 0.85), loc_end]

    def acyclic(k: dict[Pair, int]) -> tuple[int, int, int]:
        live = [p for p, v in k.items() if v > 0]
        mods = {m for p in live for m in p}
        return len(live), two_way_pairs(k), len(mods)

    plan: dict[str, list[tuple[int, int, int]]] = {
        "fixture-wide/acyclic-modules": [acyclic(k) for k in counts],
        "fixture-wide/admin-storage-via-api": [(34, 1, 3), (38, 1, 3), (40, 4, 3)],
        "fixture-wide/production-not-tests": [(200, 0, 13), (230, 0, 13), (260, 0, 14)],
        "fixture-wide/web-not-storage": [(20, 0, 2), (22, 0, 2), (25, 3, 2)],
        "fixture-wide/web-uses-service": [(60, 0, 3), (66, 0, 3), (75, 0, 3)],
    }
    checks: list[c.DecisionCheck] = []
    for decision_id, rows in plan.items():
        previous = None
        for i, (opp, exc, mods) in enumerate(rows):
            conformance = round(1 - exc / opp, 4)
            check = c.DecisionCheck(
                decision_id=decision_id,
                snapshot_sha=shas[i],
                snapshot_date=dates[i],
                opportunities=opp,
                exceptions=exc,
                conformance=conformance,
                exceptions_per_kloc=round(exc / (loc_by_date[i] / 1000), 2),
                modules_covered=mods,
                status=_status(previous, conformance, mods),
            )
            checks.append(check)
            previous = check

    # Findings, ranked afterwards.
    run = c.FindingRun(
        end_sha=shas[-1],
        snapshot_sha=shas[-1],
        snapshot_date=dates[-1],
        params_hash=WIDE_PARAMS_HASH,
    )
    statements = {d.id: d.statement for d in decisions}
    core_out = sum(v for (s, _), v in end.items() if s == "M:core")
    core_in = sum(v for (_, d), v in end.items() if d == "M:core")
    core_users = sorted({s for (s, d), v in end.items() if d == "M:core" and v > 0})
    instability = round(core_out / (core_in + core_out), 2)

    def at(e: c.Evidence) -> str:
        return f"{e.path}:{e.start_line}"

    def loop_finding(
        weak: str,
        strong: str,
        offending: list[c.Evidence],
        declared: c.Evidence,
        symbol: str,
        users: int,
        prio: tuple[float, float, float, float, float],
        values: list[float],
        origin: tuple[float, float],
    ) -> dict:
        w, s = n(weak, strong), n(strong, weak)
        pair = sorted([f"M:{weak}", f"M:{strong}"])
        fid = f"fixture-wide/cheap_loop/{pair[0]}|{pair[1]}"
        summary = cheap_loop_summary(weak, strong, w, at(offending[0]), s, users, symbol)
        loops = two_way_pairs(end)
        return dict(
            id=fid,
            type="cheap_loop",
            decision_id="fixture-wide/acyclic-modules",
            title=f"{weak} uses {strong} through {w} link(s); {strong} uses {weak} {s} times",
            summary=summary,
            targets=[
                c.Target(node_id=f"M:{weak}", role="source"),
                c.Target(node_id=f"M:{strong}", role="target"),
            ],
            facts=[
                c.Fact(key="weak_links", value=w, unit="links", source="stage3.edges"),
                c.Fact(key="strong_links", value=s, unit="links", source="stage3.edges"),
                c.Fact(key="direct_users", value=users, unit="files", source="stage3.edges"),
            ],
            evidence=[*offending, declared],
            prio=prio,
            values=values,
            origin=origin,
            link_quality=c.LinkQuality(how="import-path", measured_agreement=0.97),
            judgement=c.Judgement(
                finding_id=fid,
                verdict="misplaced_type",
                confidence="medium",
                claim=summary,
                facts_used=["weak_links", "strong_links", "direct_users"],
                citations=[
                    c.Citation(evidence_id=e.id, start_line=e.start_line, end_line=e.end_line)  # type: ignore[arg-type]
                    for e in offending
                ],
                fix=c.Fix(
                    text=f"The candidate fix is to move `{symbol}` into `{weak}`.",
                    action="move_symbol",
                    symbol=symbol,
                    from_=f"M:{strong}",
                    to=f"M:{weak}",
                ),
                status="template",
            ),
            simulation=c.Simulation(
                simulated=True,
                target_link_removed=True,
                loops_before=loops,
                loops_after=loops - 1,
                links_removed=w,
                links_added=0,
                cell_changes=[c.CellChange(src=f"M:{weak}", dst=f"M:{strong}", before=w, after=0)],
            ),
        )

    web_n, admin_n = n("web", "storage"), n("admin", "storage")
    specs = [
        dict(
            id="fixture-wide/broken_rule/M:storage|M:web",
            type="broken_rule",
            decision_id="fixture-wide/web-not-storage",
            title=f"web uses storage in {web_n} places, which an enforced build rule forbids",
            summary=broken_rule_summary(
                "web",
                "storage",
                web_n,
                at(web_storage[0]),
                statements["fixture-wide/web-not-storage"],
                "build/rules.cfg, lines 10–14",
            ),
            targets=[
                c.Target(node_id="M:web", role="source"),
                c.Target(node_id="M:storage", role="target"),
            ],
            facts=[
                c.Fact(key="violating_links", value=web_n, unit="links", source="stage5.decisions"),
                c.Fact(key="files", value=3, unit="files", source="stage5.decisions"),
            ],
            evidence=[*web_storage, web_rule],
            prio=(0.9, 0.7, 0.8, 1.0, 1.0),
            values=[counts[i][("M:web", "M:storage")] for i in range(3)],
            origin=(1.0, 0.33),
            link_quality=c.LinkQuality(how="import-path", measured_agreement=0.97),
            judgement=c.Judgement(
                finding_id="fixture-wide/broken_rule/M:storage|M:web",
                verdict="missing_api",
                confidence="medium",
                claim=(
                    "Synthetic stand-in for a checked claim: `web` reads stored records "
                    "directly (web/Home.view:4) because `api` offers no call that returns them."
                ),
                facts_used=["violating_links"],
                citations=[c.Citation(evidence_id=web_storage[0].id, start_line=4, end_line=4)],
                fix=c.Fix(
                    text="Add a records call to `api` and use it from `web`.",
                    action="route_through_api",
                    from_="M:web",
                    to="M:api",
                ),
                status="ai",
                model="synthetic-model",
                prompt_version="synthetic-b-1",
                cache_key=hashlib.sha256(b"synthetic judgement web-not-storage").hexdigest(),
                votes=["missing_api", "missing_api", "missing_api"],
            ),
            simulation=c.Simulation(
                simulated=True,
                target_link_removed=True,
                loops_before=two_way_pairs(end),
                loops_after=two_way_pairs(end),
                links_removed=web_n,
                links_added=0,
                cell_changes=[c.CellChange(src="M:web", dst="M:storage", before=web_n, after=0)],
            ),
        ),
        dict(
            id="fixture-wide/broken_rule/M:admin|M:storage",
            type="broken_rule",
            decision_id="fixture-wide/admin-storage-via-api",
            title=f"admin reaches storage directly in {admin_n} places instead of through api",
            summary=broken_rule_summary(
                "admin",
                "storage",
                admin_n,
                at(admin_storage[0]),
                statements["fixture-wide/admin-storage-via-api"],
                "docs/decisions/0004-admin-storage-via-api.md, lines 1–16",
            ),
            targets=[
                c.Target(node_id="M:admin", role="source"),
                c.Target(node_id="M:storage", role="target"),
            ],
            facts=[
                c.Fact(
                    key="violating_links", value=admin_n, unit="links", source="stage5.decisions"
                ),
                c.Fact(key="files", value=3, unit="files", source="stage5.decisions"),
            ],
            evidence=[*admin_storage, admin_rule],
            prio=(1.0, 0.6, 0.5, 0.9, 0.8),
            values=[counts[i][("M:admin", "M:storage")] for i in range(3)],
            origin=(0.75, 0.0),
            link_quality=c.LinkQuality(how="import-path", measured_agreement=0.97),
            simulation=c.Simulation(
                simulated=True,
                target_link_removed=True,
                loops_before=two_way_pairs(end),
                loops_after=two_way_pairs(end),
                links_removed=admin_n,
                links_added=admin_n,
                cell_changes=[
                    c.CellChange(
                        src="M:admin",
                        dst="M:api",
                        before=n("admin", "api"),
                        after=n("admin", "api") + admin_n,
                    ),
                    c.CellChange(src="M:admin", dst="M:storage", before=admin_n, after=0),
                ],
            ),
        ),
        loop_finding(
            "storage",
            "billing",
            [storage_billing],
            currency,
            "CurrencyCode",
            4,
            (0.8, 0.9, 0.6, 0.9, 1.0),
            [counts[i][("M:storage", "M:billing")] for i in range(3)],
            (1.0, 0.0),
        ),
        loop_finding(
            "accounts",
            "orders",
            accounts_orders,
            order_status,
            "OrderStatus",
            9,
            (1.0, 0.8, 0.9, 0.9, 1.0),
            [counts[i][("M:accounts", "M:orders")] for i in range(3)],
            (0.5, 0.25),
        ),
        loop_finding(
            "catalog",
            "search",
            [catalog_search],
            sort_key,
            "SortKey",
            2,
            (0.6, 0.5, 0.4, 0.9, 1.0),
            [counts[i][("M:catalog", "M:search")] for i in range(3)],
            (0.0, 0.0),
        ),
        dict(
            id="fixture-wide/foundation_on_features/M:core|M:notify",
            type="foundation_on_features",
            decision_id="fixture-wide/acyclic-modules",
            title=(
                f"core is used by {len(core_users)} modules and uses the feature module "
                f"notify through {n('core', 'notify')} links"
            ),
            summary=foundation_summary(
                "core",
                len(core_users),
                len(modules),
                instability,
                "notify",
                n("core", "notify"),
                at(core_notify[0]),
            ),
            targets=[
                c.Target(node_id="M:core", role="source"),
                c.Target(node_id="M:notify", role="target"),
            ],
            facts=[
                c.Fact(key="instability", value=instability, source="stage3.edges"),
                c.Fact(
                    key="user_modules", value=len(core_users), unit="modules", source="stage3.edges"
                ),
                c.Fact(
                    key="feature_links",
                    value=n("core", "notify"),
                    unit="links",
                    source="stage3.edges",
                ),
            ],
            evidence=core_notify,
            prio=(1.0, 1.0, 0.7, 0.9, 0.8),
            values=[counts[i][("M:core", "M:notify")] for i in range(3)],
            origin=(1.0, 0.5),
            link_quality=c.LinkQuality(how="import-path", measured_agreement=0.97),
            judgement=c.Judgement(
                finding_id="fixture-wide/foundation_on_features/M:core|M:notify",
                verdict="legitimate_wiring",
                confidence="low",
                claim=(
                    "Synthetic stand-in for a checked claim: `core` starts the notify "
                    "channels at start-up (core/Startup.src:5), which may be deliberate wiring."
                ),
                facts_used=["feature_links"],
                citations=[c.Citation(evidence_id=core_notify[1].id, start_line=5, end_line=5)],
                fix=c.Fix(
                    text="Let `notify` register itself with `core` instead.",
                    action="invert_dependency",
                    from_="M:core",
                    to="M:notify",
                ),
                status="ai",
                model="synthetic-model",
                prompt_version="synthetic-b-1",
                cache_key=hashlib.sha256(b"synthetic judgement core-notify").hexdigest(),
                votes=["legitimate_wiring", "legitimate_wiring", "missing_api"],
            ),
            simulation=c.Simulation(
                simulated=True,
                target_link_removed=True,
                loops_before=two_way_pairs(end),
                loops_after=two_way_pairs(end) - 1,
                links_removed=n("core", "notify"),
                links_added=0,
                cell_changes=[
                    c.CellChange(src="M:core", dst="M:notify", before=n("core", "notify"), after=0)
                ],
            ),
        ),
        dict(
            id="fixture-wide/shaky_foundation/F:core/Config.src",
            type="shaky_foundation",
            title="core/Config.src is used by 31 files and changed 46 times in 12 months",
            summary=shaky_summary("core/Config.src", 31, 46),
            targets=[c.Target(node_id="F:core/Config.src", role="file")],
            facts=[
                c.Fact(key="direct_users", value=31, unit="files", source="stage3.edges"),
                c.Fact(key="changes_12m", value=46, unit="changes", source="stage1.history"),
            ],
            evidence=[*config_users, config_commits],
            prio=(0.9, 1.0, 1.0, 0.8, 0.6),
            values=[30, 34, 46],
            origin=(0.6, 0.1),
        ),
        dict(
            id="fixture-wide/hidden_partners/F:billing/PriceRules.src|F:checkout/CartTotals.src",
            type="hidden_partners",
            title=(
                "checkout/CartTotals.src and billing/PriceRules.src changed together in "
                "7 commits with no link between them"
            ),
            summary=hidden_partners_summary(
                "checkout/CartTotals.src", "billing/PriceRules.src", 7, 41
            ),
            targets=[
                c.Target(node_id="F:checkout/CartTotals.src", role="partner"),
                c.Target(node_id="F:billing/PriceRules.src", role="partner"),
            ],
            facts=[
                c.Fact(key="shared_commits", value=7, unit="commits", source="stage1.history"),
                c.Fact(key="shared_share", value=0.41, source="stage1.history"),
            ],
            evidence=[*partners, partner_commits],
            prio=(0.7, 0.4, 0.8, 0.8, 0.8),
            values=[9, 8, 7],
            origin=(0.4, 0.0),
        ),
        dict(
            id="fixture-wide/overloaded_class/F:orders/OrderService.src#OrderService",
            type="overloaded_class",
            title=(
                "OrderService has 716 lines, depends on 31 project classes and is used by 22 files"
            ),
            summary=overloaded_summary(
                "OrderService",
                716,
                31,
                22,
                "`submit` (lines 60–170), `reprice` (lines 250–340) and `cancel` (lines 500–575)",
            ),
            targets=[c.Target(node_id="F:orders/OrderService.src#OrderService", role="class")],
            facts=[
                c.Fact(key="lines", value=716, unit="lines", source="stage2.definitions"),
                c.Fact(key="dependencies", value=31, unit="classes", source="stage3.edges"),
                c.Fact(key="direct_users", value=22, unit="files", source="stage3.edges"),
            ],
            evidence=[service_outline],
            prio=(1.0, 0.9, 0.9, 0.8, 0.6),
            values=[610, 650, 716],
            origin=(0.15, 0.04),
        ),
        dict(
            id="fixture-wide/overloaded_class/F:billing/Invoice.src#Invoice",
            type="overloaded_class",
            title="Invoice has 556 lines, depends on 24 project classes and is used by 12 files",
            summary=overloaded_summary(
                "Invoice",
                556,
                24,
                12,
                "`render` (lines 40–130), `totals` (lines 200–270) and `send` (lines 330–390)",
            ),
            targets=[c.Target(node_id="F:billing/Invoice.src#Invoice", role="class")],
            facts=[
                c.Fact(key="lines", value=556, unit="lines", source="stage2.definitions"),
                c.Fact(key="dependencies", value=24, unit="classes", source="stage3.edges"),
                c.Fact(key="direct_users", value=12, unit="files", source="stage3.edges"),
            ],
            evidence=[invoice_outline],
            prio=(0.5, 0.6, 0.5, 0.8, 0.6),
            values=[556, 556, 556],
            origin=(0.0, 0.0),
        ),
        dict(
            id="fixture-wide/large_complex_changed/F:search/QueryParser.src",
            type="large_complex_changed",
            title="search/QueryParser.src changed 19 times in 12 months and has 64 branches",
            summary=large_complex_summary(
                "search/QueryParser.src",
                19,
                64,
                "`parseClause` (lines 30–110) and `parseRange` (lines 140–200)",
            ),
            targets=[c.Target(node_id="F:search/QueryParser.src", role="file")],
            facts=[
                c.Fact(key="changes_12m", value=19, unit="changes", source="stage1.history"),
                c.Fact(key="branches", value=64, unit="branches", source="stage2.definitions"),
                c.Fact(key="score", value=19 * 64, source="stage5.findings"),
            ],
            evidence=parser_functions,
            prio=(1.0, 0.7, 0.9, 0.8, 0.6),
            values=[900, 1010, 1216],
            origin=(0.3, 0.05),
        ),
    ]

    # Rank: priority descending, then id; supporting detail never enters the top 10.
    for spec in specs:
        spec["priority"] = priority(*spec.pop("prio"))
    main = sorted(
        (s for s in specs if s["type"] != "large_complex_changed"),
        key=lambda s: (-s["priority"].score, s["id"]),
    )
    supporting = sorted(
        (s for s in specs if s["type"] == "large_complex_changed"),
        key=lambda s: (-s["priority"].score, s["id"]),
    )
    findings = []
    for rank, spec in enumerate([*main, *supporting], start=1):
        values = spec.pop("values")
        after, ai_marked = spec.pop("origin")
        spec["priority"] = spec["priority"].model_copy(update={"rank": rank})
        findings.append(
            c.Finding(
                run=run,
                trend=trend(dates, values),
                origin=c.Origin(
                    lines_after_2025_03=after, lines_ai_marked=ai_marked, note=ORIGIN_NOTE
                ),
                simulation=spec.pop("simulation", c.Simulation(simulated=False)),
                caveats=[NOTE],
                **spec,
            )
        )

    refs_by_date = [
        c.SnapshotRef(date=dates[0], sha=shas[0], role="quarter"),
        c.SnapshotRef(date=dates[1], sha=shas[1], role="sponsor_date"),
        c.SnapshotRef(date=dates[2], sha=shas[2], role="end"),
    ]
    changes = [
        c.StructuralChange(
            id="fixture-wide/change/link_added/M:core>M:notify",
            title="New link: core uses notify",
            kind="link_added",
            label="no_stated_intent",
            basis=None,
            source="computed",
            evidence=core_notify,
        ),
        c.StructuralChange(
            id="fixture-wide/change/link_added/M:storage>M:billing",
            title="New link: storage uses billing",
            kind="link_added",
            label="no_stated_intent",
            basis=None,
            source="computed",
            evidence=[storage_billing],
        ),
        c.StructuralChange(
            id="fixture-wide/change/link_added/M:web>M:storage",
            title="New link: web uses storage",
            kind="link_added",
            label="no_stated_intent",
            basis=None,
            source="computed",
            evidence=web_storage,
        ),
        c.StructuralChange(
            id="fixture-wide/change/link_removed/M:reports>M:storage",
            title="Removed link: reports no longer uses storage directly",
            kind="link_removed",
            label="planned",
            basis="restructuring_commit",
            source="computed",
            evidence=[reports_commits],
        ),
        c.StructuralChange(
            id="fixture-wide/change/module_added/M:notify",
            title="New module: notify",
            kind="module_added",
            label="planned",
            basis="pr_goal",
            source="ai",
            evidence=[notify_commits],
        ),
        c.StructuralChange(
            id="fixture-wide/change/restructuring/M:orders",
            title=(
                "orders reorganised into sub-folders; most of the change disappears under "
                "the old layout"
            ),
            kind="restructuring",
            label="planned",
            basis="same_code_old_layout",
            source="computed",
            evidence=[orders_commits],
        ),
    ]
    before_after = c.BeforeAfterFile(
        before=refs_by_date[1],
        after=refs_by_date[2],
        adoption_date="2025-06-02",
        module_order=order,
        cells=cells(counts[1], counts[2], order),
        changes=sorted(changes, key=lambda ch: ch.id),
        yardsticks=yardstick_series(dates, counts, order, checks),
    )

    file_paths = [f.path for m in modules for f in m.files]
    report = c.ReportFile(
        yardsticks=yardsticks_at_end(
            end, order, [ch for ch in checks if ch.snapshot_sha == shas[-1]]
        ),
        weights=WEIGHTS,
        batch_simulation=batch_simulation(findings, end),
        coverage=[
            c.CoverageRow(
                language="synthetic (.src)",
                files_read=sum(p.endswith(".src") for p in file_paths),
                files_with_unread=2,
                imports_linked_share=0.93,
                imports_outside_share=0.05,
                imports_unexplained=4,
                link_agreement=0.97,
            ),
            c.CoverageRow(
                language="synthetic-view (.view)",
                files_read=sum(p.endswith(".view") for p in file_paths),
                files_with_unread=0,
                imports_linked_share=0.88,
                imports_outside_share=0.1,
                imports_unexplained=1,
                link_agreement=None,
            ),
        ],
        limits=[
            NOTE,
            "AI share counts explicit markers only, so it is a lower bound.",
            "Links made only at run time, such as configuration wiring, are not seen.",
            "Three snapshots with no comparison group cannot show cause; the before and "
            "after panel is descriptive.",
        ],
        stability=[
            c.StabilityRow(test="identical_rerun", top5_overlap=1.0, top10_overlap=1.0, rbo=1.0),
            c.StabilityRow(test="fresh_ai_run", top5_overlap=1.0, top10_overlap=1.0, rbo=1.0),
            c.StabilityRow(
                test="commits_removed_5pct", top5_overlap=0.8, top10_overlap=0.9, rbo=0.91
            ),
            c.StabilityRow(
                test="end_date_minus_1_month", top5_overlap=0.8, top10_overlap=0.8, rbo=0.87
            ),
            c.StabilityRow(
                test="weights_changed_20pct", top5_overlap=1.0, top10_overlap=0.9, rbo=0.95
            ),
        ],
        usage=[
            c.UsageRow(
                job="A",
                model="synthetic-model",
                calls=3,
                cached_calls=0,
                input_tokens=9_600,
                output_tokens=1_200,
                cached_input_tokens=0,
                cost_usd=0.05,
            ),
            c.UsageRow(
                job="B",
                model="synthetic-model",
                calls=6,
                cached_calls=3,
                input_tokens=21_000,
                output_tokens=2_400,
                cached_input_tokens=10_500,
                cost_usd=0.09,
            ),
            c.UsageRow(
                job="C",
                model="synthetic-model",
                calls=2,
                cached_calls=0,
                input_tokens=4_800,
                output_tokens=400,
                cached_input_tokens=0,
                cost_usd=0.02,
            ),
        ],
        hotspots=sorted(
            [
                hotspot("F:core/Config.src", "core/Config.src", 22, 8.0),
                hotspot("F:orders/OrderService.src", "orders/OrderService.src", 15, 4.0),
                hotspot("F:search/QueryParser.src", "search/QueryParser.src", 10, 3.0),
            ],
            key=lambda h: (-h.z, h.node_id),
        ),
    )

    return {
        "index.json": c.BundleIndex(
            repo_id=WIDE_ID,
            repo=WIDE,
            host_url=None,
            end_sha=shas[-1],
            params_hash=WIDE_PARAMS_HASH,
            synthetic=True,
            snapshots=refs_by_date,
            files=FILES,
        ),
        "findings.json": c.FindingsFile(findings=findings),
        "decisions.json": c.DecisionsFile(decisions=decisions, checks=checks),
        "map.json": the_map,
        "layouts.json": build_layouts(findings, the_map),
        "before_after.json": before_after,
        "report.json": report,
        **code_records(src),
    }


# --- Consistency check -------------------------------------------------------------


def check_bundle(folder: str, files: dict[str, c.Record]) -> list[str]:
    """Everything a screen relies on across files. Returns one line per problem."""
    errors: list[str] = []

    def fail(message: str) -> None:
        errors.append(f"{folder}: {message}")

    index = files["index.json"]
    assert isinstance(index, c.BundleIndex)
    for key, name in index.files.items():
        if name not in files:
            fail(f"index lists {key} as {name}, which is not written")
    findings = files[index.files["findings"]].findings  # type: ignore[attr-defined]
    decisions = files[index.files["decisions"]]
    the_map = files[index.files["map"]]
    layouts = files[index.files["layouts"]]
    before_after = files[index.files["before_after"]]
    report = files[index.files["report"]]
    assert isinstance(decisions, c.DecisionsFile) and isinstance(the_map, c.MapFile)
    assert isinstance(layouts, c.LayoutsFile) and isinstance(before_after, c.BeforeAfterFile)
    assert isinstance(report, c.ReportFile)

    node_ids = {n.id for n in the_map.nodes}
    module_ids = {n.id for n in the_map.nodes if n.level == "module"}
    finding_ids = {f.id for f in findings}

    # Cells and cell changes name module nodes. The before-and-after grid also holds the
    # modules that exist only at the earlier date, so its cells name its own module order,
    # which holds every module node once.
    ba_order = set(before_after.module_order)
    for cell in before_after.cells:
        for end in (cell.src, cell.dst):
            if end not in ba_order:
                fail(f"before_after.cells names {end}, which is not in its module_order")
    if len(ba_order) != len(before_after.module_order):
        fail("before_after.module_order names a module more than once")
    for module in sorted(module_ids - ba_order):
        fail(f"before_after.module_order leaves out the module node {module}")
    cell_lists = [
        (f"{f.id} simulation.cell_changes", f.simulation.cell_changes)
        for f in findings
        if f.simulation
    ]
    if report.batch_simulation:
        cell_lists.append(
            ("report batch_simulation.cell_changes", report.batch_simulation.cell_changes)
        )
    for where, cell_list in cell_lists:
        for cell in cell_list:
            for end in (cell.src, cell.dst):
                if end not in module_ids:
                    fail(f"{where} names {end}, which is not a module node")
    for module in the_map.module_order:
        if module not in module_ids:
            fail(f"module_order names {module}, which is not a module node")
    for edge in the_map.edges:
        if edge.src not in module_ids or edge.dst not in module_ids:
            fail(f"edge {edge.id} is not between two module nodes")

    # Layouts name findings and nodes.
    for layout in layouts.layouts:
        if layout.finding_id not in finding_ids:
            fail(f"layout for {layout.finding_id}, which is not a finding")
        for position in layout.positions:
            if position.node_id not in node_ids:
                fail(f"layout for {layout.finding_id} places {position.node_id}, not a node")

    # Findings: summary, rank order, decisions, citations.
    if [f.priority.rank for f in findings] != list(range(1, len(findings) + 1)):
        fail("findings are not in rank order 1..n")
    decision_ids = {d.id for d in decisions.decisions}
    for f in findings:
        if not f.summary.strip():
            fail(f"{f.id} has an empty summary")
        if f.decision_id and f.decision_id not in decision_ids:
            fail(f"{f.id} names decision {f.decision_id}, which is not listed")
        evidence_ids = {e.id for e in f.evidence}
        for cite in f.judgement.citations if f.judgement else []:
            if cite.evidence_id not in evidence_ids:
                fail(f"{f.id} cites {cite.evidence_id}, which is not its evidence")

    # Stats: one per module node and per file node.
    stat_ids = [s.node_id for s in the_map.stats]
    wanted = sorted(n.id for n in the_map.nodes if n.level in ("module", "file"))
    if sorted(stat_ids) != wanted:
        fail("stats do not have exactly one entry per module node and per file node")

    # Every cited blob has a code file whose text holds the cited lines.
    evidence = [e for f in findings for e in f.evidence]
    evidence += [e for edge in the_map.edges for e in edge.refs]
    evidence += [e for change in before_after.changes for e in change.evidence]
    for e in evidence:
        if e.kind != "lines":
            continue
        code = files.get(f"code/{e.blob_sha}.json")
        if not isinstance(code, c.CodeFile):
            fail(f"evidence {e.id} cites blob {e.blob_sha}, which has no code file")
            continue
        if code.path != e.path:
            fail(f"evidence {e.id} names {e.path}, but code/{e.blob_sha}.json is {code.path}")
        if git_blob_sha(code.text) != code.blob_sha:
            fail(f"code/{e.blob_sha}.json text does not match its blob id")
        if e.end_line > len(code.text.splitlines()):  # type: ignore[operator]
            fail(f"evidence {e.id} cites {e.path}:{e.start_line}-{e.end_line}, past the end")
    return errors


def build() -> dict[str, c.Record]:
    """Every file under web/public/bundles/, by path relative to that folder."""
    bundles = {"fixture": build_fixture(), "fixture-wide": build_wide()}
    errors = [err for folder, files in bundles.items() for err in check_bundle(folder, files)]
    if errors:
        raise SystemExit("fixture bundles are inconsistent:\n" + "\n".join(errors))
    # The two fixtures come first; bundles installed with `make bundle` stay listed.
    out: dict[str, c.Record] = {
        "index.json": bundle_list(
            OUT,
            [
                c.BundleListEntry(
                    repo_id=REPO_ID, label="Synthetic fixture", path="fixture/index.json"
                ),
                c.BundleListEntry(
                    repo_id=WIDE_ID,
                    label="Synthetic fixture, wide",
                    path="fixture-wide/index.json",
                ),
            ],
        )
    }
    for folder, files in bundles.items():
        out |= {f"{folder}/{name}": record for name, record in files.items()}
    return dict(sorted(out.items()))


def render() -> dict[str, str]:
    return {name: canonical_json(c.to_plain(record)) for name, record in build().items()}


if __name__ == "__main__":
    records = build()
    # Only the fixture folders are cleaned: other folders hold installed bundles.
    stale = sorted(
        p
        for folder in (REPO_ID, WIDE_ID)
        for p in (OUT / folder).rglob("*.json")
        if p.relative_to(OUT).as_posix() not in records
    )
    for path in stale:
        path.unlink()
        print(f"removed {path.relative_to(OUT.parent.parent.parent)}")
    for name, record in records.items():
        write_json(OUT / name, c.to_plain(record))
    print(f"wrote {len(records)} files under {OUT.relative_to(OUT.parent.parent.parent)}")
