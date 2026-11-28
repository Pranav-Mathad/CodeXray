"""Thin wrappers around the `git` program (spec.md §5.1, §5.2, §5.5).

Every call runs `git` directly, with the developer's own configuration switched off, so the
output depends only on the repository and on the flags written here or in
`settings/repository.yaml`. Every read takes an explicit commit id; nothing here reads
"latest" except `head_commit`, which the caller uses once to record END_SHA.

Paths come back as text decoded from UTF-8, with undecodable bytes replaced, so every stage
that reads paths from git gets the same spelling.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import threading
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from codexray.core.errors import CodeXrayError

_SHA = re.compile(r"^[0-9a-f]{40}$")
_CHUNK = 1 << 20

# Settings that restate git's defaults, so that a clone's own configuration cannot change
# what a command prints. Hooks are off for every call.
PINNED_CONFIG: tuple[tuple[str, str], ...] = (
    ("core.hooksPath", os.devnull),
    ("color.ui", "false"),
    ("diff.algorithm", "myers"),
    ("i18n.logOutputEncoding", "UTF-8"),
    ("log.showRoot", "true"),
    ("log.showSignature", "false"),
)

# Environment variables kept from the caller: they say how to reach a remote, never what
# git prints. Every other GIT_* variable is dropped.
_KEPT_GIT_ENV = frozenset(
    {"GIT_ASKPASS", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_SSL_CAINFO", "GIT_SSL_CAPATH"}
)


class GitError(CodeXrayError):
    """A git command failed."""


@dataclass(frozen=True)
class TreeEntry:
    """One line of `git ls-tree -r -l`."""

    mode: str
    kind: str  # blob | commit (a submodule)
    object_id: str
    size: int | None  # None for submodules
    path: str


@dataclass(frozen=True)
class CatFileItem:
    """One object from `git cat-file --batch`. `content` is None when it is missing."""

    object_id: str
    kind: str  # blob | tree | commit | tag | missing
    content: bytes | None


def decode_path(raw: bytes) -> str:
    """The one way a path from git becomes text."""
    return raw.decode("utf-8", errors="replace")


def require_sha(commit: str) -> str:
    """`commit` if it is a full 40-character commit id, else an error. Never a ref name."""
    if not _SHA.match(commit):
        raise GitError(f"expected a full 40-character commit id, got {commit!r}")
    return commit


def environment(extra: Mapping[str, str] | None = None) -> dict[str, str]:
    """The environment every git call runs in: no global or system configuration."""
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("GIT_") or key in _KEPT_GIT_ENV
    }
    env.update(
        {
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_SYSTEM": os.devnull,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_TERMINAL_PROMPT": "0",
            "LC_ALL": "C",
            "TZ": "UTC",
        }
    )
    if extra:
        env.update({str(key): str(value) for key, value in extra.items()})
    return env


def config_args(pairs: Iterable[tuple[str, Any]]) -> list[str]:
    """`-c key=value` for each pair, in the order given."""
    out: list[str] = []
    for key, value in pairs:
        out += ["-c", f"{key}={value}"]
    return out


def settings_config(settings: Mapping[str, Any]) -> list[str]:
    """The `-c` flags from `settings["repository"]["git"]["config"]`, in file order."""
    return config_args((settings["repository"]["git"].get("config") or {}).items())


def _argv(repo_dir: Path | None, args: Sequence[str], config: Sequence[str]) -> list[str]:
    argv = ["git"]
    if repo_dir is not None:
        argv += ["-C", str(repo_dir)]
    return argv + config_args(PINNED_CONFIG) + list(config) + list(args)


def run(
    repo_dir: Path | None,
    args: Sequence[str],
    *,
    config: Sequence[str] = (),
    stdin: bytes | None = None,
    env: Mapping[str, str] | None = None,
    check: bool = True,
) -> subprocess.CompletedProcess[bytes]:
    """Run one git command to completion and return its raw output."""
    done = subprocess.run(
        _argv(repo_dir, args, config),
        input=stdin,
        capture_output=True,
        env=environment(env),
        check=False,
    )
    if check and done.returncode != 0:
        raise GitError(_failure(args, done.returncode, done.stderr))
    return done


def _failure(args: Sequence[str], code: int, stderr: bytes) -> str:
    message = stderr.decode("utf-8", errors="replace").strip()[-2000:]
    return f"git {' '.join(args[:2])} failed with exit code {code}: {message}"


def version() -> str:
    """The git version, e.g. "2.51.1", for the manifest's tool versions."""
    text = run(None, ["--version"]).stdout.decode("utf-8", errors="replace").strip()
    return text.removeprefix("git version ").strip()


# --- Acquisition -------------------------------------------------------------------------


def _normalise_url(url: str) -> str:
    """A local path becomes absolute, so the same folder always reads the same; a URL is
    kept as written."""
    if "://" not in url and Path(url).exists():
        return str(Path(url).resolve())
    return url


def _origin_url(repo_dir: Path) -> str | None:
    done = run(repo_dir, ["config", "--get", "remote.origin.url"], check=False)
    return done.stdout.decode("utf-8", errors="replace").strip() if done.returncode == 0 else None


def _check_full_clone(repo_dir: Path) -> None:
    shallow = run(repo_dir, ["rev-parse", "--is-shallow-repository"]).stdout.strip()
    partial = run(repo_dir, ["config", "--get", "remote.origin.partialclonefilter"], check=False)
    if shallow == b"true" or partial.returncode == 0:
        raise GitError(
            f"{repo_dir} is a shallow or partial clone; Stage 1 needs a full clone "
            "(spec.md §5.1). Remove the folder and run again."
        )


def clone(url: str, dest: Path, settings: Mapping[str, Any]) -> Path:
    """A full single-branch clone of the default branch of `url` at `dest`, tags kept.

    The clone is bare: nothing is checked out, so no hook, filter or large-file download
    runs. If `dest` already holds a clone of the same URL it is reused exactly as it is:
    nothing is fetched, so the commit it points at never moves. A local path is a valid URL.
    """
    url = _normalise_url(url)
    dest = Path(dest)
    if dest.exists() and not dest.is_dir():
        raise GitError(f"{dest} exists and is not a folder")
    if dest.exists() and any(dest.iterdir()):
        found = _origin_url(dest) if (dest / "HEAD").is_file() else None
        if found is None:
            raise GitError(f"{dest} exists and is not a clone; choose another folder")
        if found != url:
            raise GitError(f"{dest} is a clone of {found}, not of {url}")
        _check_full_clone(dest)
        return dest

    partial = dest.with_name(dest.name + ".partial")
    if partial.exists():
        shutil.rmtree(partial)
    partial.parent.mkdir(parents=True, exist_ok=True)
    clone_env = settings["repository"]["git"].get("clone_env") or {}
    run(
        None,
        ["clone", "--quiet", "--bare", "--single-branch", "--template=", "--", url, str(partial)],
        env=clone_env,
    )
    if dest.exists():
        dest.rmdir()
    partial.rename(dest)
    return dest


def head_commit(repo_dir: Path) -> str:
    """The commit the clone's HEAD points at. The caller records it once as END_SHA."""
    done = run(repo_dir, ["rev-parse", "--verify", "HEAD^{commit}"])
    return require_sha(done.stdout.decode("ascii").strip())


def has_commit(repo_dir: Path, commit: str) -> bool:
    """True if `commit` (a full id) is a commit present in the clone."""
    require_sha(commit)
    return run(repo_dir, ["cat-file", "-e", f"{commit}^{{commit}}"], check=False).returncode == 0


def has_path(repo_dir: Path, commit: str, path: str) -> bool:
    """True if `path` exists in the tree of `commit`."""
    require_sha(commit)
    return run(repo_dir, ["cat-file", "-e", f"{commit}:{path}"], check=False).returncode == 0


# --- Reads at an explicit commit ---------------------------------------------------------


class Stream:
    """The NUL-separated output of one git command, read as it arrives.

    Iterate once. After the iteration ends, `stderr` holds what git wrote there (warnings
    such as a rename limit being reached). A non-zero exit raises `GitError`.
    """

    def __init__(self, repo_dir: Path, args: Sequence[str], config: Sequence[str] = ()) -> None:
        self.argv = _argv(repo_dir, args, config)
        self.args = list(args)
        self.stderr = ""

    def __iter__(self) -> Iterator[bytes]:
        with tempfile.TemporaryFile() as err:
            proc = subprocess.Popen(
                self.argv, stdout=subprocess.PIPE, stderr=err, env=environment()
            )
            assert proc.stdout is not None
            try:
                rest = b""
                while chunk := proc.stdout.read(_CHUNK):
                    parts = (rest + chunk).split(b"\0")
                    rest = parts.pop()
                    yield from parts
                if rest:
                    yield rest
                code = proc.wait()
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()
                proc.stdout.close()
            err.seek(0)
            raw = err.read()
        self.stderr = raw.decode("utf-8", errors="replace")
        if code != 0:
            raise GitError(_failure(self.args, code, raw))


def log(repo_dir: Path, commit: str, args: Sequence[str], *, config: Sequence[str] = ()) -> Stream:
    """`git log <args> <commit>` as a stream of NUL-separated tokens. Pass `-z` in `args`."""
    return Stream(repo_dir, ["log", *args, require_sha(commit)], config)


def rev_list(repo_dir: Path, commit: str, *options: str) -> list[str]:
    """`git rev-list <options> <commit>`, one entry per output line."""
    done = run(repo_dir, ["rev-list", *options, require_sha(commit)])
    return done.stdout.decode("utf-8", errors="replace").split()


def rev_list_count(repo_dir: Path, commit: str, *options: str) -> int:
    """`git rev-list --count <options> <commit>`."""
    return int(rev_list(repo_dir, commit, "--count", *options)[0])


def ls_tree(repo_dir: Path, commit: str) -> list[TreeEntry]:
    """Every file in the tree of `commit` (`git ls-tree -r -l --full-tree`), sorted by path."""
    done = run(repo_dir, ["ls-tree", "-r", "-l", "-z", "--full-tree", require_sha(commit)])
    entries: list[TreeEntry] = []
    for record in done.stdout.split(b"\0"):
        if not record:
            continue
        meta, _, raw_path = record.partition(b"\t")
        mode, kind, object_id, size = meta.decode("ascii").split()
        entries.append(
            TreeEntry(
                mode, kind, object_id, None if size == "-" else int(size), decode_path(raw_path)
            )
        )
    entries.sort(key=lambda entry: entry.path)
    return entries


def cat_file(repo_dir: Path, object_ids: Iterable[str]) -> Iterator[CatFileItem]:
    """The content of each object id, in the order given (`git cat-file --batch`).

    Ids must be full object ids, so the answer never depends on which commit is "latest".
    """
    ids = [require_sha(object_id) for object_id in object_ids]
    if not ids:
        return
    proc = subprocess.Popen(
        _argv(repo_dir, ["cat-file", "--batch"], ()),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        env=environment(),
    )
    assert proc.stdin is not None and proc.stdout is not None

    def feed() -> None:
        try:
            for object_id in ids:
                proc.stdin.write(object_id.encode("ascii") + b"\n")
        except BrokenPipeError:
            pass
        finally:
            try:
                proc.stdin.close()
            except BrokenPipeError:
                pass

    writer = threading.Thread(target=feed, daemon=True)
    writer.start()
    finished = False
    try:
        for object_id in ids:
            header = proc.stdout.readline().decode("ascii", errors="replace").split()
            if len(header) == 2 and header[1] == "missing":
                yield CatFileItem(object_id, "missing", None)
                continue
            if len(header) != 3:
                raise GitError(f"unexpected cat-file output for {object_id}: {header!r}")
            content = proc.stdout.read(int(header[2]))
            proc.stdout.read(1)  # the newline after each object
            yield CatFileItem(header[0], header[1], content)
        finished = True
    finally:
        if not finished:
            proc.kill()
        writer.join()
        proc.stdout.close()
        code = proc.wait()
    if code != 0:
        raise GitError(f"git cat-file --batch failed with exit code {code}")


def check_attr(
    repo_dir: Path, commit: str, attributes: Sequence[str], paths: Iterable[str]
) -> dict[str, dict[str, str]]:
    """`git check-attr` for `paths`, reading `.gitattributes` from the tree of `commit`.

    Returns path -> attribute -> value (`set`, `unset`, `unspecified` or a value), only for
    attributes that are not `unspecified`.
    """
    paths = list(paths)
    if not attributes or not paths:
        return {}
    stdin = b"".join(path.encode("utf-8") + b"\0" for path in paths)
    done = run(
        repo_dir,
        ["check-attr", "-z", "--stdin", f"--source={require_sha(commit)}", *attributes],
        stdin=stdin,
    )
    fields = done.stdout.split(b"\0")
    found: dict[str, dict[str, str]] = {}
    for i in range(0, len(fields) - 2, 3):
        path, attribute, value = (decode_path(field) for field in fields[i : i + 3])
        if value != "unspecified":
            found.setdefault(path, {})[attribute] = value
    return found
