"""Labels for one commit or one path (spec.md §5.3, §5.4).

Pure functions: plain values in, plain values out, no database and no Git. Stage 1 calls
them once per commit and once per file. Every pattern, glob and threshold comes from the
caller or from `settings/labels.yaml`; nothing is hard-coded here.

AI labels come only from explicit markers (an agent identity, a co-author line, a session
trailer). Nothing is inferred from style or wording, and there is no "human" label: a
commit without a marker is `no_ai_signal`.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any

from codexray.core import settings

DEFAULT_CLASS = "production"


@dataclass(frozen=True)
class PathClass:
    # production | test | generated | vendored | lockfile | translation | docs | template | asset
    path_class: str
    reason: str  # which rule matched, e.g. "rule 4: **/vendor/**"


@dataclass(frozen=True)
class AiLabel:
    label: str  # ai_attributed | bot_automation | no_ai_signal
    strength: str | None  # strong | weak, only for ai_attributed
    evidence: str | None  # the exact text that earned the label
    tool: str | None


NO_AI_SIGNAL = AiLabel("no_ai_signal", None, None, None)
BOT_AUTOMATION = AiLabel("bot_automation", None, None, None)


def load_rules(override_dir: Path | None = None) -> dict[str, Any]:
    """The parsed `settings/labels.yaml`, or its replacement in `override_dir`."""
    return settings.load(override_dir)["labels"]


def author_key(name: str, email: str, noreply_patterns: Sequence[str]) -> str:
    """One key per person: lower-cased email, numbered noreply addresses collapsed.

    `.mailmap` is applied by Git before this is called. Without an email, the lower-cased
    name is the key. The first of `noreply_patterns` that matches from the start of the
    email gives the key as its first group (`identity.noreply_patterns`).
    """
    key = email.strip().lower()
    if not key:
        return name.strip().lower()
    for pattern in noreply_patterns:
        match = _regex(pattern).match(key)
        if match:
            return match.group(1)
    return key


def is_bot(name: str, email: str, patterns: Sequence[str]) -> bool:
    """True if any pattern is found in the name or the email, ignoring case."""
    return any(
        re.search(pattern, name, re.IGNORECASE) or re.search(pattern, email, re.IGNORECASE)
        for pattern in patterns
    )


def is_noise(files_changed: int, lines_changed: int, limits: Mapping[str, int]) -> bool:
    """True for a change too large to read as one decision (`cleaning.noise`)."""
    return files_changed > limits["max_files"] or lines_changed > limits["max_changed_lines"]


def restructuring_label(subject: str, noise: bool, patterns: Sequence[str]) -> str | None:
    """For a noise commit, the text in its subject that the first matching pattern found,
    lower-cased (the pattern `\\bmove` in "Move the client" gives "move"); else None.

    The label is shown to readers, so it is the matched word and never the pattern itself.
    """
    if not noise:
        return None
    for pattern in patterns:
        match = _regex(pattern).search(subject)
        if match and match.group(0):
            return match.group(0).lower()
    return None


def classify_path(path: str, rules: Sequence[Mapping], generated: bool = False) -> PathClass:
    """The path class of one repository-relative path.

    The repository's own generated marker wins; then the first rule whose glob matches the
    whole path; otherwise the default class. Rules are numbered from 1 in the reason.
    """
    if generated:
        return PathClass("generated", "repository marker")
    for number, rule in enumerate(rules, start=1):
        if _glob(rule["glob"], bool(rule.get("ignore_case", False))).fullmatch(path):
            return PathClass(rule["class"], f"rule {number}: {rule['glob']}")
    return PathClass(DEFAULT_CLASS, "default")


def ai_label(
    *,
    author_name: str,
    author_email: str,
    committer_name: str,
    committer_email: str,
    message: str,
    bot: bool,
    markers: Mapping,
) -> AiLabel:
    """The AI label of one commit, from explicit markers only.

    Order: a strong marker (identity, co-author line, trailer), then a weak co-author line,
    then the bot flag. `markers` is the `labels` settings, holding `strong_markers` and
    `weak_markers`.
    """
    strong = markers.get("strong_markers") or {}
    weak = markers.get("weak_markers") or {}

    people = (f"{author_name} <{author_email}>", f"{committer_name} <{committer_email}>")
    for entry in strong.get("identities") or []:
        for name, email, person in zip(
            (author_name, committer_name), (author_email, committer_email), people, strict=True
        ):
            pattern = _regex(entry["pattern"])
            if pattern.search(name) or pattern.search(email):
                return AiLabel("ai_attributed", "strong", person, entry["tool"])

    for kind in ("coauthors", "trailers"):
        found = _in_message(message, strong.get(kind) or [])
        if found:
            return AiLabel("ai_attributed", "strong", found[0], found[1])

    found = _in_message(message, weak.get("coauthors") or [])
    if found:
        return AiLabel("ai_attributed", "weak", found[0], found[1])

    return BOT_AUTOMATION if bot else NO_AI_SIGNAL


def _in_message(message: str, entries: Sequence[Mapping]) -> tuple[str, str] | None:
    """The first line matching the first entry that matches anywhere, with its tool."""
    lines = [line.strip() for line in message.splitlines()]
    for entry in entries:
        pattern = _regex(entry["pattern"])
        for line in lines:
            if pattern.search(line):
                return line, entry["tool"]
    return None


@cache
def _regex(pattern: str) -> re.Pattern[str]:
    return re.compile(pattern, re.IGNORECASE)


@cache
def _glob(glob: str, ignore_case: bool) -> re.Pattern[str]:
    """A glob as a regular expression over the whole path.

    `**/` is zero or more folders, `**` anything, `*` anything inside one folder, `?` one
    character inside one folder, `[...]` a character class (`[!...]` negated).
    """
    out: list[str] = []
    i = 0
    while i < len(glob):
        char = glob[i]
        if glob.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif glob.startswith("**", i):
            out.append(".*")
            i += 2
        elif char == "*":
            out.append("[^/]*")
            i += 1
        elif char == "?":
            out.append("[^/]")
            i += 1
        elif char == "[" and "]" in glob[i + 2 :]:
            end = glob.index("]", i + 2)
            body = glob[i + 1 : end]
            if body.startswith("!"):
                body = "^" + body[1:]
            out.append("[" + body.replace("\\", "\\\\") + "]")
            i = end + 1
        else:
            out.append(re.escape(char))
            i += 1
    return re.compile("".join(out), re.IGNORECASE if ignore_case else 0)
