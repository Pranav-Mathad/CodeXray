"""The `codexray` command: one subcommand per pipeline step (spec.md §4.2).

This file only parses arguments and calls each stage's `run`. A lane should rarely need
to edit it.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Annotated

import typer

from codexray import __version__
from codexray.core import contracts, runs, settings
from codexray.core.errors import CodeXrayError, NotBuiltYet

app = typer.Typer(
    help="Are the architecture decisions of a project being kept, and where are they not?",
    no_args_is_help=True,
    add_completion=False,
)
decisions_app = typer.Typer(
    help="Collect and propose architecture decisions.", no_args_is_help=True
)
app.add_typer(decisions_app, name="decisions")

RunsDir = Annotated[Path, typer.Option("--runs-dir", help="Where run folders live.")]
SettingsDir = Annotated[
    Path | None,
    typer.Option("--settings", help="Folder of YAML files that replace the packaged settings."),
]
Repo = Annotated[str, typer.Option("--repo", help="Repo id, as given to `ingest`.")]

EXIT_NOT_BUILT = 3


def _guard(action: Callable[[], object]) -> None:
    """Turn expected failures into a one-line message and an exit code."""
    try:
        action()
    except NotBuiltYet as error:
        typer.echo(f"codexray: {error}", err=True)
        raise typer.Exit(EXIT_NOT_BUILT) from error
    except CodeXrayError as error:
        typer.echo(f"codexray: {error}", err=True)
        raise typer.Exit(1) from error


@app.command()
def ingest(
    repo_url: Annotated[str, typer.Argument(help="Git URL or local path of the repository.")],
    repo_id: Annotated[
        str | None, typer.Option("--id", help="Short id; defaults to the repository name.")
    ] = None,
    runs_dir: RunsDir = runs.DEFAULT_RUNS_DIR,
    settings_dir: SettingsDir = None,
) -> None:
    """Clone, pin, mine history and list files at every snapshot date."""
    from codexray import repository

    def action() -> None:
        rid = repo_id or runs.derive_repo_id(repo_url)
        repository.run(repo_url, rid, runs_dir, settings.load(settings_dir))

    _guard(action)


@app.command()
def parse(
    repo: Repo, runs_dir: RunsDir = runs.DEFAULT_RUNS_DIR, settings_dir: SettingsDir = None
) -> None:
    """Read every unique file once and link files per snapshot."""
    from codexray import parse as stage

    _guard(lambda: stage.run(runs.current_run(runs_dir, repo), settings.load(settings_dir)))


@app.command()
def model(
    repo: Repo, runs_dir: RunsDir = runs.DEFAULT_RUNS_DIR, settings_dir: SettingsDir = None
) -> None:
    """Build the nested map per snapshot."""
    from codexray import model as stage

    _guard(lambda: stage.run(runs.current_run(runs_dir, repo), settings.load(settings_dir)))


@decisions_app.command("propose")
def decisions_propose(
    repo: Repo, runs_dir: RunsDir = runs.DEFAULT_RUNS_DIR, settings_dir: SettingsDir = None
) -> None:
    """Collect decision sources and write a rules file for review."""
    from codexray import decisions as stage

    _guard(lambda: stage.run(runs.current_run(runs_dir, repo), settings.load(settings_dir)))


@app.command()
def analyze(
    repo: Repo, runs_dir: RunsDir = runs.DEFAULT_RUNS_DIR, settings_dir: SettingsDir = None
) -> None:
    """Check decisions, find pressure points and compute drift."""
    from codexray import analyze as stage

    _guard(lambda: stage.run(runs.current_run(runs_dir, repo), settings.load(settings_dir)))


@app.command()
def judge(
    repo: Repo, runs_dir: RunsDir = runs.DEFAULT_RUNS_DIR, settings_dir: SettingsDir = None
) -> None:
    """Write AI text for the findings that will be shown."""
    from codexray import judge as stage

    _guard(lambda: stage.run(runs.current_run(runs_dir, repo), settings.load(settings_dir)))


@app.command()
def report(
    repo: Repo, runs_dir: RunsDir = runs.DEFAULT_RUNS_DIR, settings_dir: SettingsDir = None
) -> None:
    """Rank findings, write findings.json and build the web bundle."""
    from codexray import report as stage

    _guard(lambda: stage.run(runs.current_run(runs_dir, repo), settings.load(settings_dir)))


@app.command("import")
def import_(
    link: Annotated[str, typer.Argument(help="Link to a public repository, e.g. its page.")],
    repo_id: Annotated[
        str | None, typer.Option("--id", help="Short id; defaults to the repository name.")
    ] = None,
    runs_dir: RunsDir = runs.DEFAULT_RUNS_DIR,
    settings_dir: SettingsDir = None,
) -> None:
    """Run every stage on a public repository and add its report to the web app."""
    from codexray import importer

    _guard(
        lambda: importer.run(link, settings.load(settings_dir), repo_id=repo_id, runs_dir=runs_dir)
    )


@app.command()
def serve(
    port: Annotated[int, typer.Option("--port", help="Port on 127.0.0.1.")] = 8787,
    web_dir: Annotated[Path, typer.Option("--web", help="The built web app.")] = Path("web/dist"),
    runs_dir: RunsDir = runs.DEFAULT_RUNS_DIR,
    settings_dir: SettingsDir = None,
) -> None:
    """Serve the web app on this machine, with a box on its first page to import a repository."""
    from codexray.importer import server
    from codexray.report.bundle import WEB_BUNDLES

    _guard(
        lambda: server.serve(
            settings.load(settings_dir),
            port=port,
            runs_dir=runs_dir,
            settings_dir=settings_dir,
            web_dir=web_dir,
            bundles_dir=WEB_BUNDLES,
        )
    )


@app.command()
def check(
    change: Annotated[str, typer.Argument(metavar="BASE..HEAD", help="The change to check.")],
    repo: Repo,
    runs_dir: RunsDir = runs.DEFAULT_RUNS_DIR,
    settings_dir: SettingsDir = None,
) -> None:
    """List which decisions a proposed change breaks."""
    from codexray import check as stage

    def action() -> None:
        base, separator, head = change.partition("..")
        if not (base and separator and head):
            raise CodeXrayError("give the change as <base>..<head>")
        stage.run(runs.current_run(runs_dir, repo), base, head, settings.load(settings_dir))

    _guard(action)


@app.command()
def contracts_export(
    out: Annotated[Path, typer.Option("--out", help="Where to write the schema document.")] = Path(
        "schemas/codexray.schema.json"
    ),
) -> None:
    """Write the JSON Schema for every shared record (used by `make contracts`)."""
    runs.write_json(out, contracts.json_schema())
    typer.echo(f"wrote {out}")


@app.command()
def settings_show(settings_dir: SettingsDir = None) -> None:
    """Print the settings in effect."""
    typer.echo(json.dumps(settings.load(settings_dir), indent=2, sort_keys=True))


@app.command()
def version() -> None:
    """Print the version."""
    typer.echo(__version__)


if __name__ == "__main__":
    app()
