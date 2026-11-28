"""Run layout, the parameter hash and deterministic file writing (spec.md §4.3).

    runs/<repo_id>/<END_SHA>/<params_hash>/

A run with the same pinned commit and the same hash is a no-op, so everything written
here is sorted and free of clock time.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from codexray.core.errors import CodeXrayError

DEFAULT_RUNS_DIR = Path("runs")
CURRENT_POINTER = "CURRENT"

_REPO_ID = re.compile(r"^[a-z0-9][a-z0-9._-]*$")
_SHA = re.compile(r"^[0-9a-f]{40}$")
_HASH = re.compile(r"^[0-9a-f]{64}$")


@dataclass(frozen=True)
class RunPaths:
    """Where one run keeps its files. Stages take this, never a hand-built path."""

    runs_dir: Path
    repo_id: str
    end_sha: str
    params_hash: str

    @property
    def root(self) -> Path:
        return self.runs_dir / self.repo_id / self.end_sha / self.params_hash

    @property
    def manifest(self) -> Path:
        return self.root / "manifest.json"

    @property
    def db(self) -> Path:
        return self.root / "codexray.duckdb"

    @property
    def decisions(self) -> Path:
        return self.root / "decisions.yaml"

    @property
    def judgements(self) -> Path:
        return self.root / "judgements"

    @property
    def usage(self) -> Path:
        return self.root / "usage.json"

    @property
    def findings(self) -> Path:
        return self.root / "findings.json"

    @property
    def simulation_batch(self) -> Path:
        return self.root / "simulation_batch.json"

    @property
    def robustness(self) -> Path:
        return self.root / "robustness.json"

    @property
    def web(self) -> Path:
        return self.root / "web"


def run_paths(runs_dir: Path, repo_id: str, end_sha: str, params_hash: str) -> RunPaths:
    """Validated `RunPaths`. Nothing is created on disk."""
    if not _REPO_ID.match(repo_id):
        raise CodeXrayError(f"repo id {repo_id!r} must match {_REPO_ID.pattern}")
    if not _SHA.match(end_sha):
        raise CodeXrayError(f"END_SHA {end_sha!r} is not a full 40-character commit id")
    if not _HASH.match(params_hash):
        raise CodeXrayError("params_hash must be a 64-character SHA-256 hex digest")
    return RunPaths(Path(runs_dir), repo_id, end_sha, params_hash)


def derive_repo_id(repo_url: str) -> str:
    """The default repo id: the last path segment of the URL, lower-cased, without `.git`."""
    path = urlparse(repo_url).path if "://" in repo_url else repo_url.split(":")[-1]
    name = path.rstrip("/").rsplit("/", 1)[-1].removesuffix(".git").lower()
    if not _REPO_ID.match(name):
        raise CodeXrayError(f"cannot derive a repo id from {repo_url!r}; pass --id")
    return name


def canonical_json(data: Any) -> str:
    """JSON with sorted keys and fixed separators, ending in one newline.

    Every JSON file the pipeline writes goes through this, so two runs on the same input
    produce the same bytes.
    """
    return json.dumps(data, sort_keys=True, indent=2, ensure_ascii=False, allow_nan=False) + "\n"


def write_text_atomic(path: Path, text: str) -> None:
    """Write through a temporary file so a reader never sees half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def write_json(path: Path, data: Any) -> None:
    write_text_atomic(path, canonical_json(data))


def compute_params_hash(
    *,
    git_flags: list[str],
    tool_versions: dict[str, str],
    settings_text: str,
) -> str:
    """SHA-256 over the git flags, tool and grammar versions, and the settings text.

    The rules file is left out on purpose: rules are reviewed after ingest, and reviewing
    one must not move the run to a new folder. Rules have their own `compute_rules_hash`.
    `git_flags` keeps its order, because flag order is part of the command.
    """
    payload = {
        "git_flags": list(git_flags),
        "tool_versions": dict(tool_versions),
        "settings": settings_text,
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def compute_rules_hash(rules_text: str) -> str:
    """SHA-256 of the reviewed rules file, for the manifest's `rules_hash` and for the
    cache key of anything that depends on rules."""
    return hashlib.sha256(rules_text.encode("utf-8")).hexdigest()


def set_current(run: RunPaths) -> None:
    """Record `run` as the one later commands use for this repo."""
    pointer = run.runs_dir / run.repo_id / CURRENT_POINTER
    write_text_atomic(pointer, f"{run.end_sha}/{run.params_hash}\n")


def current_run(runs_dir: Path, repo_id: str) -> RunPaths:
    """The run `codexray ingest` last created for this repo."""
    pointer = Path(runs_dir) / repo_id / CURRENT_POINTER
    if not pointer.is_file():
        raise CodeXrayError(
            f"no run found for repo '{repo_id}' under {runs_dir}/; run `codexray ingest` first"
        )
    end_sha, _, params_hash = pointer.read_text(encoding="utf-8").strip().partition("/")
    return run_paths(Path(runs_dir), repo_id, end_sha, params_hash)
