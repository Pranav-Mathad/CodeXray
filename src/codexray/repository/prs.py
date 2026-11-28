"""Pull requests behind landed changes, cached with the run (spec.md §5.7, R9, R10).

For each pull-request number: title, description, the issues it closes, the review count,
the combined check result of its head commit, and an AI footer that squashing may have
dropped from the commit message.

One cache file per number, `cache_dir/<number>.json`, holding what was fetched. A cached
number is never fetched again, so a re-run needs no network. A number the host does not
know (404) is cached as missing for the same reason. The fields derived from the fetched
text (linked issues, check result, AI footer) are computed when read, so changing the
footer patterns needs no new fetch.

On a rate limit or refused request (403, 429) or a network failure, fetching stops and
the cached pull requests are returned: the report must still be complete without them.
The token is sent as a header only; it is never written, logged or put in an error.
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from codexray.core.runs import write_json

API = "https://api.github.com"
PAGE_SIZE = 100
TIMEOUT_SECONDS = 30
STOP_STATUSES = {403, 429}
# Check-run conclusions that decide the result. Every other conclusion (skipped, neutral,
# cancelled, stale, action_required, still running) gave no verdict and is left out:
# hosts cancel duplicate runs of one commit routinely.
PASSED = {"success"}
FAILED = {"failure", "timed_out"}

SQUASH_SUFFIX = re.compile(r"\(#(\d+)\)")
MERGE_SUBJECT = re.compile(r"^Merge pull request #(\d+) from ")
CLOSING = re.compile(r"\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b", re.IGNORECASE)

Fetch = Callable[[str, dict], tuple[int, Any]]


@dataclass(frozen=True)
class PullRequest:
    number: int
    title: str
    description: str
    linked_issues: list[int]  # sorted, from "fixes|closes|resolves #N" in the description
    review_count: int
    checks: str | None  # success | failure | mixed | none; None when the host gave no answer
    ai_footer: str | None  # first description line matching a footer pattern


class _Stop(Exception):
    """The host refused or the network failed: stop fetching, keep what is cached."""


def pr_number_from_subject(subject: str) -> int | None:
    """The pull-request number in a landed commit's subject, or None.

    "Merge pull request #77 from ..." gives 77; "Fix x (#1234)" gives 1234 (the last such
    suffix, which is the one the host appends).
    """
    merge = MERGE_SUBJECT.match(subject)
    if merge:
        return int(merge.group(1))
    found = SQUASH_SUFFIX.findall(subject)
    return int(found[-1]) if found else None


def fetch_prs(
    repo: str,
    numbers: Sequence[int],
    cache_dir: Path,
    *,
    token: str | None,
    footer_patterns: Sequence[str] = (),
    fetch: Fetch | None = None,
) -> list[PullRequest]:
    """The pull requests for `numbers` that the host knows, sorted by number."""
    get = fetch or _urllib_fetch
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "codexray",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"

    patterns = [re.compile(p, re.IGNORECASE) for p in footer_patterns]
    found: list[PullRequest] = []
    stopped = False
    for number in sorted(set(numbers)):
        path = cache_dir / f"{number}.json"
        if not path.exists():
            if stopped:
                continue
            try:
                record = _fetch_one(get, headers, repo, number)
            except _Stop:
                stopped = True
                continue
            if record is None:
                continue
            write_json(path, record)
        record = json.loads(path.read_text(encoding="utf-8"))
        if not record.get("missing"):
            found.append(_from_record(record, patterns))
    return found


def _fetch_one(get: Fetch, headers: dict, repo: str, number: int) -> dict | None:
    """What to cache for one number; None when nothing should be cached (try again later)."""
    status, pull = _call(get, f"{API}/repos/{repo}/pulls/{number}", headers)
    if status == 404:
        return {"number": number, "missing": True}
    if status != 200 or not isinstance(pull, dict):
        return None

    reviews = _count_pages(get, headers, f"{API}/repos/{repo}/pulls/{number}/reviews", None)
    head = (pull.get("head") or {}).get("sha")
    conclusions = None
    if head:
        url = f"{API}/repos/{repo}/commits/{head}/check-runs"
        runs = _list_pages(get, headers, url, "check_runs")
        if runs is not None:
            conclusions = sorted(str(run.get("conclusion")) for run in runs)
    return {
        "number": number,
        "title": pull.get("title") or "",
        "description": pull.get("body") or "",
        "head_sha": head,
        "review_count": reviews if reviews is not None else 0,
        "check_conclusions": conclusions,
    }


def _from_record(record: dict, patterns: Sequence[re.Pattern[str]]) -> PullRequest:
    description = record["description"]
    footer = next(
        (
            line.strip()
            for line in description.splitlines()
            if any(p.search(line) for p in patterns)
        ),
        None,
    )
    return PullRequest(
        number=record["number"],
        title=record["title"],
        description=description,
        linked_issues=sorted({int(n) for n in CLOSING.findall(description)}),
        review_count=record["review_count"],
        checks=_checks(record["check_conclusions"]),
        ai_footer=footer,
    )


def _checks(conclusions: list[str] | None) -> str | None:
    """success | failure | mixed over the runs that gave a verdict; none if no run did."""
    if conclusions is None:
        return None
    passed = sum(c in PASSED for c in conclusions)
    failed = sum(c in FAILED for c in conclusions)
    if passed and failed:
        return "mixed"
    if failed:
        return "failure"
    return "success" if passed else "none"


def _count_pages(get: Fetch, headers: dict, url: str, key: str | None) -> int | None:
    items = _list_pages(get, headers, url, key)
    return None if items is None else len(items)


def _list_pages(get: Fetch, headers: dict, url: str, key: str | None) -> list | None:
    """Every item of a paged list; None when the host does not answer it."""
    items: list = []
    page = 1
    while True:
        status, body = _call(get, f"{url}?per_page={PAGE_SIZE}&page={page}", headers)
        if status != 200:
            return None
        batch = body.get(key, []) if key else body
        if not isinstance(batch, list):
            return None
        items += batch
        if len(batch) < PAGE_SIZE:
            return items
        page += 1


def _call(get: Fetch, url: str, headers: dict) -> tuple[int, Any]:
    try:
        status, body = get(url, headers)
    except (OSError, ValueError) as error:
        raise _Stop from error
    if status in STOP_STATUSES:
        raise _Stop
    return status, body


def _urllib_fetch(url: str, headers: dict) -> tuple[int, Any]:
    request = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            return response.status, json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        try:
            body = json.loads(error.read().decode("utf-8") or "{}")
        except ValueError:
            body = {}
        return error.code, body
