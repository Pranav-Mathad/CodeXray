"""Finding the modules of one snapshot (spec.md §7.2).

Modules are found from paths alone, in this order:

1. Build units. A build unit is a folder holding one of the files named in
   `settings.model.modules.build_unit_files`; a file belongs to the nearest one above it.
   If the project has enough large build units, and none of them holds most of the code,
   a module is a build unit.
2. Folders. Otherwise each build unit is looked at on its own. A small one is one
   module. In a large one the folder path is followed while one folder holds nearly all
   of the files; the folders found below that point are the modules when there are
   enough of them. When there are only a few, each large one is an area and is split the
   same way, so a project with several top-level areas gets modules in each of them.
   Files beside that path form one "other" group per area.
3. An optional, reviewable override file can rename, merge or regroup.

The result is stored per snapshot, because folders move. A module is named by its folder
path, and an area by its folder path, so a module keeps its name for as long as its
folder stays where it is. The "other" group of an area and the group of files directly
in the folder that holds the modules are named after that folder, with the group names
from settings.
"""

from __future__ import annotations

import hashlib
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from codexray.core.errors import CodeXrayError

AREA = "area"
MODULE = "module"
BY_BUILD_UNITS = "build units"
BY_FOLDERS = "folders"


@dataclass(frozen=True)
class Group:
    """One area or one module."""

    level: str  # area | module
    name: str
    path: str  # its folder; "" is the repository root
    parent: str  # name of the area above it, "" when it hangs off the repository


@dataclass(frozen=True)
class Override:
    """The optional per-project file (rule 3)."""

    rename: Mapping[str, str]  # found name -> wanted name; two names made equal are merged
    groups: tuple[tuple[str, tuple[str, ...]], ...]  # (module name, the folders it takes)
    digest: str  # SHA-256 of the file, recorded with the result


def load_override(path: Path) -> Override | None:
    """Read the override file, or None when the project has none.

    rename: { "<found name>": "<wanted name>" }
    group:
      - { name: "<module name>", paths: ["<folder>", "<folder>"] }
    """
    if not path.is_file():
        return None
    text = path.read_text(encoding="utf-8")
    try:
        data = yaml.safe_load(text) or {}
        rename = {str(k): str(v) for k, v in (data.get("rename") or {}).items()}
        groups = tuple(
            (str(entry["name"]), tuple(str(p).strip("/") for p in entry["paths"]))
            for entry in data.get("group") or []
        )
    except (yaml.YAMLError, AttributeError, KeyError, TypeError) as exc:
        raise CodeXrayError(f"{path} is not a valid module override file: {exc}") from exc
    return Override(rename, groups, hashlib.sha256(text.encode("utf-8")).hexdigest())


def folder_of(path: str) -> str:
    return path.rpartition("/")[0]


def _join(*parts: str) -> str:
    return "/".join(part for part in parts if part)


def _under(folder: str, root: str) -> bool:
    return not root or folder == root or folder.startswith(root + "/")


def _child(folder: str, root: str) -> str:
    """The first folder name on the way from `root` down to `folder`."""
    rest = folder[len(root) + 1 :] if root else folder
    return rest.split("/", 1)[0]


class ModuleMap:
    """Which module every folder of one snapshot belongs to."""

    def __init__(self, cfg: Mapping[str, Any], override: Override | None) -> None:
        self.rule = BY_FOLDERS
        self._cfg = cfg
        self._rename = dict(override.rename) if override else {}
        self._areas: dict[str, Group] = {}
        self._modules: dict[str, Group] = {}
        self._anchor: dict[str, str] = {}  # folder -> module that owns it and all below
        self._exact: dict[str, str] = {}  # folder -> module of the files directly in it
        self._fallback: dict[str, tuple[str, str]] = {}  # area folder -> (other group, area)
        self._forced: list[tuple[str, str]] = []  # (folder, module) from the override file
        self._whole: set[str] = set()  # modules that are one folder with everything below
        self._found: dict[str, str] = {}

    def module_of(self, folder: str) -> str:
        """The name of the module that the files directly in `folder` belong to."""
        found = self._found.get(folder)
        if found is None:
            found = self._found[folder] = self._find(folder)
        return found

    def is_whole_folder(self, name: str) -> bool:
        """True when the module is one folder and everything below it."""
        return name in self._whole

    def groups(self) -> list[Group]:
        """The modules that hold at least one folder asked for, and the areas above them."""
        modules = [self._modules[name] for name in sorted(set(self._found.values()))]
        areas: dict[str, Group] = {}
        for module in modules:
            parent = module.parent
            while parent and parent not in areas:
                areas[parent] = self._areas[parent]
                parent = areas[parent].parent
        return [areas[name] for name in sorted(areas)] + modules

    def _find(self, folder: str) -> str:
        for root, name in self._forced:
            if _under(folder, root):
                return name
        if folder in self._exact:
            return self._exact[folder]
        current = folder
        while True:
            if current in self._anchor:
                return self._anchor[current]
            if current in self._fallback:
                name, area = self._fallback[current]
                return self._add(name, current, area)
            if not current:
                return self._add(self._cfg["other_group_name"], "", "")
            current = folder_of(current)

    def _add(self, name: str, path: str, parent: str, *, whole: bool = False) -> str:
        name = self._rename.get(name, name)  # a rename may join two modules on purpose
        self._modules.setdefault(name, Group(MODULE, name, path, parent))
        if whole:
            self._whole.add(name)
        return name

    def _whole_folder(self, name: str, folder: str, parent: str) -> None:
        self._anchor[folder] = self._add(name, folder, parent, whole=True)

    def _split(self, root: str, counts: Mapping[str, int], parent: str, depth: int) -> None:
        """Rule 2 inside `root`. `counts` is the number of code files directly in each folder."""
        cfg = self._cfg
        total = sum(counts.values())
        self._fallback[root] = (_join(root, cfg["other_group_name"]), parent)

        below = root
        while True:
            children = self._children(counts, below)
            if not children:
                break
            name, files = max(children.items(), key=lambda item: (item[1], item[0]))
            if files < cfg["dominant_folder_share"] * total:
                break
            below = _join(below, name)

        children = self._children(counts, below)
        if counts.get(below):
            self._exact[below] = self._add(_join(below, cfg["root_group_name"]), below, parent)
        enough = len(children) >= cfg["min_groups"]
        for child in sorted(children):
            folder = _join(below, child)
            large = children[child] >= cfg["split_min_files"]
            if not enough and large and depth < cfg["max_area_depth"]:
                self._areas[folder] = Group(AREA, folder, folder, parent)
                inside = {f: n for f, n in counts.items() if _under(f, folder)}
                self._split(folder, inside, folder, depth + 1)
            else:
                self._whole_folder(folder, folder, parent)

    @staticmethod
    def _children(counts: Mapping[str, int], root: str) -> Counter[str]:
        children: Counter[str] = Counter()
        for folder, files in counts.items():
            if folder != root and _under(folder, root):
                children[_child(folder, root)] += files
        return children


def detect(
    code_files: Iterable[str],
    all_paths: Iterable[str],
    cfg: Mapping[str, Any],
    override: Override | None = None,
) -> ModuleMap:
    """Find the modules of one snapshot.

    `code_files` are the production files that were read with a grammar; they alone decide
    where the modules are. `all_paths` is every path of the snapshot, used to find the
    build units. `cfg` is `settings["model"]["modules"]`.
    """
    result = ModuleMap(cfg, override)
    build_files = set(cfg["build_unit_files"])
    units = {""}
    for path in all_paths:
        folder, _, name = path.rpartition("/")
        if name in build_files:
            units.add(folder)

    unit_of: dict[str, str] = {}

    def nearest(folder: str) -> str:
        if folder not in unit_of:
            unit_of[folder] = folder if folder in units else nearest(folder_of(folder))
        return unit_of[folder]

    counts: dict[str, Counter[str]] = defaultdict(Counter)
    for path in code_files:
        folder = folder_of(path)
        counts[nearest(folder)][folder] += 1
    totals = {unit: sum(files.values()) for unit, files in counts.items()}
    everything = sum(totals.values())

    large = [unit for unit, files in totals.items() if files >= cfg["min_files_per_build_unit"]]
    even = all(files <= cfg["max_build_unit_share"] * everything for files in totals.values())
    by_units = len(large) >= cfg["min_build_units"] and even
    result.rule = BY_BUILD_UNITS if by_units else BY_FOLDERS

    for unit in sorted(totals):
        if by_units or totals[unit] < cfg["split_min_files"]:
            result._whole_folder(unit or cfg["root_group_name"], unit, "")
        else:
            if unit:
                result._areas[unit] = Group(AREA, unit, unit, "")
            result._split(unit, counts[unit], unit, 1)

    if override:
        for name, folders in override.groups:
            common = _common_folder(folders)
            result._modules[name] = Group(MODULE, name, common, "")
            if len(folders) == 1:
                result._whole.add(name)
            result._forced += [(folder, name) for folder in folders]
        result._forced.sort(key=lambda item: (-len(item[0]), item[0]))
    return result


def _common_folder(folders: Iterable[str]) -> str:
    parts = [folder.split("/") if folder else [] for folder in folders]
    common: list[str] = []
    for segments in zip(*parts, strict=False):
        if len(set(segments)) != 1:
            break
        common.append(segments[0])
    return "/".join(common)
