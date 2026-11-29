"""Import: add a public repository by its link and run every stage on it.

Commands: `codexray import <link>` runs the stages one after the other and installs the
bundle into the web app. `codexray serve` serves the web app on this machine and lets its
landing page start the same command (see `server.py`).

Reads:   a link to a repository on the host named in `repository.prs.host`.
Writes:  what each stage writes (spec.md §4.3), then `web/public/bundles/<repo_id>` and
         `bundles/index.json`, as `make bundle` does.
AI:      the judge stage only (spec.md §8.1, jobs B and C), and only when the gateway key
         is set. Without it the report keeps its computed text, and the log says so.

No decisions are proposed for an imported repository: spec.md §8.1 has a person review
proposed rules before they can produce findings. Its report checks the computed decisions
(measured habits and the built-in ones) and the pressure points. Rules reviewed later go
in `rules/<repo_id>.yaml`, and the next import picks them up.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import yaml

from codexray.core import runs
from codexray.core.errors import CodeXrayError

# The steps in the order they run; the server reads them from the log to show progress.
STEPS = ("ingest", "parse", "model", "analyze", "judge", "report", "install")
STEP_PREFIX = "codexray import: step "
DONE_LINE = "codexray import: done "

LAYOUT_SCRIPT = Path("web") / "scripts" / "layout.mjs"

_PART = re.compile(r"^[A-Za-z0-9._-]+$")


@dataclass(frozen=True)
class Source:
    """A repository link, checked: the URL to clone, its default id and `owner/name`."""

    url: str
    repo_id: str
    name: str


def source_of(link: str, host: str) -> Source:
    """Check a link and return what to clone. Accepts the page link of the repository, with
    or without `https://`, `.git` or a trailing path such as `/tree/<branch>`."""
    text = link.strip()
    example = f"https://{host}/<owner>/<name>"
    if not text:
        raise CodeXrayError(f"give a repository link, like {example}")
    if "://" not in text:
        text = f"https://{text}"
    parsed = urlparse(text)
    if parsed.scheme not in ("https", "http") or (parsed.hostname or "").lower() != host:
        raise CodeXrayError(f"give a link to a public repository on {host}, like {example}")
    parts = [p for p in parsed.path.split("/") if p]
    if len(parts) < 2:
        raise CodeXrayError(f"the link names no repository; give it like {example}")
    owner, name = parts[0], parts[1].removesuffix(".git")
    if not (_PART.match(owner) and _PART.match(name)) or name in {".", ".."}:
        raise CodeXrayError(f"'{owner}/{name}' is not a repository name; give it like {example}")
    url = f"https://{host}/{owner}/{name}.git"
    return Source(url=url, repo_id=runs.derive_repo_id(url), name=f"{owner}/{name}")


def _same_url(a: str, b: str) -> bool:
    def norm(u: str) -> str:
        return u.strip().rstrip("/").removesuffix(".git").lower()

    return norm(a) == norm(b)


def check_id_free(source: Source, repo_id: str) -> None:
    """Refuse an id that already belongs to another repository, so an import never reuses
    someone else's clone or pin. The same repository may be imported again."""
    from codexray.repository import CLONES_DIR, PINS_FILE, git

    if PINS_FILE.is_file():
        data = yaml.safe_load(PINS_FILE.read_text(encoding="utf-8")) or {}
        for entry in data.get("repos") or []:
            if entry.get("id") == repo_id:
                if _same_url(str(entry.get("url", "")), source.url):
                    return
                raise CodeXrayError(
                    f"the id '{repo_id}' is pinned to another repository in {PINS_FILE}; "
                    "pass --id with another short id"
                )
    clone = CLONES_DIR / repo_id
    if clone.is_dir() and any(clone.iterdir()):
        origin = git.run(clone, ["remote", "get-url", "origin"], check=False)
        url = origin.stdout.decode("utf-8", errors="replace").strip()
        if origin.returncode != 0 or not _same_url(url, source.url):
            raise CodeXrayError(
                f"the folder {clone} holds another repository; pass --id with another short id"
            )


def run(
    link: str,
    settings: dict[str, Any],
    *,
    repo_id: str | None = None,
    runs_dir: Path = runs.DEFAULT_RUNS_DIR,
    bundles_dir: Path | None = None,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> str:
    """Run every stage on the repository behind `link` and install its bundle. Returns the
    repo id. Safe to re-run: each stage skips or replaces its own work."""
    from codexray import analyze, judge, model, parse, report, repository
    from codexray.report import bundle

    source = source_of(link, str(settings["repository"]["prs"]["host"]).lower())
    rid = repo_id or source.repo_id
    if not runs._REPO_ID.match(rid):
        raise CodeXrayError(f"'{rid}' is not a usable id; use lower-case letters, digits, . _ -")
    check_id_free(source, rid)
    bundles = bundles_dir or bundle.WEB_BUNDLES

    def step(name: str) -> None:
        log(f"{STEP_PREFIX}{STEPS.index(name) + 1} of {len(STEPS)}, {name}")

    log(f"codexray import: {source.name} as '{rid}'")
    step("ingest")
    repository.run(source.url, rid, runs_dir, settings)
    current = runs.current_run(runs_dir, rid)
    step("parse")
    parse.run(current, settings)
    step("model")
    model.run(current, settings)
    step("analyze")
    analyze.run(current, settings)

    step("judge")
    key_env = str(settings["judge"]["gateway"]["api_key_env"])
    if (os.environ.get(key_env) or "").strip():
        try:
            judge.run(current, settings)
        except CodeXrayError as error:
            log(f"the AI judge stopped ({error}); the report keeps the computed text")
    else:
        log(f"{key_env} is not set, so no AI judge ran; the report keeps the computed text")

    step("report")
    report.run(current, settings)
    step("install")
    target = bundle.install(rid, runs_dir, bundles)
    node = shutil.which("node")
    if node and LAYOUT_SCRIPT.is_file():
        done = subprocess.run([node, str(LAYOUT_SCRIPT), str(target)], check=False)
        if done.returncode != 0:
            log("the close-up layouts could not be computed; the report works without them")
    log(f"{DONE_LINE}{rid}")
    return rid
