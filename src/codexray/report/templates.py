"""Template sentences for every finding type (spec.md §8.7).

A fixed sentence per type, built from the finding itself, so the report is complete with
zero AI calls. The wording, fact keys and target roles are those of the web bundle
contract (`web/public/bundles/`, `Finding.summary`).

Where each value comes from:

- numbers and names: the finding's facts and targets;
- the `file:line` of an offending link: its first "offending import" line evidence;
- where a broken decision comes from: its "rule source" line evidence, else the decision;
- the decision statement: the `decision` argument, for broken-rule findings;
- the length of a history window: the analyze `gates` settings.

A value the sentence needs that the finding does not carry raises ValueError naming it
and the finding id. Module names are shown without `M:`, files without `F:`, classes by
the name after `#`.

`summary` is the sentence without the fix and `fix_text` the fix sentence; together they
are `finding_summary`, the text of `Finding.summary`.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from codexray.core import settings as packaged
from codexray.core.contracts import (
    Citation,
    Decision,
    Evidence,
    Fact,
    FactValue,
    Finding,
    Fix,
    Judgement,
)

OFFENDING = "offending import"
RULE_SOURCE = "rule source"
SOURCE_WORDS = {
    "enforced": "the project's own checks",
    "written": "a written decision",
    "habit": "a measured habit",
    "universal": "a universal rule",
}


class _Reader:
    """Reads one finding, recording which fact keys the sentence used."""

    def __init__(self, finding: Finding, decision: Decision | None, gates: Mapping) -> None:
        self.finding = finding
        self.decision = decision
        self.gates = gates
        self.facts: dict[str, Fact] = {}
        for fact in finding.facts:
            self.facts.setdefault(fact.key, fact)
        self.used: list[str] = []

    def _missing(self, what: str) -> ValueError:
        return ValueError(f"finding {self.finding.id} is missing {what}")

    def raw(self, key: str) -> FactValue:
        if key not in self.facts:
            raise self._missing(f"fact '{key}'")
        if key not in self.used:
            self.used.append(key)
        return self.facts[key].value

    def fact(self, key: str) -> str:
        return _number(self.raw(key))

    def names(self, role: str) -> list[str]:
        """Target names with this role, in the finding's order."""
        names = [_name(t.node_id) for t in self.finding.targets if t.role == role]
        if not names:
            raise self._missing(f"a target with role '{role}'")
        return list(dict.fromkeys(names))

    def name(self, role: str) -> str:
        return self.names(role)[0]

    def node(self, role: str) -> str:
        return next(t.node_id for t in self.finding.targets if t.role == role)

    def lines(self, role: str | None = None) -> list[Evidence]:
        return [
            e
            for e in self.finding.evidence
            if e.kind == "lines" and (role is None or e.role == role)
        ]

    def at(self) -> str:
        """`path:line` of the first offending line, else of the first line evidence."""
        found = self.lines(OFFENDING) or self.lines()
        if not found:
            raise self._missing("line evidence")
        return f"{found[0].path}:{found[0].start_line}"

    def window(self, gate: str) -> str:
        return _number(self.gates[gate]["window_months"])

    def statement(self) -> str:
        if self.decision is None:
            raise self._missing("its decision (pass decision=)")
        if self.finding.decision_id and self.decision.id != self.finding.decision_id:
            raise ValueError(
                f"finding {self.finding.id} belongs to decision {self.finding.decision_id}, "
                f"not {self.decision.id}"
            )
        return " ".join(self.decision.statement.split())

    def rule_source(self) -> str:
        found = self.lines(RULE_SOURCE)
        if found:
            return _place(found[0].path, [found[0].start_line, found[0].end_line])
        if self.decision is None:
            raise self._missing("a rule source or its decision (pass decision=)")
        source = self.decision.source
        if source.path:
            return _place(source.path, source.lines)
        return SOURCE_WORDS[source.kind]


def _cheap_loop(r: _Reader) -> str:
    src, dst = r.name("source"), r.name("target")
    return (
        f"`{src}` has {r.fact('weak_links')} link(s) into `{dst}` ({r.at()}), while `{dst}` "
        f"uses `{src}` {r.fact('strong_links')} times. `{src}` is used by "
        f"{r.fact('direct_users')} files, so the loop couples them."
    )


def _broken_rule(r: _Reader) -> str:
    src, dst = r.name("source"), r.name("target")
    if r.node("source") == r.node("target"):  # links inside one module
        broken = (
            f"Inside `{src}`, {r.fact('violating_links')} link(s) ({r.at()}) go against a "
            f'decision: "{r.statement()}"'
        )
    else:
        broken = (
            f"`{src}` uses `{dst}` in {r.fact('violating_links')} place(s) ({r.at()}), which "
            f'the decision "{r.statement()}" does not allow.'
        )
    return f"{broken} The decision comes from {r.rule_source()}."


def _foundation_on_features(r: _Reader) -> str:
    # The gate counts the other modules of the module's own area; a finding written before
    # those facts existed carries the counts over all modules.
    if "user_modules_in_area" in r.facts and "other_modules_in_area" in r.facts:
        used_by = (
            f"{r.fact('user_modules_in_area')} of the {r.fact('other_modules_in_area')} other "
            "modules in its area"
        )
    else:
        used_by = f"{r.fact('user_modules')} of {r.fact('modules_total')} modules"
    return (
        f"`{r.name('source')}` is used by {used_by} and has instability {r.fact('instability')}, "
        f"yet it uses the feature module `{r.name('target')}` through "
        f"{r.fact('feature_links')} link(s) ({r.at()})."
    )


def _shaky_foundation(r: _Reader) -> str:
    return (
        f"`{r.name('file')}` is used directly by {r.fact('direct_users')} files and changed "
        f"{r.fact('changes_12m')} times in the last {r.window('shaky_foundation')} months."
    )


def _hidden_partners(r: _Reader) -> str:
    partners = r.names("partner")
    if len(partners) != 2:
        raise r._missing("exactly two targets with role 'partner'")
    share = r.raw("shared_share")
    if isinstance(share, bool) or not isinstance(share, int | float):
        raise ValueError(f"finding {r.finding.id} has a non-numeric 'shared_share'")
    return (
        f"`{partners[0]}` and `{partners[1]}` changed together in {r.fact('shared_commits')} "
        f"commits, {_number(round(share * 100))}% of their changes over "
        f"{r.window('hidden_partners')} months, with no link between them."
    )


def _overloaded_class(r: _Reader) -> str:
    return (
        f"`{r.name('class')}` has {r.fact('lines')} lines, depends on "
        f"{r.fact('dependencies')} project classes and is used by {r.fact('direct_users')} "
        f"files. Its longest functions are {r.raw('longest_functions')}."
    )


def _large_complex_changed(r: _Reader) -> str:
    return (
        f"`{r.name('file')}` changed {r.fact('changes_12m')} times in "
        f"{r.window('large_complex_changed')} months and has {r.fact('branches')} branches. "
        f"Its two functions with the most branches are {r.raw('top_functions')}."
    )


SENTENCES: dict[str, Callable[[_Reader], str]] = {
    "broken_rule": _broken_rule,
    "cheap_loop": _cheap_loop,
    "foundation_on_features": _foundation_on_features,
    "overloaded_class": _overloaded_class,
    "shaky_foundation": _shaky_foundation,
    "hidden_partners": _hidden_partners,
    "large_complex_changed": _large_complex_changed,
}


def summary(
    finding: Finding, decision: Decision | None = None, gates: Mapping | None = None
) -> str:
    """The template sentence(s) for the finding, without the fix.

    `decision` is the finding's decision, needed for broken-rule findings. `gates` is
    `settings["analyze"]["gates"]`; the packaged settings when not given.
    """
    return _summary(_reader(finding, decision, gates))


def fix_text(finding: Finding) -> str:
    """One sentence, or "" when the type has no mechanical fix."""
    return _fix(_reader(finding, None, {})).text


def finding_summary(
    finding: Finding, decision: Decision | None = None, gates: Mapping | None = None
) -> str:
    """The text of `Finding.summary`: the sentence, then the fix sentence when there is one."""
    return " ".join(p for p in (summary(finding, decision, gates), fix_text(finding)) if p)


def template_judgement(
    finding: Finding, decision: Decision | None = None, gates: Mapping | None = None
) -> Judgement:
    """The judgement shown when no AI judgement passed its checks (spec.md §8.4).

    The claim is the sentence without the fix, `facts_used` the keys it used, and the
    citations are the offending lines, else the first line evidence.
    """
    reader = _reader(finding, decision, gates)
    claim = _summary(reader)
    used = list(reader.used)
    cited = reader.lines(OFFENDING) or reader.lines()[:1]
    return Judgement(
        finding_id=finding.id,
        verdict="insufficient_evidence",
        confidence="low",
        claim=claim,
        facts_used=used,
        citations=[_citation(e) for e in cited],
        fix=_fix(reader),
        status="template",
    )


def _reader(finding: Finding, decision: Decision | None, gates: Mapping | None) -> _Reader:
    if gates is None:
        gates = packaged.load()["analyze"]["gates"]
    return _Reader(finding, decision, gates)


def _summary(reader: _Reader) -> str:
    sentence = SENTENCES.get(reader.finding.type)
    if sentence is None:
        raise ValueError(f"finding {reader.finding.id} has unknown type '{reader.finding.type}'")
    return sentence(reader)


def _shaky_foundation_fix(r: _Reader) -> str:
    file = r.name("file")
    return (
        f"Separate the part of `{file}` that changes often from the part that stays, so its "
        f"{r.fact('direct_users')} direct users depend only on the part that stays."
    )


def _hidden_partners_fix(r: _Reader) -> str:
    partners = r.names("partner")
    if len(partners) != 2:
        raise r._missing("exactly two targets with role 'partner'")
    a, b = partners
    return (
        f"Move what `{a}` and `{b}` share into one place that both use. If they must stay "
        "apart, a note in each that names the other makes the pairing visible."
    )


def _large_complex_changed_fix(r: _Reader) -> str:
    top = r.raw("top_functions")
    if not isinstance(top, str) or not top.strip():
        raise r._missing("a non-empty 'top_functions'")
    return (
        f"Split {top} into smaller functions. No other function in `{r.name('file')}` has "
        "more branches."
    )


# Fix sentences built from the finding's facts and targets alone; nothing is simulated.
FIX_SENTENCES: dict[str, tuple[str, Callable[[_Reader], str]]] = {
    "shaky_foundation": ("split_by_responsibility", _shaky_foundation_fix),
    "hidden_partners": ("extract_interface", _hidden_partners_fix),
    "large_complex_changed": ("split_by_responsibility", _large_complex_changed_fix),
}


def _fix(reader: _Reader) -> Fix:
    kind = reader.finding.type
    if kind in FIX_SENTENCES:
        action, sentence = FIX_SENTENCES[kind]
        try:
            text = sentence(reader)
        except ValueError:  # a value the sentence needs is missing: propose nothing
            return Fix(text="", action="none")
        return Fix(text=text, action=action)
    if kind != "cheap_loop":
        return Fix(text="", action="none")
    symbol = str(reader.raw("symbol"))
    return Fix(
        text=f"The candidate fix is to move `{symbol}` into `{reader.name('source')}`.",
        action="move_symbol",
        symbol=symbol,
        from_=reader.node("target"),
        to=reader.node("source"),
    )


def _citation(evidence: Evidence) -> Citation:
    return Citation(
        evidence_id=evidence.id,
        start_line=evidence.start_line or 1,
        end_line=evidence.end_line or evidence.start_line or 1,
    )


def _place(path: str, lines: list[int] | None) -> str:
    if not lines:
        return path
    first, last = lines[0], lines[-1]
    return f"{path}, line {first}" if first == last else f"{path}, lines {first}–{last}"


def _name(node_id: str) -> str:
    """How a node is named in a sentence."""
    if "#" in node_id:
        return node_id.rsplit("#", 1)[1]
    for prefix in ("M:", "F:"):
        if node_id.startswith(prefix):
            return node_id[len(prefix) :]
    return node_id


def _number(value: Any) -> str:
    """A value as text, so the number shown equals the stored value."""
    if isinstance(value, float):
        if value.is_integer():
            return str(int(value))
        short = f"{value:g}"
        return short if float(short) == value else repr(value)
    return str(value)
