"""Shared test fixtures.

`tiny_repo` is a small git repository with a known history: two languages, a rename, a
bot commit, a commit carrying an AI co-author line, and commits on both sides of
2025-03-01. Dates and identities are fixed, so its commit ids are the same on every
machine. Stage tests should run against it instead of a real clone.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent

HUMAN = ("Dev One", "dev.one@example.com")
BOT = ("dependabot[bot]", "49699333+dependabot[bot]@users.noreply.github.com")


def _git(repo: Path, *args: str, who: tuple[str, str] = HUMAN, date: str = "") -> str:
    env = {
        "PATH": os.environ["PATH"],
        "HOME": str(repo),
        # Ignore the developer's own git settings (signing, hooks, templates).
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_SYSTEM": os.devnull,
        "GIT_AUTHOR_NAME": who[0],
        "GIT_AUTHOR_EMAIL": who[1],
        "GIT_COMMITTER_NAME": who[0],
        "GIT_COMMITTER_EMAIL": who[1],
    }
    if date:
        env["GIT_AUTHOR_DATE"] = env["GIT_COMMITTER_DATE"] = date
    done = subprocess.run(
        ["git", *args], cwd=repo, env=env, check=True, capture_output=True, text=True
    )
    return done.stdout.strip()


def _write(repo: Path, path: str, text: str) -> None:
    target = repo / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text, encoding="utf-8", newline="\n")


def build_tiny_repo(repo: Path) -> str:
    """Create the repository at `repo` and return its head commit id."""
    repo.mkdir(parents=True, exist_ok=True)
    _git(repo, "init", "--quiet", "--initial-branch=main")

    def commit(message: str, date: str, who: tuple[str, str] = HUMAN) -> None:
        _git(repo, "add", "--all")
        _git(repo, "commit", "--quiet", "-m", message, who=who, date=f"{date}T12:00:00+00:00")

    _write(repo, "README.md", "# Tiny\n")
    _write(
        repo,
        "billing/service/Invoice.java",
        "package billing.service;\n\npublic class Invoice {\n    public int total() { return 0; }\n}\n",
    )
    _write(
        repo,
        "billing/web/InvoiceResource.java",
        "package billing.web;\n\nimport billing.service.Invoice;\n\n"
        "public class InvoiceResource {\n    Invoice invoice;\n}\n",
    )
    _write(
        repo,
        "shop/Cart.php",
        "<?php\nnamespace Shop;\n\nclass Cart\n{\n    public function items(): array\n"
        "    {\n        return [];\n    }\n}\n",
    )
    commit("Add billing and shop", "2024-02-10")

    _write(
        repo,
        "shop/Checkout.php",
        "<?php\nnamespace Shop;\n\nuse Shop\\Cart;\n\nclass Checkout\n{\n"
        "    public function __construct(private Cart $cart)\n    {\n    }\n}\n",
    )
    commit("Add checkout", "2024-08-05")

    _write(repo, "package.json", '{\n  "dependencies": {"left-pad": "1.3.0"}\n}\n')
    commit("Bump left-pad from 1.2.0 to 1.3.0", "2025-01-15", who=BOT)

    _git(repo, "mv", "shop/Cart.php", "shop/CartItems.php")
    commit("Rename Cart file", "2025-04-02")

    _write(
        repo, "AGENTS.md", "# Rules for agents\n\nWeb code uses service code, never the reverse.\n"
    )
    _write(
        repo,
        "billing/service/Invoice.java",
        "package billing.service;\n\npublic class Invoice {\n    public int total() { return 42; }\n"
        "    public boolean paid() { return false; }\n}\n",
    )
    commit(
        "Add paid flag\n\nCo-authored-by: Claude <noreply@anthropic.com>",
        "2025-09-20",
    )

    _write(
        repo,
        "shop/Checkout.php",
        "<?php\nnamespace Shop;\n\nuse Shop\\Cart;\n\nclass Checkout\n{\n"
        "    public function __construct(private Cart $cart)\n    {\n    }\n\n"
        "    public function total(): int\n    {\n        return count($this->cart->items());\n    }\n}\n",
    )
    commit("Add checkout total", "2026-03-11")

    return _git(repo, "rev-parse", "HEAD")


@pytest.fixture
def tiny_repo(tmp_path: Path) -> Path:
    repo = tmp_path / "tiny"
    build_tiny_repo(repo)
    return repo
