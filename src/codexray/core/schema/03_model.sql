-- Stage 3: Model (spec.md §7.1). Lane: model.
-- Node IDs are stable across snapshots: F:<canonical path>, M:<module name>, and the
-- file ID plus the name for classes and functions.

CREATE TABLE IF NOT EXISTS nodes (
    repo          VARCHAR NOT NULL,
    snapshot_sha  VARCHAR NOT NULL,
    id            VARCHAR NOT NULL,
    parent_id     VARCHAR,
    level         VARCHAR NOT NULL,   -- repo | area | module | folder | file | class | function
    path          VARCHAR NOT NULL,
    kind          VARCHAR NOT NULL,   -- production | test | generated
    start_line    INTEGER,
    end_line      INTEGER,
    loc           INTEGER NOT NULL,
    PRIMARY KEY (repo, snapshot_sha, id)
);

CREATE TABLE IF NOT EXISTS edges (
    repo          VARCHAR NOT NULL,
    snapshot_sha  VARCHAR NOT NULL,
    id            VARCHAR NOT NULL,
    src           VARCHAR NOT NULL,
    dst           VARCHAR NOT NULL,
    kind          VARCHAR NOT NULL,   -- uses | extends | calls | changes_with
    how           VARCHAR NOT NULL,   -- import-path | relative | same-folder | declared-type | history
    count         INTEGER NOT NULL,
    refs          JSON    NOT NULL,   -- up to 50 evidence records, sorted
    PRIMARY KEY (repo, snapshot_sha, id)
);
