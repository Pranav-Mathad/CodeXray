"""Job B (judge one finding), job C (describe one module) and the fix simulations
(spec.md §8.1, §8.4 to §8.6).

Job B asks for `votes` answers per finding, each judged alone. Every answer goes through
the checks of spec.md §8.4. An answer failing a check whose action is `retry` is asked for
once more with the checks' messages added; one that fails again, or fails a `reject` or
`template` check, is not used. The verdict is the majority of the answers that passed;
the claim and fix come from the first passing answer with that verdict. With no passing
answer the finding keeps its template judgement, so the report is complete either way.

Job C writes two sentences per module from its public names, neighbours and most changed
files. An answer that fails its checks is dropped and the module keeps its computed
description.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from codexray.core.contracts import (
    Citation,
    Decision,
    Finding,
    Fix,
    Judgement,
    NodeDescription,
    Simulation,
)
from codexray.judge import prompts
from codexray.judge.checks import (
    CODE_SPAN,
    CODE_WORD,
    DEFAULT_BANNED,
    NUMBER,
    WORD,
    CheckFailure,
    _sentences,
    check_response,
)
from codexray.judge.client import Gateway
from codexray.judge.simulation import (
    Links,
    Move,
    not_simulated,
    simulate_move,
    simulate_remove_link,
)
from codexray.judge.types import Packet

LINK_REMOVING = {"route_through_api", "invert_dependency", "extract_interface"}


@dataclass(frozen=True)
class Answer:
    sample: int
    data: dict | None
    failures: tuple[CheckFailure, ...]
    cache_key: str

    @property
    def passed(self) -> bool:
        return self.data is not None and not self.failures


def judge_finding(
    gateway: Gateway,
    packet: Packet,
    text: str,
    finding: Finding,
    template: Judgement,
    settings: Mapping[str, Any],
) -> tuple[Judgement, list[Answer]]:
    """The judgement to store for one finding, and every answer it was built from.

    `settings` is `settings["judge"]`.
    """
    limits = settings["output_limits"]
    answers = []
    for sample in range(int(settings["stability"]["votes"])):
        answer = _ask(gateway, packet, text, finding.id, sample, limits, settings)
        retries = int(settings["stability"]["retries"])
        while retries and answer.failures and all(f.action == "retry" for f in answer.failures):
            retries -= 1
            again = prompts.retry_text(text, [f.message for f in answer.failures])
            answer = _ask(gateway, packet, again, finding.id, sample, limits, settings)
        answers.append(answer)

    passing = [a for a in answers if a.passed]
    if not passing:
        return template, answers
    votes = [a.data["verdict"] for a in passing]  # type: ignore[index]
    counts = Counter(votes)
    verdict = min(counts, key=lambda v: (-counts[v], votes.index(v)))
    chosen = next(a for a in passing if a.data["verdict"] == verdict)  # type: ignore[index]
    data = chosen.data or {}
    fix = data["fix"]
    judgement = Judgement(
        finding_id=finding.id,
        verdict=verdict,
        confidence=data["confidence"],
        claim=data["claim"],
        facts_used=list(data["facts_used"]),
        citations=[Citation(**c) for c in data["citations"]],
        fix=Fix(
            text=fix["text"],
            action=fix["action"],
            symbol=fix.get("symbol") or None,
            from_=fix.get("from") or None,
            to=fix.get("to") or None,
        ),
        status="ai",
        model=settings["jobs"]["B"]["model"],
        prompt_version=prompts.PROMPT_VERSION_B,
        cache_key=chosen.cache_key,
        votes=votes,
    )
    return judgement, answers


def _ask(
    gateway: Gateway,
    packet: Packet,
    text: str,
    subject: str,
    sample: int,
    limits: Mapping[str, Any],
    settings: Mapping[str, Any],
) -> Answer:
    completion = gateway.complete(
        job="B",
        subject=subject,
        system=prompts.SYSTEM_B,
        user=text,
        schema=prompts.SCHEMA_B,
        prompt_version=prompts.PROMPT_VERSION_B,
        sample=sample,
    )
    if completion.data is None:
        stop = completion.stop_reason
        failure = CheckFailure("stop_reason", f"The call ended with '{stop}'.", "template")
        return Answer(sample, None, (failure,), completion.cache_key)
    failures = check_response(packet, completion.data, completion.stop_reason, dict(limits))
    return Answer(sample, completion.data, tuple(failures), completion.cache_key)


# --- Job C ---------------------------------------------------------------------------


@dataclass(frozen=True)
class ModuleFacts:
    node_id: str
    names: list[str]  # public names, most used first
    uses: list[tuple[str, int]]  # (module, links)
    used_by: list[tuple[str, int]]
    changed: list[tuple[str, int]]  # (path, changes in the window)

    def text(self) -> str:
        lines = [f"Module: {self.node_id}", "", "Public names, most used first:"]
        lines += [f"- `{n}`" for n in self.names] or ["- none read"]
        lines += ["", "Uses:"] + ([f"- {m}: {n} links" for m, n in self.uses] or ["- nothing"])
        lines += ["", "Used by:"] + (
            [f"- {m}: {n} links" for m, n in self.used_by] or ["- nothing"]
        )
        lines += ["", "Most changed files:"]
        lines += [f"- {p}: {n} changes" for p, n in self.changed] or ["- none"]
        return "\n".join(lines) + "\n"


def describe_module(
    gateway: Gateway, module: ModuleFacts, settings: Mapping[str, Any]
) -> NodeDescription | None:
    """Job C for one module; None when the call fails or the answer fails its checks."""
    text = module.text()
    completion = gateway.complete(
        job="C",
        subject=module.node_id,
        system=prompts.SYSTEM_C,
        user=text,
        schema=prompts.SCHEMA_C,
        prompt_version=prompts.PROMPT_VERSION_C,
    )
    data = completion.data
    if data is None or not isinstance(data.get("text"), str):
        return None
    if _module_text_problems(data["text"], text, settings["job_c"]):
        return None
    return NodeDescription(node_id=module.node_id, text=data["text"].strip(), source="ai")


def _module_text_problems(answer: str, packet_text: str, limits: Mapping[str, Any]) -> list[str]:
    """The checks of spec.md §8.4 that apply to free text: length, style, names, numbers."""
    problems = []
    if _sentences(answer) > limits["max_sentences"]:
        problems.append("too many sentences")
    if len(answer.split()) > limits["max_words"]:
        problems.append("too many words")
    lowered = answer.lower()
    problems += [f"uses '{p}'" for p in DEFAULT_BANNED if p in lowered]
    names = [n.strip() for n in CODE_SPAN.findall(answer)]
    names += [w for w in WORD.findall(CODE_SPAN.sub(" ", answer)) if CODE_WORD.search(w)]
    problems += [f"unknown name {n}" for n in names if n and n not in packet_text]
    shown = {m.group(0) for m in NUMBER.finditer(packet_text)}
    problems += [
        f"unknown number {m.group(0)}"
        for m in NUMBER.finditer(CODE_SPAN.sub(" ", answer))
        if m.group(0) not in shown
    ]
    return problems


# --- Fix simulation ------------------------------------------------------------------


def exceptions_checker(decisions: Sequence[Decision]) -> Callable[[Links], set[str]]:
    """Decision exceptions visible in a module matrix.

    Only decisions that can be read off a module matrix count: `forbid` between two named
    modules (`M:<name>`), and `acyclic` (every two-way module pair is an exception).
    """
    forbids = [
        (d.id, d.args.get("from"), d.args.get("to"))
        for d in decisions
        if d.shape == "forbid"
        and isinstance(d.args.get("from"), str)
        and isinstance(d.args.get("to"), str)
        and re.fullmatch(r"M:[^*!].*", d.args["from"])
        and re.fullmatch(r"M:[^*!].*", d.args["to"])
    ]
    acyclic = [d.id for d in decisions if d.shape == "acyclic"]

    def exceptions_of(links: Links) -> set[str]:
        found = {f"{i}:{a}->{b}" for i, a, b in forbids if links.get((a, b), 0) > 0}
        for decision_id in acyclic:
            found |= {
                f"{decision_id}:{a}<->{b}"
                for (a, b) in links
                if a < b and links.get((b, a), 0) > 0 and links[(a, b)] > 0
            }
        return found

    return exceptions_of


def simulate(
    finding: Finding,
    fix: Fix,
    module_links: Links,
    file_links: Mapping[tuple[str, str], int],
    module_of: Callable[[str], str | None],
    exceptions_of: Callable[[Links], set[str]],
) -> tuple[Simulation, Move | None]:
    """The fix applied to a copy of the module matrix, and the move it stands for."""
    roles = {t.role: t.node_id for t in finding.targets}
    source, target = roles.get("source"), roles.get("target")
    if source is None or target is None:
        return not_simulated(), None
    if fix.action == "move_symbol" and fix.from_ and fix.to:
        declared = {
            f"F:{e.path}" for e in finding.evidence if e.role == "imported declaration" and e.path
        }
        links_in: Counter[str] = Counter()
        links_out: Counter[str] = Counter()
        for (a, b), count in file_links.items():
            if b in declared and a not in declared and module_of(a):
                links_in[module_of(a)] += count  # type: ignore[index]
            if a in declared and b not in declared and module_of(b):
                links_out[module_of(b)] += count  # type: ignore[index]
        move = Move(
            finding_id=finding.id,
            src=fix.from_,
            dst=fix.to,
            target=(source, target),
            links_in=dict(links_in),
            links_out=dict(links_out),
        )
        try:
            return simulate_move(module_links, move, exceptions_of), move
        except ValueError:
            return not_simulated(), None
    if fix.action in LINK_REMOVING:
        count = module_links.get((source, target), 0)
        if not count:
            return not_simulated(), None
        return simulate_remove_link(module_links, (source, target), count, exceptions_of), None
    return not_simulated(), None
