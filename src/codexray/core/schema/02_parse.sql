-- Stage 2: Parse (spec.md §6.2, §6.3, §6.6). Lane: parse.
-- Reading is a pure function of file content, so the per-file tables are keyed by
-- blob_sha alone and shared by every snapshot. Linking is per snapshot.

CREATE TABLE IF NOT EXISTS blobs_read (
    blob_sha         VARCHAR NOT NULL PRIMARY KEY,
    grammar          VARCHAR,            -- NULL: no grammar for this extension, history-only facts
    grammar_version  VARCHAR
);

CREATE TABLE IF NOT EXISTS definitions (
    blob_sha    VARCHAR NOT NULL,
    name        VARCHAR NOT NULL,
    kind        VARCHAR NOT NULL,
    start_line  INTEGER NOT NULL,
    end_line    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS imports (
    blob_sha   VARCHAR NOT NULL,
    statement  VARCHAR NOT NULL,
    line       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS names_used (
    blob_sha    VARCHAR NOT NULL,
    name        VARCHAR NOT NULL,
    first_line  INTEGER NOT NULL,
    PRIMARY KEY (blob_sha, name)
);

CREATE TABLE IF NOT EXISTS functions (
    blob_sha         VARCHAR NOT NULL,
    name             VARCHAR NOT NULL,
    start_line       INTEGER NOT NULL,
    end_line         INTEGER NOT NULL,
    length           INTEGER NOT NULL,
    branch_count     INTEGER NOT NULL,
    nesting_depth    INTEGER NOT NULL,
    parameter_count  INTEGER NOT NULL,
    fingerprint      VARCHAR NOT NULL
);

CREATE TABLE IF NOT EXISTS read_problems (
    blob_sha    VARCHAR NOT NULL,
    start_line  INTEGER NOT NULL,
    end_line    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS links (
    repo          VARCHAR NOT NULL,
    snapshot_sha  VARCHAR NOT NULL,
    src_path      VARCHAR NOT NULL,
    dst_path      VARCHAR NOT NULL,
    rule          VARCHAR NOT NULL,   -- import-path | relative | same-folder
    line          INTEGER NOT NULL,   -- the line in src_path that proves the link
    name          VARCHAR             -- the imported or used name, where there is one
);

CREATE TABLE IF NOT EXISTS parse_coverage (
    repo                  VARCHAR NOT NULL,
    snapshot_sha          VARCHAR NOT NULL,
    language              VARCHAR NOT NULL,
    files_read            INTEGER NOT NULL,
    files_with_unread     INTEGER NOT NULL,
    imports_total         INTEGER NOT NULL,
    imports_linked        INTEGER NOT NULL,
    imports_outside       INTEGER NOT NULL,   -- matched a declared dependency
    imports_unexplained   INTEGER NOT NULL,   -- matched neither: the silent-miss count
    PRIMARY KEY (repo, snapshot_sha, language)
);

-- Imports of the language's own library (settings parse.linking.platform_imports): not in
-- the project and not declared, so counted apart from outside and unexplained. Added with
-- ALTER so that run databases created before it get the column too, in the same place.
ALTER TABLE parse_coverage ADD COLUMN IF NOT EXISTS imports_platform INTEGER DEFAULT 0;
