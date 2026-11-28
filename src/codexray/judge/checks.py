"""Checks on every AI response before any of it may be shown (spec.md §8.4).

Ordinary code decides whether a job B answer is usable: the right shape, real citations,
and every number and name backed by the packet it was given. The checks read only the
response and compare it with the packet's values; text inside the packet's code slices
is never followed as an instruction.

Checks run in the order of the spec's table. All failures are returned, except that a
`stop_reason` or `shape` failure is returned on its own, because the later checks need a
complete answer. An empty list means the response may be shown.

Readings that are choices:

- Numbers are digit sequences outside backticks and not part of a word. A whole number
  must equal a fact value or a cited start or end line. A decimal shown with d places
  must equal a fact value rounded to d places. "45%" may restate a fact of 0.45. Numbers
  inside string fact values count as fact values.
- A code name is text inside backticks, or a word containing an underscore or a lower-
  case letter or digit followed by a capital. It must appear, as written, in a cited
  slice's text, a packet path, a fact key or a string fact value.
- Sentences are counted outside backticks, at a `.`, `!` or `?` followed by a space or
  the end of the text.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from pydantic import ValidationError

from codexray.core.contracts import Judgement
from codexray.judge.types import Packet

DEFAULT_BANNED: tuple[str, ...] = (
    "badly designed",
    "poorly designed",
    "terrible",
    "obviously",
    "clearly wrong",
)

# Verdicts each finding type may receive (spec.md §8.3).
CLASS_VERDICTS = frozenset({"mixed_concerns", "single_concern", "insufficient_evidence"})
LINK_VERDICTS = frozenset(
    {"misplaced_type", "missing_api", "legitimate_wiring", "insufficient_evidence"}
)
CLASS_TYPE = "overloaded_class"
NORMAL_STOP = "end_turn"
# Set by the pipeline, never by the model.
PIPELINE_FIELDS = ("status", "model", "prompt_version", "cache_key", "votes")

CODE_SPAN = re.compile(r"`([^`]*)`")
NUMBER = re.compile(r"(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(%?)(?![\w%])")
WORD = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
CODE_WORD = re.compile(r"_|[a-z0-9][A-Z]")
SENTENCE_END = re.compile(r"[.!?]+(?=\s|$)")


@dataclass(frozen=True)
class CheckFailure:
    check: str  # stop_reason | shape | verdict | citations | numbers | names | facts_used | style
    message: str  # one sentence, sent back to the model on retry
    action: str  # template | retry | reject


def check_response(
    packet: Packet,
    response: dict,
    stop_reason: str,
    limits: dict,
    banned_phrases: tuple[str, ...] = DEFAULT_BANNED,
) -> list[CheckFailure]:
    """Every failed check, in the order of spec.md §8.4; [] when the response may be shown."""
    if stop_reason != NORMAL_STOP:
        message = f"The response ended with '{stop_reason}' instead of a normal end."
        return [CheckFailure("stop_reason", message, "template")]

    shape = _shape(packet, response)
    if shape is not None:
        return [shape]

    failures = [
        _verdict(packet, response),
        _citations(packet, response),
        _numbers(packet, response),
        _names(packet, response),
        _facts_used(packet, response),
        _style(response, limits, banned_phrases),
    ]
    return [f for f in failures if f is not None]


def _shape(packet: Packet, response: Any) -> CheckFailure | None:
    def fail(why: str) -> CheckFailure:
        return CheckFailure("shape", f"The response does not match the schema: {why}.", "retry")

    if not isinstance(response, dict):
        return fail("it is not a JSON object")
    extra = sorted(k for k in PIPELINE_FIELDS if k in response)
    if extra:
        return fail(f"it sets {', '.join(extra)}, which the pipeline fills in")
    try:
        Judgement.model_validate({**response, "status": "ai"}, strict=True)
    except ValidationError as error:
        first = error.errors()[0]
        where = ".".join(str(part) for part in first["loc"]) or "the top level"
        return fail(f"{where}: {first['msg']}")
    if response["finding_id"] != packet.finding_id:
        return fail(f"finding_id is '{response['finding_id']}', expected '{packet.finding_id}'")
    return None


def _verdict(packet: Packet, response: dict) -> CheckFailure | None:
    allowed = CLASS_VERDICTS if packet.finding_type == CLASS_TYPE else LINK_VERDICTS
    if response["verdict"] in allowed:
        return None
    message = (
        f"The verdict '{response['verdict']}' is not allowed for a {packet.finding_type} "
        f"finding; use one of {', '.join(sorted(allowed))}."
    )
    return CheckFailure("verdict", message, "retry")


def _citations(packet: Packet, response: dict) -> CheckFailure | None:
    slices = {s.evidence_id: s for s in packet.slices}
    problems = []
    for citation in response["citations"]:
        cited = slices.get(citation["evidence_id"])
        start, end = citation["start_line"], citation["end_line"]
        if cited is None:
            problems.append(f"{citation['evidence_id']} is not a slice in the packet")
        elif not cited.start_line <= start <= end <= cited.end_line:
            problems.append(
                f"{citation['evidence_id']} lines {start}-{end} fall outside "
                f"{cited.start_line}-{cited.end_line}"
            )
    if not problems:
        return None
    return CheckFailure("citations", f"Citation {'; '.join(problems)}.", "retry")


def _numbers(packet: Packet, response: dict) -> CheckFailure | None:
    values: list[float] = []
    for value in packet.facts.values():
        if isinstance(value, bool):
            continue
        if isinstance(value, int | float):
            values.append(float(value))
        elif isinstance(value, str):
            values += [_as_float(m) for m in NUMBER.finditer(value)]
    lines = {float(c[k]) for c in response["citations"] for k in ("start_line", "end_line")}

    unbacked = []
    for text in (response["claim"], response["fix"]["text"]):
        for match in NUMBER.finditer(CODE_SPAN.sub(" ", text)):
            if not _backed(match, values, lines):
                unbacked.append(match.group(0))
    if not unbacked:
        return None
    shown = ", ".join(dict.fromkeys(unbacked))
    message = f"The number(s) {shown} in the text are not fact values or cited line numbers."
    return CheckFailure("numbers", message, "reject")


def _names(packet: Packet, response: dict) -> CheckFailure | None:
    cited = {c["evidence_id"] for c in response["citations"]}
    corpus = [s.text for s in packet.slices if s.evidence_id in cited]
    corpus += packet.paths + list(packet.facts)
    corpus += [v for v in packet.facts.values() if isinstance(v, str)]

    unknown = []
    for text in (response["claim"], response["fix"]["text"]):
        names = [n.strip() for n in CODE_SPAN.findall(text)]
        names += [w for w in WORD.findall(CODE_SPAN.sub(" ", text)) if CODE_WORD.search(w)]
        unknown += [n for n in names if n and not any(n in place for place in corpus)]
    if not unknown:
        return None
    shown = ", ".join(f"`{n}`" for n in dict.fromkeys(unknown))
    message = f"The name(s) {shown} do not appear in a cited slice, a path or the facts."
    return CheckFailure("names", message, "retry")


def _facts_used(packet: Packet, response: dict) -> CheckFailure | None:
    used = response["facts_used"]
    if not used:
        return CheckFailure("facts_used", "facts_used is empty; list the fact keys used.", "retry")
    unknown = [k for k in dict.fromkeys(used) if k not in packet.facts]
    if not unknown:
        return None
    message = f"facts_used names {', '.join(unknown)}, which are not fact keys in the packet."
    return CheckFailure("facts_used", message, "retry")


def _style(response: dict, limits: dict, banned: tuple[str, ...]) -> CheckFailure | None:
    claim, fix = response["claim"], response["fix"]["text"]
    problems = []
    if _sentences(claim) > limits["claim_max_sentences"]:
        problems.append(f"the claim has more than {limits['claim_max_sentences']} sentences")
    if len(claim.split()) > limits["claim_max_words"]:
        problems.append(f"the claim has more than {limits['claim_max_words']} words")
    if _sentences(fix) > limits["fix_max_sentences"]:
        problems.append(f"the fix has more than {limits['fix_max_sentences']} sentences")
    lowered = f"{claim}\n{fix}".lower()
    found = [phrase for phrase in banned if phrase.lower() in lowered]
    if found:
        problems.append(f"it uses {', '.join(repr(p) for p in found)}")
    if not problems:
        return None
    return CheckFailure("style", f"Style: {'; '.join(problems)}.", "retry")


def _sentences(text: str) -> int:
    plain = CODE_SPAN.sub("x", text).strip()
    if not plain:
        return 0
    ends = SENTENCE_END.findall(plain)
    return len(ends) + (0 if SENTENCE_END.search(plain[-1:] + " ") else 1)


def _as_float(match: re.Match[str]) -> float:
    whole, decimals = match.group(1).replace(",", ""), match.group(2)
    return float(f"{whole}.{decimals}") if decimals else float(whole)


def _backed(match: re.Match[str], values: list[float], lines: set[float]) -> bool:
    shown = _as_float(match)
    places = len(match.group(2) or "")
    if match.group(3) == "%":
        return any(round(v * 100, places) == shown or round(v, places) == shown for v in values)
    if places:
        return any(round(v, places) == shown for v in values)
    return shown in lines or shown in values
