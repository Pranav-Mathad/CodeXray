-- Stage 5: Analyze (spec.md §9). Lane: analyze.
-- The rules themselves live in decisions.yaml; these tables hold what checking them found.

CREATE TABLE IF NOT EXISTS decision_checks (
    repo                 VARCHAR NOT NULL,
    snapshot_sha         VARCHAR NOT NULL,
    decision_id          VARCHAR NOT NULL,
    opportunities        INTEGER NOT NULL,
    exceptions           INTEGER NOT NULL,
    conformance          DOUBLE  NOT NULL,   -- 1 - exceptions / opportunities
    exceptions_per_kloc  DOUBLE  NOT NULL,
    modules_covered      INTEGER NOT NULL,
    status               VARCHAR NOT NULL,   -- broken | slipping | spreading | holding | mostly_holding
    PRIMARY KEY (repo, snapshot_sha, decision_id)
);

CREATE TABLE IF NOT EXISTS candidate_findings (
    repo          VARCHAR NOT NULL,
    snapshot_sha  VARCHAR NOT NULL,
    finding_id    VARCHAR NOT NULL,   -- repo, type and sorted targets; no commit
    type          VARCHAR NOT NULL,
    decision_id   VARCHAR,
    targets       JSON NOT NULL,
    facts         JSON NOT NULL,
    evidence      JSON NOT NULL,      -- evidence records, spec.md §4.4
    PRIMARY KEY (repo, snapshot_sha, finding_id)
);

CREATE TABLE IF NOT EXISTS yardsticks (
    repo          VARCHAR NOT NULL,
    snapshot_sha  VARCHAR NOT NULL,
    name          VARCHAR NOT NULL,   -- against_grain_share | two_way_module_pairs | ...
    value         DOUBLE  NOT NULL,
    PRIMARY KEY (repo, snapshot_sha, name)
);

CREATE TABLE IF NOT EXISTS module_order (
    repo          VARCHAR NOT NULL,
    snapshot_sha  VARCHAR NOT NULL,
    position      INTEGER NOT NULL,   -- 0 is the front: users first, foundations last (§9.5)
    module_id     VARCHAR NOT NULL,
    PRIMARY KEY (repo, snapshot_sha, position)
);

-- Emerging hotspots (spec.md §12.2), per snapshot: the report's `ReportFile.hotspots`.
CREATE TABLE IF NOT EXISTS hotspots (
    repo          VARCHAR NOT NULL,
    snapshot_sha  VARCHAR NOT NULL,
    node_id       VARCHAR NOT NULL,   -- F:<canonical path>
    path          VARCHAR NOT NULL,
    recent        INTEGER NOT NULL,   -- changes in the last recent_months
    prior         DOUBLE  NOT NULL,   -- expected changes in a window of the same length
    z             DOUBLE  NOT NULL,   -- (recent - prior) / sqrt(prior + 1), rounded to 2 places
    PRIMARY KEY (repo, snapshot_sha, node_id)
);
