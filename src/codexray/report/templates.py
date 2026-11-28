"""Template sentences for every finding type (spec.md §8.7).

A fixed sentence per type, built only from the finding's facts and targets, so the report
is complete with zero AI calls. The sentences state the numbers and what they mean, with
no judgement words and no advice beyond `fix_text`.

Every number and every name comes from the finding: numbers from its facts, names from
its targets and facts. A missing fact key or target role raises ValueError naming it and
the finding id. Module names are shown without their `M:` prefix, files without `F:`, and
classes by the name after `#`.
"""

from __future__ import annotations

from collections.abc import Callable

from codexray.core.contracts import Citation, Fact, FactValue, Finding, Fix, Judgement


class _Reader:
    """Reads facts and targets of one finding, recording which fact keys were used."""

    def __init__(self, finding: Finding) -> None:
        self.finding = finding
        self.facts: dict[str, Fact] = {}
        for fact in finding.facts:
            self.facts.setdefault(fact.key, fact)
        self.used: list[str] = []

    def fact(self, key: str) -> str:
        if key not in self.facts:
            raise ValueError(f"finding {self.finding.id} is missing fact '{key}'")
        if key not in self.used:
            self.used.append(key)
        return _number(self.facts[key].value)

    def raw(self, key: str) -> FactValue:
        self.fact(key)
        return self.facts[key].value

    def names(self, role: str) -> list[str]:
        ids = sorted({t.node_id for t in self.finding.targets if t.role == role})
        if not ids:
            raise ValueError(f"finding {self.finding.id} has no target with role '{role}'")
        return [_name(node_id) for node_id in ids]

    def node(self, role: str) -> str:
        return sorted({t.node_id for t in self.finding.targets if t.role == role} or {""})[0]

    def name(self, role: str) -> str:
        return self.names(role)[0]


def _broken_rule(r: _Reader) -> str:
    return (
        f"{r.fact('exceptions')} of the {r.fact('opportunities')} links this rule covers "
        f"break it. They run from `{r.name('source')}` into `{r.name('target')}`, "
        f"in {r.fact('offending_files')} files."
    )


def _cheap_loop(r: _Reader) -> str:
    src, dst = r.name("source"), r.name("target")
    return (
        f"`{src}` has {r.fact('weak_links')} link(s) into `{dst}` "
        f"({r.raw('weak_file')}:{r.fact('weak_line')}), while `{dst}` uses `{src}` "
        f"{r.fact('strong_links')} times. `{src}` is used by {r.fact('direct_users')} files, "
        f"so the loop couples them."
    )


def _foundation_on_features(r: _Reader) -> str:
    features = _join([f"`{name}`" for name in r.names("feature")])
    return (
        f"`{r.name('foundation')}` is used by {r.fact('modules_using')} of "
        f"{r.fact('modules_total')} modules and has instability {r.fact('instability')}. "
        f"It has {r.fact('feature_links')} link(s) into {r.fact('feature_modules')} feature "
        f"module(s), among them {features}."
    )


def _overloaded_class(r: _Reader) -> str:
    return (
        f"`{r.name('class')}` has {r.fact('lines')} lines, depends on "
        f"{r.fact('dependencies')} project classes and is used by {r.fact('direct_users')} "
        f"files. Its longest functions are {r.raw('longest_functions')}."
    )


def _shaky_foundation(r: _Reader) -> str:
    return (
        f"`{r.name('file')}` is used directly by {r.fact('direct_users')} files and changed "
        f"{r.fact('changes_12m')} times in the last year, so each change can reach "
        f"all of those files."
    )


def _hidden_partners(r: _Reader) -> str:
    a, b = r.name("a"), r.name("b")
    return (
        f"`{a}` and `{b}` changed together in {r.fact('shared_commits')} commits, a share of "
        f"{r.fact('share')} of their changes, with no link between them in the code. "
        f"`{a}` changed {r.fact('changes_a')} times and `{b}` {r.fact('changes_b')} times."
    )


def _large_complex_changed(r: _Reader) -> str:
    return (
        f"`{r.name('file')}` has {r.fact('lines')} lines and {r.fact('branch_count')} "
        f"branches, and changed {r.fact('changes_12m')} times in the last year."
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


def summary(finding: Finding) -> str:
    """The template sentence(s) for the finding, without the fix."""
    return _summary(_Reader(finding))


def fix_text(finding: Finding) -> str:
    """One sentence, or "" when the type has no mechanical fix."""
    return _fix(_Reader(finding)).text


def template_judgement(finding: Finding) -> Judgement:
    """The judgement shown when no AI judgement passed its checks (spec.md §8.4)."""
    reader = _Reader(finding)
    claim = _summary(reader)
    fix = _fix(reader)
    first = next((e for e in finding.evidence if e.kind == "lines"), None)
    citations = []
    if first is not None and first.start_line is not None and first.end_line is not None:
        citations.append(
            Citation(evidence_id=first.id, start_line=first.start_line, end_line=first.end_line)
        )
    return Judgement(
        finding_id=finding.id,
        verdict="insufficient_evidence",
        confidence="low",
        claim=claim,
        facts_used=list(reader.used),
        citations=citations,
        fix=fix,
        status="template",
    )


def _summary(reader: _Reader) -> str:
    sentence = SENTENCES.get(reader.finding.type)
    if sentence is None:
        raise ValueError(f"finding {reader.finding.id} has unknown type '{reader.finding.type}'")
    return sentence(reader)


def _fix(reader: _Reader) -> Fix:
    if reader.finding.type != "cheap_loop":
        return Fix(text="", action="none")
    symbol = str(reader.raw("symbol"))
    reader.names("source")
    reader.names("target")
    return Fix(
        text=f"Moving `{symbol}` removes the link.",
        action="move_symbol",
        symbol=symbol,
        from_=reader.node("target"),
        to=reader.node("source"),
    )


def _name(node_id: str) -> str:
    """How a node is named in a sentence."""
    if "#" in node_id:
        return node_id.rsplit("#", 1)[1]
    for prefix in ("M:", "F:"):
        if node_id.startswith(prefix):
            return node_id[len(prefix) :]
    return node_id


def _number(value: FactValue) -> str:
    """A fact value as text, so the number shown equals the stored value."""
    if isinstance(value, float):
        short = f"{value:g}"
        return short if float(short) == value else repr(value)
    return str(value)


def _join(parts: list[str]) -> str:
    return parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]
