"""The neutral reader: one file content in, plain rows out (spec.md §6.1, §6.2, §6.5).

Reading one file is a pure function of its bytes and its grammar. `read_file` takes the
content and a `FileReader` (a parser and one query compiled for one grammar) and returns
a `FileFacts`: definitions, imports, names used, functions and read problems. It touches
no database, no git and no global state, so its result can be cached by `blob_sha` across
dates and runs.

Nothing here knows a language. Which grammar reads which file extension comes from
`settings["grammars"]["by_extension"]`. What counts as an import, a definition, a
function, a name, a branch, a nesting level, a parameter or a comment is decided by
matching every label inside the grammar against the patterns in
`settings["parse"]["concepts"]`; `compile_reader` turns the matching labels into one
query per grammar.

What is stored per file
- definitions: the name and the kind (the pattern's `kind` group, else the label), lines.
  Gap 3 of §6.5: when a file has no such definition, every function that is not inside
  another function and whose label matches `top_level_function_labels` is stored as a
  definition of kind `top_level_function_kind`. Methods (of an object literal, say) are
  functions too, but they are not module-level names, so they are left out.
- imports: the outermost import node's text exactly as written (quotes, leading dots and
  line breaks kept) and its first line. Gap 1 of §6.5: an export node that has a source
  part counts as an import. An import label with no named parts (a keyword used as a
  call) stands for its enclosing call node.
- names_used: each distinct name text and the first line it appears on. Only name nodes
  without named parts count, so a qualified name adds its parts, not the whole.
- functions: nodes with a name and a body. `length` is end line - start line + 1.
  `branch_count` counts branch nodes inside the body, `nesting_depth` the deepest run of
  nested blocks inside the body (the body itself is level 0), `parameter_count` the
  named parts of the parameter list that are not comments or separators. The numbers of
  a function include anything nested inside it. `fingerprint` is a 32-character BLAKE2b
  digest of the body with comments removed and white space collapsed.
- read_problems: line ranges of the grammar's error and missing nodes, merged where they
  overlap or touch.

Lines are 1-based and inclusive. A node that ends at the start of a line ends on the
line before.

The stage step
`read_new_blobs` finds every `blob_sha` of one repo in `snapshot_files` that has no
`blobs_read` row, reads each once (contents from one `git cat-file --batch`, parsing in a
process pool) and writes the six per-file tables, in blob order, a few thousand blobs per
transaction. A blob's `blobs_read` row is written in the same transaction as its facts,
so an interrupted call resumes where it stopped and a second call reads nothing.
Workers send their rows back already encoded as CSV; the main process loads them through
a temporary folder that is removed afterwards. Worker count and completion order never
change the rows: chunks are written in blob order.
- No grammar for any extension the blob appears under: a `blobs_read` row with
  `grammar` NULL and nothing else.
- A grammar exists but Stage 1 left `lines` empty (binary, or over `max_blob_bytes`):
  the blob is not read; it also gets `grammar` NULL and nothing else. The two cases are
  told apart by `snapshot_files.lines` and are counted separately in the summary.
- One blob under extensions that name different grammars: the extension listed first in
  grammars.yaml decides.
"""

from __future__ import annotations

import bisect
import csv
import hashlib
import importlib
import io
import multiprocessing
import os
import re
import tempfile
from collections import deque
from collections.abc import Iterator, Mapping, Sequence
from concurrent.futures import Future, ProcessPoolExecutor
from dataclasses import dataclass, field
from importlib import metadata
from pathlib import Path
from typing import Any

import duckdb
from tree_sitter import Language, Node, Parser, Query, QueryCursor, QueryError

from codexray.core.errors import CodeXrayError
from codexray.repository import git

TABLES = ("blobs_read", "definitions", "imports", "names_used", "functions", "read_problems")
_FACT_TABLES = TABLES[1:]

_COLUMNS: dict[str, list[tuple[str, str]]] = {
    "blobs_read": [("blob_sha", "VARCHAR"), ("grammar", "VARCHAR"), ("grammar_version", "VARCHAR")],
    "definitions": [
        ("blob_sha", "VARCHAR"),
        ("name", "VARCHAR"),
        ("kind", "VARCHAR"),
        ("start_line", "INTEGER"),
        ("end_line", "INTEGER"),
    ],
    "imports": [("blob_sha", "VARCHAR"), ("statement", "VARCHAR"), ("line", "INTEGER")],
    "names_used": [("blob_sha", "VARCHAR"), ("name", "VARCHAR"), ("first_line", "INTEGER")],
    "functions": [
        ("blob_sha", "VARCHAR"),
        ("name", "VARCHAR"),
        ("start_line", "INTEGER"),
        ("end_line", "INTEGER"),
        ("length", "INTEGER"),
        ("branch_count", "INTEGER"),
        ("nesting_depth", "INTEGER"),
        ("parameter_count", "INTEGER"),
        ("fingerprint", "VARCHAR"),
    ],
    "read_problems": [("blob_sha", "VARCHAR"), ("start_line", "INTEGER"), ("end_line", "INTEGER")],
}

# Capture names inside the one query built per grammar.
_CAP_IMPORT = "imp"
_CAP_REEXPORT = "reexp"
_CAP_DEFINITION = "def"
_CAP_FUNCTION = "fn"
_CAP_NAME = "name"
_CAP_BRANCH = "branch"
_CAP_BLOCK = "block"
_CAP_COMMENT = "comment"

_LABEL = re.compile(r"^[A-Za-z]\w*$")
_SPACE = re.compile(rb"\s+")

# Work sizes for the pool. They change speed and memory, never the rows written.
_CHUNK_BLOBS = 64
_CHUNK_LINES = 20_000
_FLUSH_BLOBS = 4_000
_FLUSH_ROWS = 1_000_000
_WINDOW_PER_WORKER = 3


# --- Grammars ----------------------------------------------------------------------------


@dataclass(frozen=True)
class Grammar:
    """One grammar as grammars.yaml names it: a module and the function that returns it."""

    module: str
    function: str

    @property
    def id(self) -> str:
        """What `blobs_read.grammar` records."""
        return f"{self.module}.{self.function}"

    def load(self) -> Language:
        try:
            module = importlib.import_module(self.module)
        except ImportError as exc:
            raise CodeXrayError(
                f"the grammar module {self.module} named in grammars.yaml is not installed"
            ) from exc
        return Language(getattr(module, self.function)())


def extension(path: str) -> str:
    """The lower-cased extension of the file name, as Stage 1 reads it ("" for none)."""
    return os.path.splitext(path.rsplit("/", 1)[-1])[1].lower()


def grammars_by_extension(settings: Mapping[str, Any]) -> dict[str, Grammar]:
    """Extension -> grammar, in the order of grammars.yaml (the order decides ties)."""
    return {
        ext.lower(): Grammar(str(entry["module"]), str(entry["function"]))
        for ext, entry in settings["grammars"]["by_extension"].items()
    }


def grammar_version(grammar: Grammar) -> str:
    """The installed version of the package that provides the grammar module."""
    owners = metadata.packages_distributions().get(grammar.module) or [
        grammar.module.replace("_", "-")
    ]
    for name in sorted(owners):
        try:
            return metadata.version(name)
        except metadata.PackageNotFoundError:
            continue
    raise CodeXrayError(
        f"the grammar module {grammar.module} named in grammars.yaml is not installed"
    )


# --- Compiling the concept patterns for one grammar --------------------------------------


@dataclass(frozen=True)
class FileReader:
    """A parser and one query for one grammar, built from the concept patterns."""

    grammar: Grammar
    parser: Parser
    query: Query | None
    definition_kinds: Mapping[str, str]  # label -> kind
    definition_name_field: str
    top_level_function_kind: str | None
    top_level_function_labels: frozenset[str]
    function_name_field: str
    function_body_field: str
    function_parameters_field: str
    not_parameter_labels: frozenset[str]
    keyword_parent_labels: frozenset[str]
    patterns: tuple[str, ...]  # the query, one pattern per line, for inspection


def grammar_labels(language: Language) -> list[str]:
    """Every visible named label of a grammar, sorted."""
    labels = set()
    for kind_id in range(language.node_kind_count):
        if language.node_kind_is_named(kind_id) and language.node_kind_is_visible(kind_id):
            label = language.node_kind_for_id(kind_id)
            if label and _LABEL.match(label):
                labels.add(label)
    return sorted(labels)


def _compiled(patterns: Sequence[str]) -> list[re.Pattern[str]]:
    return [re.compile(pattern) for pattern in patterns or []]


def _first_match(patterns: Sequence[re.Pattern[str]], label: str) -> re.Match[str] | None:
    for pattern in patterns:
        found = pattern.fullmatch(label)
        if found is not None:
            return found
    return None


def compile_reader(
    grammar: Grammar, concepts: Mapping[str, Any], language: Language | None = None
) -> FileReader:
    """Match every label of `grammar` against `concepts` and build its query.

    A candidate pattern the grammar rejects (for example a label whose node has no part
    with the field name asked for) is left out.
    """
    language = language if language is not None else grammar.load()
    imp = concepts["imports"]
    dfn = concepts["definitions"]
    fun = concepts["functions"]
    import_labels = _compiled(imp["labels"])
    keyword_parents = _compiled(imp.get("keyword_parent_labels"))
    reexport_labels = _compiled(imp.get("reexport_labels"))
    source_field = imp.get("reexport_source_field")
    definition_labels = _compiled(dfn["labels"])
    function_labels = _compiled(fun["labels"])
    top_level_labels = _compiled(dfn.get("top_level_function_labels") or fun["labels"])
    name_labels = _compiled(concepts["names"]["labels"])
    branch_labels = _compiled(fun.get("branch_labels"))
    nesting_labels = _compiled(fun.get("nesting_labels"))
    comment_labels = _compiled(fun.get("comment_labels"))
    not_parameter = _compiled(fun.get("not_parameter_labels"))

    labels = grammar_labels(language)
    patterns: list[str] = []
    kinds: dict[str, str] = {}

    def add(pattern: str) -> bool:
        try:
            Query(language, pattern)
        except QueryError:
            return False
        patterns.append(pattern)
        return True

    for label in labels:
        if _first_match(import_labels, label):
            add(f"({label}) @{_CAP_IMPORT}")
        if source_field and _first_match(reexport_labels, label):
            add(f"({label} {source_field}: (_)) @{_CAP_REEXPORT}")
        found = _first_match(definition_labels, label)
        if found is not None and add(f"({label} {dfn['name_field']}: (_)) @{_CAP_DEFINITION}"):
            kinds[label] = found.groupdict().get("kind") or label
        if _first_match(function_labels, label):
            add(f"({label} {fun['name_field']}: (_) {fun['body_field']}: (_)) @{_CAP_FUNCTION}")
        if _first_match(name_labels, label):
            add(f"({label}) @{_CAP_NAME}")
        if _first_match(branch_labels, label):
            add(f"({label}) @{_CAP_BRANCH}")
        if _first_match(nesting_labels, label):
            add(f"({label}) @{_CAP_BLOCK}")
        if _first_match(comment_labels, label):
            add(f"({label}) @{_CAP_COMMENT}")

    return FileReader(
        grammar=grammar,
        parser=Parser(language),
        query=Query(language, "\n".join(patterns)) if patterns else None,
        definition_kinds=kinds,
        definition_name_field=str(dfn["name_field"]),
        top_level_function_kind=dfn.get("top_level_function_kind"),
        top_level_function_labels=frozenset(x for x in labels if _first_match(top_level_labels, x)),
        function_name_field=str(fun["name_field"]),
        function_body_field=str(fun["body_field"]),
        function_parameters_field=str(fun["parameters_field"]),
        not_parameter_labels=frozenset(x for x in labels if _first_match(not_parameter, x)),
        keyword_parent_labels=frozenset(x for x in labels if _first_match(keyword_parents, x)),
        patterns=tuple(patterns),
    )


# --- Reading one file --------------------------------------------------------------------


@dataclass(frozen=True)
class FileFacts:
    """The rows for one file content, each list sorted. No blob id: the caller adds it."""

    definitions: list[tuple[str, str, int, int]]  # name, kind, start_line, end_line
    imports: list[tuple[str, int]]  # statement, line
    names_used: list[tuple[str, int]]  # name, first_line
    # name, start_line, end_line, length, branch_count, nesting_depth, parameter_count,
    # fingerprint
    functions: list[tuple[str, int, int, int, int, int, int, str]]
    read_problems: list[tuple[int, int]]  # start_line, end_line


def _lines(node: Node) -> tuple[int, int]:
    start, end = node.start_point, node.end_point
    last = end.row + 1 if end.column > 0 or end.row == start.row else end.row
    return start.row + 1, max(start.row + 1, last)


def _text(content: bytes, node: Node) -> str:
    return content[node.start_byte : node.end_byte].decode("utf-8", errors="replace")


def _sorted_ranges(nodes: Sequence[Node]) -> tuple[list[int], list[int]]:
    pairs = sorted({(n.start_byte, -n.end_byte) for n in nodes})
    return [s for s, _ in pairs], [-e for _, e in pairs]


def _nesting(start: int, end: int, starts: list[int], ends: list[int]) -> int:
    """The deepest run of nested blocks strictly inside [start, end)."""
    deepest = 0
    stack: list[int] = []
    for k in range(bisect.bisect_left(starts, start), bisect.bisect_left(starts, end)):
        s, e = starts[k], ends[k]
        if e > end or (s == start and e == end):
            continue
        while stack and stack[-1] <= s:
            stack.pop()
        stack.append(e)
        deepest = max(deepest, len(stack))
    return deepest


def _fingerprint(
    content: bytes, start: int, end: int, comment_starts: list[int], comment_ends: list[int]
) -> str:
    parts: list[bytes] = []
    pos = start
    for k in range(bisect.bisect_left(comment_starts, start), len(comment_starts)):
        s = comment_starts[k]
        if s >= end:
            break
        if s > pos:
            parts.append(content[pos:s])
        pos = max(pos, min(comment_ends[k], end))
    parts.append(content[pos:end])
    normal = _SPACE.sub(b" ", b" ".join(parts)).strip()
    return hashlib.blake2b(normal, digest_size=16).hexdigest()


def _imports(
    content: bytes, reader: FileReader, caps: Mapping[str, list[Node]]
) -> list[tuple[str, int]]:
    nodes: list[Node] = []
    for node in caps.get(_CAP_IMPORT, []):
        if node.named_child_count == 0:
            parent = node.parent
            if parent is None or parent.type not in reader.keyword_parent_labels:
                continue
            node = parent
        nodes.append(node)
    nodes += caps.get(_CAP_REEXPORT, [])
    nodes.sort(key=lambda n: (n.start_byte, -n.end_byte))
    out: list[tuple[str, int]] = []
    last_end = -1
    for node in nodes:  # the outermost only
        if node.start_byte >= last_end and node.end_byte > node.start_byte:
            out.append((_text(content, node), node.start_point.row + 1))
            last_end = node.end_byte
    return sorted(out, key=lambda r: (r[1], r[0]))


def _read_problems(root: Node) -> list[tuple[int, int]]:
    if not root.has_error:
        return []
    found: list[tuple[int, int]] = []
    stack = [root]
    while stack:
        node = stack.pop()
        if node.is_error or node.is_missing:
            found.append(_lines(node))
            continue
        stack.extend(c for c in node.children if c.has_error or c.is_missing)
    merged: list[tuple[int, int]] = []
    for start, end in sorted(found):
        if merged and start <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def read_file(content: bytes, reader: FileReader) -> FileFacts:
    """The rows for one file content read with one grammar. Pure: same input, same rows."""
    tree = reader.parser.parse(content)
    root = tree.root_node
    caps: Mapping[str, list[Node]] = (
        QueryCursor(reader.query).captures(root) if reader.query is not None else {}
    )

    definitions: list[tuple[str, str, int, int]] = []
    for node in caps.get(_CAP_DEFINITION, []):
        name_node = node.child_by_field_name(reader.definition_name_field)
        name = _text(content, name_node) if name_node is not None else ""
        if name:
            definitions.append((name, reader.definition_kinds[node.type], *_lines(node)))

    branch_starts = sorted({n.start_byte for n in caps.get(_CAP_BRANCH, [])})
    block_starts, block_ends = _sorted_ranges(caps.get(_CAP_BLOCK, []))
    comment_starts, comment_ends = _sorted_ranges(caps.get(_CAP_COMMENT, []))

    functions: list[tuple[str, int, int, int, int, int, int, str]] = []
    named_functions: list[tuple[Node, str]] = []
    for node in caps.get(_CAP_FUNCTION, []):
        name_node = node.child_by_field_name(reader.function_name_field)
        body = node.child_by_field_name(reader.function_body_field)
        name = _text(content, name_node) if name_node is not None else ""
        if not name or body is None:
            continue
        named_functions.append((node, name))
        params = node.child_by_field_name(reader.function_parameters_field)
        parameter_count = (
            sum(1 for c in params.named_children if c.type not in reader.not_parameter_labels)
            if params is not None
            else 0
        )
        bs, be = body.start_byte, body.end_byte
        branches = bisect.bisect_left(branch_starts, be) - bisect.bisect_left(branch_starts, bs)
        start, end = _lines(node)
        functions.append(
            (
                name,
                start,
                end,
                end - start + 1,
                branches,
                _nesting(bs, be, block_starts, block_ends),
                parameter_count,
                _fingerprint(content, bs, be, comment_starts, comment_ends),
            )
        )

    if not definitions and reader.top_level_function_kind:
        open_ends: list[int] = []
        for node, name in sorted(named_functions, key=lambda p: (p[0].start_byte, -p[0].end_byte)):
            while open_ends and open_ends[-1] <= node.start_byte:
                open_ends.pop()
            if not open_ends and node.type in reader.top_level_function_labels:
                definitions.append((name, reader.top_level_function_kind, *_lines(node)))
            open_ends.append(node.end_byte)

    first_rows: dict[str, int] = {}
    for node in caps.get(_CAP_NAME, []):
        if node.end_byte <= node.start_byte or node.named_child_count:
            continue  # empty (a missing node) or made of names (a qualified name)
        name = _text(content, node)
        row = node.start_point.row + 1
        if row < first_rows.get(name, row + 1):
            first_rows[name] = row

    return FileFacts(
        definitions=sorted(definitions, key=lambda r: (r[2], r[3], r[0], r[1])),
        imports=_imports(content, reader, caps),
        names_used=sorted(first_rows.items(), key=lambda r: (r[1], r[0])),
        functions=sorted(functions, key=lambda r: (r[1], r[2], r[0], r[3:])),
        read_problems=_read_problems(root),
    )


# --- The process pool --------------------------------------------------------------------

_WORKER: dict[str, Any] = {}


def fact_rows(blob_sha: str, facts: FileFacts) -> dict[str, list[tuple]]:
    """The rows of the five per-file fact tables for one blob, keyed by table name."""
    return {
        "definitions": [(blob_sha, *r) for r in facts.definitions],
        "imports": [(blob_sha, *r) for r in facts.imports],
        "names_used": [(blob_sha, *r) for r in facts.names_used],
        "functions": [(blob_sha, *r) for r in facts.functions],
        "read_problems": [(blob_sha, *r) for r in facts.read_problems],
    }


@dataclass(frozen=True)
class _ChunkResult:
    """What one worker sends back for a run of blobs: the rows already encoded, so the
    main process only hands them to the database."""

    with_problems: int  # blobs read with at least one read problem
    rows: dict[str, int]  # table -> row count
    encoded: dict[str, bytes]  # table -> rows as CSV, in blob order


def _encode(rows: list[tuple]) -> bytes:
    """Rows as CSV: text quoted, numbers bare. Read back by `_Writer.flush`."""
    out = io.StringIO()
    csv.writer(out, quoting=csv.QUOTE_NONNUMERIC, lineterminator="\n").writerows(rows)
    return out.getvalue().encode("utf-8")


def _init_worker(grammars: list[tuple[str, str]], concepts: Mapping[str, Any]) -> None:
    """Runs once in each worker: remembers the grammars; readers are built on first use."""
    _WORKER["grammars"] = {Grammar(m, f).id: Grammar(m, f) for m, f in grammars}
    _WORKER["concepts"] = concepts
    _WORKER["readers"] = {}


def _read_chunk(items: list[tuple[str, str, bytes]]) -> _ChunkResult:
    readers: dict[str, FileReader] = _WORKER["readers"]
    tables: dict[str, list[tuple]] = {table: [] for table in _FACT_TABLES}
    with_problems = 0
    for blob_sha, grammar_id, content in items:
        reader = readers.get(grammar_id)
        if reader is None:
            reader = compile_reader(_WORKER["grammars"][grammar_id], _WORKER["concepts"])
            readers[grammar_id] = reader
        facts = read_file(content, reader)
        with_problems += bool(facts.read_problems)
        for table, rows in fact_rows(blob_sha, facts).items():
            tables[table] += rows
    return _ChunkResult(
        with_problems=with_problems,
        rows={table: len(rows) for table, rows in tables.items()},
        encoded={table: _encode(rows) for table, rows in tables.items() if rows},
    )


class _InProcess:
    """The pool's interface for one worker: read in this process, in order."""

    def submit(self, fn: Any, *args: Any) -> Future:
        future: Future = Future()
        future.set_result(fn(*args))
        return future

    def __enter__(self) -> _InProcess:
        return self

    def __exit__(self, *exc: object) -> None:
        return None


# --- The stage step ----------------------------------------------------------------------


@dataclass
class ReadSummary:
    """What `read_new_blobs` did. Counts only: no clock time, no paths."""

    unique_blobs: int  # distinct blob_sha of the repo in snapshot_files
    already_read: int  # had a blobs_read row before this call
    blobs_read: int  # read by a grammar in this call
    blobs_without_grammar: int  # no grammar for any extension they appear under
    blobs_not_read: int  # a grammar exists, but Stage 1 found them binary or too large
    blobs_with_read_problems: int  # read, with at least one unread region
    lines_read: int  # Stage 1's line count summed over the blobs read
    workers: int
    by_grammar: dict[str, int] = field(default_factory=dict)  # grammar id -> blobs read
    grammars: dict[str, str] = field(default_factory=dict)  # grammar id -> version
    rows: dict[str, int] = field(default_factory=dict)  # rows written per table

    def as_dict(self) -> dict[str, Any]:
        return {
            "unique_blobs": self.unique_blobs,
            "already_read": self.already_read,
            "blobs_read": self.blobs_read,
            "blobs_without_grammar": self.blobs_without_grammar,
            "blobs_not_read": self.blobs_not_read,
            "blobs_with_read_problems": self.blobs_with_read_problems,
            "lines_read": self.lines_read,
            "by_grammar": dict(sorted(self.by_grammar.items())),
            "grammars": dict(sorted(self.grammars.items())),
            "rows": dict(sorted(self.rows.items())),
        }


@dataclass(frozen=True)
class _Plan:
    blob_sha: str
    grammar: Grammar | None  # None: not read
    lines: int | None
    has_grammar: bool  # some extension it appears under names a grammar


def _plan(con: duckdb.DuckDBPyConnection, repo: str, settings: Mapping[str, Any]) -> list[_Plan]:
    """Every blob of `repo` without a blobs_read row, sorted, with the grammar to read it."""
    by_extension = grammars_by_extension(settings)
    rank = {ext: i for i, ext in enumerate(by_extension)}
    rows = con.execute(
        "SELECT DISTINCT f.blob_sha, f.path, f.lines FROM snapshot_files f "
        "WHERE f.repo = ? AND NOT EXISTS "
        "(SELECT 1 FROM blobs_read b WHERE b.blob_sha = f.blob_sha) ORDER BY 1, 2",
        [repo],
    ).fetchall()
    best: dict[str, tuple[int, Grammar | None]] = {}
    lines: dict[str, int | None] = {}
    for blob_sha, path, line_count in rows:
        ext = extension(path)
        grammar = by_extension.get(ext)
        candidate = (rank[ext], grammar) if grammar is not None else (len(rank), None)
        if blob_sha not in best or candidate[0] < best[blob_sha][0]:
            best[blob_sha] = candidate
        if line_count is not None or blob_sha not in lines:
            lines[blob_sha] = line_count
    plans = []
    for blob_sha in sorted(best):
        grammar = best[blob_sha][1]
        readable = grammar is not None and lines[blob_sha] is not None
        plans.append(
            _Plan(blob_sha, grammar if readable else None, lines[blob_sha], grammar is not None)
        )
    return plans


def _chunks(plans: list[_Plan]) -> Iterator[list[_Plan]]:
    """Consecutive runs of blobs, sized by the number and lines of blobs to read."""
    chunk: list[_Plan] = []
    count = line_total = 0
    for plan in plans:
        chunk.append(plan)
        if plan.grammar is not None:
            count += 1
            line_total += plan.lines or 0
        if count >= _CHUNK_BLOBS or line_total >= _CHUNK_LINES:
            yield chunk
            chunk, count, line_total = [], 0, 0
    if chunk:
        yield chunk


def _insert(con: duckdb.DuckDBPyConnection, table: str, rows: list[tuple]) -> None:
    if not rows:
        return
    columns = _COLUMNS[table]
    values = [list(column) for column in zip(*rows, strict=True)]
    names = ", ".join(name for name, _ in columns)
    select = ", ".join(f"unnest(${i}::{kind}[])" for i, (_, kind) in enumerate(columns, 1))
    con.execute(f'INSERT INTO "{table}" ({names}) SELECT {select}', values)


def _insert_encoded(con: duckdb.DuckDBPyConnection, table: str, path: Path) -> None:
    columns = _COLUMNS[table]
    names = ", ".join(name for name, _ in columns)
    spec = ", ".join(f"'{name}': '{kind}'" for name, kind in columns)
    con.execute(
        f'INSERT INTO "{table}" ({names}) SELECT * FROM read_csv($1, header = false, '
        f"delim = ',', quote = '\"', escape = '\"', new_line = '\\n', auto_detect = false, "
        f"strict_mode = true, allow_quoted_nulls = false, columns = {{{spec}}})",
        [str(path)],
    )


class _Writer:
    """Buffers rows in blob order and writes them a batch per transaction. A blob's
    `blobs_read` row goes into the same transaction as its facts."""

    def __init__(self, con: duckdb.DuckDBPyConnection, scratch: Path) -> None:
        self.con = con
        self.scratch = scratch
        self.blob_rows: list[tuple] = []
        self.encoded: dict[str, list[bytes]] = {table: [] for table in _FACT_TABLES}
        self.buffered = 0
        self.rows = dict.fromkeys(TABLES, 0)

    def add(self, blob_rows: list[tuple], result: _ChunkResult | None) -> None:
        self.blob_rows += blob_rows
        if result is not None:
            for table, data in result.encoded.items():
                self.encoded[table].append(data)
            for table, count in result.rows.items():
                self.rows[table] += count
                self.buffered += count
        if len(self.blob_rows) >= _FLUSH_BLOBS or self.buffered >= _FLUSH_ROWS:
            self.flush()

    def flush(self) -> None:
        if not self.blob_rows:
            return
        self.con.execute("BEGIN TRANSACTION")
        try:
            _insert(self.con, "blobs_read", self.blob_rows)
            for table, parts in self.encoded.items():
                if parts:
                    path = self.scratch / f"{table}.csv"
                    path.write_bytes(b"".join(parts))
                    _insert_encoded(self.con, table, path)
                    path.unlink()
            self.con.execute("COMMIT")
        except BaseException:
            self.con.execute("ROLLBACK")
            raise
        self.rows["blobs_read"] += len(self.blob_rows)
        self.blob_rows = []
        self.encoded = {table: [] for table in _FACT_TABLES}
        self.buffered = 0


def read_new_blobs(
    con: duckdb.DuckDBPyConnection,
    clone_dir: Path,
    repo: str,
    settings: Mapping[str, Any],
    *,
    workers: int | None = None,
) -> ReadSummary:
    """Read every blob of `repo` in `snapshot_files` that has no `blobs_read` row yet.

    Contents come from `git cat-file --batch` in `clone_dir`. `workers` is the number of
    reading processes (default: one per processor); it changes speed only, never the rows.
    """
    workers = max(1, workers or os.cpu_count() or 1)
    unique = con.execute(
        "SELECT count(DISTINCT blob_sha) FROM snapshot_files WHERE repo = ?", [repo]
    ).fetchone()[0]
    plans = _plan(con, repo, settings)
    to_read = [p for p in plans if p.grammar is not None]
    used = sorted({p.grammar for p in to_read}, key=lambda g: g.id)
    versions = {g.id: grammar_version(g) for g in used}
    summary = ReadSummary(
        unique_blobs=unique,
        already_read=unique - len(plans),
        blobs_read=len(to_read),
        blobs_without_grammar=sum(1 for p in plans if not p.has_grammar),
        blobs_not_read=sum(1 for p in plans if p.has_grammar and p.grammar is None),
        blobs_with_read_problems=0,
        lines_read=sum(p.lines or 0 for p in to_read),
        workers=workers,
        grammars=versions,
    )
    for plan in to_read:
        summary.by_grammar[plan.grammar.id] = summary.by_grammar.get(plan.grammar.id, 0) + 1
    if not plans:
        summary.rows = dict.fromkeys(TABLES, 0)
        return summary

    initargs = ([(g.module, g.function) for g in used], settings["parse"]["concepts"])
    if workers == 1:
        _init_worker(*initargs)
        pool: Any = _InProcess()
    else:
        pool = ProcessPoolExecutor(
            max_workers=workers,
            mp_context=multiprocessing.get_context("spawn"),
            initializer=_init_worker,
            initargs=initargs,
        )
    pending: deque[tuple[list[_Plan], Future | None]] = deque()

    def drain_one() -> None:
        chunk, future = pending.popleft()
        result: _ChunkResult | None = future.result() if future is not None else None
        blob_rows = [
            (p.blob_sha, p.grammar.id, versions[p.grammar.id])
            if p.grammar is not None
            else (p.blob_sha, None, None)
            for p in chunk
        ]
        if result is not None:
            summary.blobs_with_read_problems += result.with_problems
        writer.add(blob_rows, result)

    contents = git.cat_file(clone_dir, [p.blob_sha for p in to_read])
    with tempfile.TemporaryDirectory(prefix="codexray-read-") as scratch, pool:
        writer = _Writer(con, Path(scratch))
        for chunk in _chunks(plans):
            items = []
            for plan in chunk:
                if plan.grammar is None:
                    continue
                item = next(contents)
                if item.object_id != plan.blob_sha or item.kind != "blob" or item.content is None:
                    raise CodeXrayError(f"blob {plan.blob_sha} could not be read from the clone")
                items.append((plan.blob_sha, plan.grammar.id, item.content))
            pending.append((chunk, pool.submit(_read_chunk, items) if items else None))
            while len(pending) > workers * _WINDOW_PER_WORKER:
                drain_one()
        while pending:
            drain_one()
        for _ in contents:  # let cat-file finish and report its exit status
            pass
        writer.flush()
    summary.rows = dict(writer.rows)
    return summary
