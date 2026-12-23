CREATE TABLE acd.daily_shadow_morning_checks (
  day date NOT NULL,
  case_id text NOT NULL,
  check_key text NOT NULL CHECK (length(btrim(check_key)) BETWEEN 1 AND 500),
  checked_at timestamptz NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('verified', 'failed', 'unknown', 'conflicting', 'closed', 'expired')),
  requires_current_review boolean NOT NULL,
  attestation jsonb NOT NULL CHECK (jsonb_typeof(attestation) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (day, case_id, check_key),
  FOREIGN KEY (day, case_id) REFERENCES acd.daily_shadow_items(day, case_id)
);

CREATE INDEX daily_shadow_morning_check_order ON acd.daily_shadow_morning_checks
  (day, case_id, checked_at DESC, (outcome <> 'verified') DESC, check_key DESC);

REVOKE ALL ON acd.daily_shadow_morning_checks FROM PUBLIC;
