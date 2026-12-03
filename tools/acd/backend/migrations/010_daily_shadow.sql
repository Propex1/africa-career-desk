CREATE TABLE acd.daily_shadow_runs (
  day date PRIMARY KEY,
  input_hash text NOT NULL,
  policy_version text,
  source_checks jsonb NOT NULL,
  state text NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'complete', 'aborted')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  abort_reason text,
  CHECK ((state = 'running') = (finished_at IS NULL)),
  CHECK ((state = 'aborted') = (abort_reason IS NOT NULL))
);

CREATE TABLE acd.daily_shadow_items (
  day date NOT NULL REFERENCES acd.daily_shadow_runs(day),
  case_id text NOT NULL CHECK (case_id LIKE 'discovery:%'),
  discovery_id uuid GENERATED ALWAYS AS (substring(case_id from 11)::uuid) STORED,
  revision_id uuid NOT NULL,
  checked_at timestamptz NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('accepted', 'excluded', 'review', 'blocked')),
  reason text NOT NULL,
  inference_status text NOT NULL,
  proposal_id uuid,
  proposal_set_revision text,
  identity_keys text[] NOT NULL,
  PRIMARY KEY (day, case_id),
  FOREIGN KEY (discovery_id, revision_id) REFERENCES acd.editorial_discovery_revisions(discovery_id, id),
  FOREIGN KEY (case_id, proposal_id) REFERENCES acd.editorial_proposals(case_id, id),
  CHECK (outcome NOT IN ('accepted', 'excluded') OR proposal_id IS NOT NULL)
);

CREATE INDEX daily_shadow_item_identity_keys ON acd.daily_shadow_items USING gin (identity_keys);

-- A pause survives process restart. Retain both the pause and an explicit resume reason.
CREATE TABLE acd.daily_shadow_inference_control (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  paused boolean NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON acd.daily_shadow_runs, acd.daily_shadow_items, acd.daily_shadow_inference_control FROM PUBLIC;
