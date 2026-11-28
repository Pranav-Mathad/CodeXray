-- Stage 1: Repository (spec.md §5.8). Lane: repository.
-- One database file belongs to one run, so every row here is history up to that run's
-- END_SHA. Timestamps are UTC, stored without a zone (see core/db.py).

CREATE TABLE IF NOT EXISTS snapshots (
    repo           VARCHAR NOT NULL,
    snapshot_date  DATE    NOT NULL,
    snapshot_sha   VARCHAR NOT NULL,   -- last first-parent commit before 00:00 UTC on the date
    role           VARCHAR NOT NULL,   -- quarter | sponsor_date | end
    file_count     INTEGER,
    line_count     BIGINT,
    PRIMARY KEY (repo, snapshot_date)
);

CREATE TABLE IF NOT EXISTS snapshot_files (
    repo          VARCHAR NOT NULL,
    snapshot_sha  VARCHAR NOT NULL,
    path          VARCHAR NOT NULL,
    blob_sha      VARCHAR NOT NULL,    -- fingerprint of the content; unchanged files are read once
    lines         INTEGER,
    language      VARCHAR,             -- by file extension, from settings/grammars.yaml
    path_class    VARCHAR NOT NULL,    -- production | test | generated | vendored | lockfile | translation | docs | template | asset
    reason        VARCHAR,             -- why the path got its class
    PRIMARY KEY (repo, snapshot_sha, path)
);

CREATE TABLE IF NOT EXISTS commits (
    repo                 VARCHAR NOT NULL,
    sha                  VARCHAR NOT NULL,
    parents              VARCHAR[] NOT NULL,
    committer_date       TIMESTAMP NOT NULL,   -- used for all time windows
    author_date          TIMESTAMP NOT NULL,   -- kept for code age
    author_key           VARCHAR NOT NULL,     -- after .mailmap, lower-casing, noreply collapsing
    files_changed        INTEGER NOT NULL,
    lines_added          BIGINT NOT NULL,
    lines_deleted        BIGINT NOT NULL,
    is_bot               BOOLEAN NOT NULL,
    is_noise             BOOLEAN NOT NULL,
    restructuring_label  VARCHAR,
    ai_label             VARCHAR NOT NULL,     -- ai_attributed | bot_automation | no_ai_signal
    ai_strength          VARCHAR,              -- strong | weak
    ai_evidence          VARCHAR,              -- the text that earned the label
    pr_number            INTEGER,
    PRIMARY KEY (repo, sha)
);

CREATE TABLE IF NOT EXISTS file_changes (
    repo            VARCHAR NOT NULL,
    sha             VARCHAR NOT NULL,
    path            VARCHAR NOT NULL,
    status          VARCHAR NOT NULL,
    old_path        VARCHAR,
    canonical_path  VARCHAR NOT NULL,
    added           BIGINT,
    deleted         BIGINT,
    PRIMARY KEY (repo, sha, path)
);

CREATE TABLE IF NOT EXISTS path_map (
    repo             VARCHAR NOT NULL,
    historical_path  VARCHAR NOT NULL,
    canonical_path   VARCHAR NOT NULL,   -- path at END, or '<deleted>'
    PRIMARY KEY (repo, historical_path)
);

CREATE TABLE IF NOT EXISTS structural_events (
    repo        VARCHAR NOT NULL,
    sha         VARCHAR NOT NULL,
    event_date  DATE    NOT NULL,
    files       INTEGER NOT NULL,
    renames     INTEGER NOT NULL,
    label       VARCHAR NOT NULL,
    subject     VARCHAR NOT NULL,
    PRIMARY KEY (repo, sha)
);

CREATE TABLE IF NOT EXISTS ai_events (
    repo          VARCHAR NOT NULL,
    subject_kind  VARCHAR NOT NULL,   -- commit | file
    subject_id    VARCHAR NOT NULL,   -- commit sha, or path
    sha           VARCHAR NOT NULL,   -- the commit that shows the event (evidence, spec.md §4.4)
    event         VARCHAR NOT NULL,
    tool          VARCHAR,
    strength      VARCHAR,
    event_date    DATE NOT NULL,
    PRIMARY KEY (repo, subject_kind, subject_id, event)
);

CREATE TABLE IF NOT EXISTS monthly_metrics (
    repo              VARCHAR NOT NULL,
    month             DATE    NOT NULL,   -- first day of the month
    changes           INTEGER NOT NULL,
    bot_share         DOUBLE,
    median_size       DOUBLE,
    p90_size          DOUBLE,
    test_lines        BIGINT,
    production_lines  BIGINT,
    ai_share          DOUBLE,
    PRIMARY KEY (repo, month)
);

CREATE TABLE IF NOT EXISTS line_origin (
    repo          VARCHAR NOT NULL,
    snapshot_sha  VARCHAR NOT NULL,
    path          VARCHAR NOT NULL,
    start_line    INTEGER NOT NULL,
    end_line      INTEGER NOT NULL,
    commit_sha    VARCHAR NOT NULL,   -- last change to touch these lines, not always the first author
    era           VARCHAR NOT NULL,   -- before_2025_03 | after_2025_03
    ai_label      VARCHAR NOT NULL,
    PRIMARY KEY (repo, snapshot_sha, path, start_line)
);

CREATE TABLE IF NOT EXISTS prs (
    repo           VARCHAR NOT NULL,
    pr_number      INTEGER NOT NULL,
    title          VARCHAR,
    description    VARCHAR,
    linked_issues  INTEGER[],
    review_count   INTEGER,
    checks         VARCHAR,
    ai_footer      VARCHAR,
    PRIMARY KEY (repo, pr_number)
);
