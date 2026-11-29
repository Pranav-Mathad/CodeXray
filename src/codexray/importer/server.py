"""`codexray serve`: the web app on this machine, with an import endpoint.

Serves the built app (`web/dist`), the bundles folder as it is on disk (so an imported
repository appears without a rebuild), and three requests:

  GET  /api/import         whether imports work here, whether the AI judge is on, and the
                           current or last import
  POST /api/import         {"link": "<repository link>"} starts `codexray import` for it
  GET  /api/import/<id>    the state of that import, its step and the end of its log

Listens on 127.0.0.1 only. One import runs at a time: every stage is heavy. The import runs
as its own process, so its log is the same as on the command line and a failed import
cannot take the server down. The web app never calls a model; the judge stage of the
import does, as `codexray judge` does.
"""

from __future__ import annotations

import json
import mimetypes
import os
import subprocess
import sys
import threading
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

from codexray.core.errors import CodeXrayError
from codexray.importer import DONE_LINE, STEP_PREFIX, STEPS, check_id_free, source_of

LOG_NAME = "import.log"
LOG_TAIL = 40
MAX_BODY = 4096


@dataclass
class Job:
    repo_id: str
    name: str
    log: Path
    process: subprocess.Popen[bytes]
    lines: list[str] = field(default_factory=list)

    def state(self) -> str:
        code = self.process.poll()
        if code is None:
            return "running"
        return (
            "done" if code == 0 and any(x.startswith(DONE_LINE) for x in self.read()) else "failed"
        )

    def read(self) -> list[str]:
        if self.log.is_file():
            self.lines = self.log.read_text(encoding="utf-8", errors="replace").splitlines()
        return self.lines

    def view(self) -> dict[str, Any]:
        lines = self.read()
        steps = [x.removeprefix(STEP_PREFIX) for x in lines if x.startswith(STEP_PREFIX)]
        step = steps[-1].split(", ", 1)[-1] if steps else None
        return {
            "repo_id": self.repo_id,
            "name": self.name,
            "state": self.state(),
            "step": step,
            "steps": list(STEPS),
            "log": lines[-LOG_TAIL:],
        }


class Imports:
    """The current or last import. Starts one at a time."""

    def __init__(self, settings: dict[str, Any], runs_dir: Path, settings_dir: Path | None):
        self.settings = settings
        self.runs_dir = runs_dir
        self.settings_dir = settings_dir
        self.lock = threading.Lock()
        self.jobs: dict[str, Job] = {}
        self.last: Job | None = None

    def judge_on(self) -> bool:
        key_env = str(self.settings["judge"]["gateway"]["api_key_env"])
        return bool((os.environ.get(key_env) or "").strip())

    def start(self, link: str) -> Job:
        source = source_of(link, str(self.settings["repository"]["prs"]["host"]).lower())
        with self.lock:
            if self.last and self.last.state() == "running":
                raise CodeXrayError(
                    f"{self.last.name} is still being imported; start the next one when it is done"
                )
            check_id_free(source, source.repo_id)
            log = self.runs_dir / source.repo_id / LOG_NAME
            log.parent.mkdir(parents=True, exist_ok=True)
            args = [sys.executable, "-m", "codexray.cli", "import", source.url]
            args += ["--runs-dir", str(self.runs_dir)]
            if self.settings_dir is not None:
                args += ["--settings", str(self.settings_dir)]
            with log.open("wb") as out:
                process = subprocess.Popen(
                    args, stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL
                )
            job = Job(repo_id=source.repo_id, name=source.name, log=log, process=process)
            self.jobs[job.repo_id] = job
            self.last = job
            return job


def _inside(root: Path, rel: str) -> Path | None:
    """The file `rel` under `root`, or None when it is missing or outside `root`."""
    base = root.resolve()
    path = (base / rel).resolve()
    if path != base and base not in path.parents:
        return None
    return path if path.is_file() else None


def make_handler(imports: Imports, web_dir: Path, bundles_dir: Path) -> type:
    class Handler(BaseHTTPRequestHandler):
        server_version = "codexray"

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            return  # The import log is what matters; request lines would drown it.

        def _json(self, status: int, data: dict[str, Any]) -> None:
            body = json.dumps(data, sort_keys=True).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _file(self, path: Path) -> None:
            body = path.read_bytes()
            kind = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", kind)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:  # noqa: N802
            path = unquote(urlparse(self.path).path)
            if path == "/api/import":
                last = imports.last.view() if imports.last else None
                self._json(
                    HTTPStatus.OK, {"available": True, "judge": imports.judge_on(), "last": last}
                )
                return
            if path.startswith("/api/import/"):
                job = imports.jobs.get(path.removeprefix("/api/import/"))
                if job is None:
                    self._json(HTTPStatus.NOT_FOUND, {"error": "no import with that id"})
                else:
                    self._json(HTTPStatus.OK, job.view())
                return
            if path.startswith("/bundles/"):
                found = _inside(bundles_dir, path.removeprefix("/bundles/"))
            else:
                found = _inside(web_dir, path.lstrip("/") or "index.html")
            if found is None:
                self.send_error(HTTPStatus.NOT_FOUND)
            else:
                self._file(found)

        def do_POST(self) -> None:  # noqa: N802
            if urlparse(self.path).path != "/api/import":
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            size = int(self.headers.get("Content-Length") or 0)
            if size <= 0 or size > MAX_BODY:
                self._json(HTTPStatus.BAD_REQUEST, {"error": 'send {"link": "..."}'})
                return
            try:
                data = json.loads(self.rfile.read(size))
                link = data.get("link") if isinstance(data, dict) else None
                if not isinstance(link, str):
                    raise CodeXrayError('send {"link": "..."}')
                job = imports.start(link)
            except (CodeXrayError, ValueError) as error:
                status = (
                    HTTPStatus.CONFLICT
                    if "still being imported" in str(error)
                    else HTTPStatus.BAD_REQUEST
                )
                self._json(status, {"error": str(error)})
                return
            self._json(HTTPStatus.ACCEPTED, job.view())

    return Handler


def serve(
    settings: dict[str, Any],
    *,
    port: int,
    runs_dir: Path,
    settings_dir: Path | None,
    web_dir: Path,
    bundles_dir: Path,
) -> None:
    imports = Imports(settings, runs_dir, settings_dir)
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(imports, web_dir, bundles_dir))
    built = (web_dir / "index.html").is_file()
    print(f"codexray serve: http://127.0.0.1:{port}/", flush=True)
    if not built:
        print(f"  {web_dir} holds no built app; run `cd web && npm run build`, or use", flush=True)
        print("  `make web`, which sends /api to this server", flush=True)
    print(
        f"  AI judge for imports: {'on' if imports.judge_on() else 'off (no key set)'}", flush=True
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
