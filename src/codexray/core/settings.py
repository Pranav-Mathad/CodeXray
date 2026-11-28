"""Settings: every starting guess the spec marks "(initial)", kept out of the code.

One YAML file per stage in `codexray/settings/`, so lanes do not edit the same file.
`load()` returns them as one dictionary keyed by file name: `settings["analyze"]["gates"]`.

Language and project names are allowed in these files and nowhere in the engine
(spec.md §2, principle 4).
"""

from __future__ import annotations

from importlib import resources
from pathlib import Path
from typing import Any

import yaml

from codexray.core.errors import CodeXrayError


def _packaged() -> dict[str, str]:
    folder = resources.files("codexray") / "settings"
    return {
        f.name.removesuffix(".yaml"): f.read_text(encoding="utf-8")
        for f in sorted(folder.iterdir(), key=lambda f: f.name)
        if f.name.endswith(".yaml")
    }


def _texts(override_dir: Path | None) -> dict[str, str]:
    texts = _packaged()
    if override_dir is not None:
        if not override_dir.is_dir():
            raise CodeXrayError(f"settings folder {override_dir} does not exist")
        for path in sorted(override_dir.glob("*.yaml")):
            if path.stem not in texts:
                raise CodeXrayError(f"{path} does not match a known settings file")
            texts[path.stem] = path.read_text(encoding="utf-8")
    return texts


def load(override_dir: Path | None = None) -> dict[str, Any]:
    """All settings. A file in `override_dir` replaces the packaged file of the same name."""
    return {name: yaml.safe_load(text) or {} for name, text in _texts(override_dir).items()}


def text_for_hash(override_dir: Path | None = None) -> str:
    """The exact settings text, for `compute_params_hash`."""
    return "".join(f"# {name}\n{text}\n" for name, text in _texts(override_dir).items())
