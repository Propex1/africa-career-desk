CREATE TABLE acd.sqlite_recovery_archives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  origin text NOT NULL CHECK (btrim(origin) <> ''),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  counts jsonb NOT NULL,
  missing_tables jsonb NOT NULL,
  recovered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (origin, sha256)
);

CREATE TABLE acd.sqlite_recovery_rows (
  archive_id uuid REFERENCES acd.sqlite_recovery_archives(id),
  table_name text,
  row_key text,
  payload jsonb NOT NULL,
  PRIMARY KEY (archive_id, table_name, row_key)
);

CREATE TABLE acd.shadow_cycle_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_commit text NOT NULL,
  projection_date date NOT NULL,
  parent_snapshot_id uuid REFERENCES acd.board_snapshots(id),
  snapshot_id uuid REFERENCES acd.board_snapshots(id),
  outcome text NOT NULL CHECK (outcome IN ('running', 'staged', 'already-selected', 'mismatch', 'failed')),
  issue_code text,
  discrepancies integer CHECK (discrepancies >= 0),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  CHECK ((outcome = 'running') = (finished_at IS NULL))
);
