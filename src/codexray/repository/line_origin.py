"""Line-level origin from blame (spec.md §5.6).

For files at one commit, which commit last wrote each line, as merged line ranges. Joined
to the commit labels, this gives every line an origin: before or after the sponsor date,
bot or not, AI-marked or not.

Stated limit: this is the last change to touch a line, which is not always who first
wrote it.

Uses the `git` program (`git blame --porcelain <sha> -- <path>`); no working-tree
checkout. Run this module directly with `<repo_dir> <sha> [--limit N]` to measure the
runtime on a clone.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

from codexray.core.errors import CodeXrayError

# One header per line of the file: <sha> <line in the commit> <line now> [<lines in group>]
HEADER = re.compile(rb"^([0-9a-f]{40}|[0-9a-f]{64}) \d+ (\d+)(?: \d+)?$")
# Git calls a file binary when a NUL byte appears in its first 8000 bytes.
BINARY_PROBE_BYTES = 8000


@dataclass(frozen=True)
class OriginRange:
    path: str
    start_line: int  # 1-based, inclusive
    end_line: int
    commit_sha: str  # full commit id


def blame_file(
    repo_dir: Path, sha: str, path: str, ignore_revs_file: Path | None = None
) -> list[OriginRange]:
    """Merged ranges of one file at `sha`. A binary or empty file gives [].

    `ignore_revs_file` may be relative to the working directory: git runs inside the clone,
    so it is passed to git as an absolute path (used for this call only, never written).
    """
    command = ["git", "-C", str(repo_dir), "-c", "core.quotepath=off", "blame", "--porcelain"]
    if ignore_revs_file is not None:
        command += ["--ignore-revs-file", str(Path(ignore_revs_file).resolve())]
    command += [sha, "--", path]
    done = subprocess.run(command, capture_output=True, check=False)
    if done.returncode != 0:
        reason = done.stderr.decode("utf-8", "replace").strip().splitlines()
        raise CodeXrayError(f"git blame failed for {path} at {sha}: {reason[-1] if reason else ''}")

    lines: list[tuple[int, str]] = []
    probe = bytearray()
    current: tuple[int, str] | None = None
    for raw in done.stdout.split(b"\n"):
        if raw.startswith(b"\t"):
            if current is not None:
                lines.append(current)
                current = None
            if len(probe) < BINARY_PROBE_BYTES:
                probe += raw[1:] + b"\n"
            continue
        match = HEADER.match(raw)
        if match:
            current = (int(match.group(2)), match.group(1).decode("ascii"))

    if not lines or b"\0" in probe[:BINARY_PROBE_BYTES]:
        return []

    lines.sort()
    ranges: list[OriginRange] = []
    start, last, commit = lines[0][0], lines[0][0], lines[0][1]
    for number, sha_of_line in lines[1:]:
        if sha_of_line == commit and number == last + 1:
            last = number
            continue
        ranges.append(OriginRange(path, start, last, commit))
        start, last, commit = number, number, sha_of_line
    ranges.append(OriginRange(path, start, last, commit))
    return ranges


def blame_files(
    repo_dir: Path,
    sha: str,
    paths: list[str],
    ignore_revs_file: Path | None = None,
    workers: int = 8,
) -> list[OriginRange]:
    """Merged ranges of every file, sorted by (path, start_line)."""
    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        results = pool.map(lambda p: blame_file(repo_dir, sha, p, ignore_revs_file), paths)
        ranges = [r for result in results for r in result]
    return sorted(ranges, key=lambda r: (r.path, r.start_line))


def _tracked_files(repo_dir: Path, sha: str) -> list[str]:
    done = subprocess.run(
        [
            "git",
            "-C",
            str(repo_dir),
            "-c",
            "core.quotepath=off",
            "ls-tree",
            "-r",
            "-z",
            "--name-only",
            sha,
        ],
        capture_output=True,
        check=False,
    )
    if done.returncode != 0:
        raise CodeXrayError(f"git ls-tree failed at {sha}: {done.stderr.decode().strip()}")
    return sorted(p for p in done.stdout.decode("utf-8", "replace").split("\0") if p)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Blame tracked files and report the runtime.")
    parser.add_argument("repo_dir", type=Path)
    parser.add_argument("sha")
    parser.add_argument("--limit", type=int, default=None, help="blame only the first N files")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--ignore-revs-file", type=Path, default=None)
    args = parser.parse_args(argv)

    paths = _tracked_files(args.repo_dir, args.sha)
    if args.limit is not None:
        paths = paths[: args.limit]
    started = time.perf_counter()
    ranges = blame_files(args.repo_dir, args.sha, paths, args.ignore_revs_file, args.workers)
    seconds = time.perf_counter() - started
    lines = sum(r.end_line - r.start_line + 1 for r in ranges)
    print(
        f"files {len(paths)} | ranges {len(ranges)} | lines {lines} | "
        f"commits {len({r.commit_sha for r in ranges})} | seconds {seconds:.2f} "
        f"| workers {args.workers}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
