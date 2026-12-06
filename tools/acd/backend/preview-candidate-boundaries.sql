-- Apply on the dedicated synthetic review database, after the ACD migrations.
-- The migration administrator owns the schemas. Runtime logins only inherit grants.
CREATE ROLE acd_preview_identity_runtime NOLOGIN;
CREATE ROLE acd_preview_outbox_operator NOLOGIN;
CREATE ROLE acd_preview_candidate_lock NOLOGIN;

CREATE SCHEMA acd_preview_identity;
CREATE SCHEMA acd_preview_mail;
REVOKE ALL ON SCHEMA acd_preview_identity, acd_preview_mail FROM PUBLIC;

GRANT USAGE ON SCHEMA acd_preview_identity TO acd_preview_identity_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA acd_preview_identity
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO acd_preview_identity_runtime;

CREATE TABLE acd_preview_mail.auth_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  kind text NOT NULL CHECK (kind IN ('verification', 'reset', 'email-change')),
  recipient text NOT NULL CHECK (length(recipient) <= 254 AND recipient ~* '^[^@[:space:]]+@([a-z0-9-]+\.)+invalid$'),
  entry_url text NOT NULL CHECK (length(entry_url) <= 3000 AND entry_url LIKE 'https://%')
);

CREATE VIEW acd_preview_mail.current_auth_outbox WITH (security_barrier = true) AS
  SELECT id, created_at, kind, recipient, entry_url
  FROM acd_preview_mail.auth_outbox
  WHERE created_at > statement_timestamp() - interval '15 minutes';

-- The existing alert ledger is already idempotent and contains no email address.
CREATE VIEW acd_preview_mail.simulated_alert_outbox WITH (security_barrier = true) AS
  SELECT b.id AS receipt_id, b.cadence, b.window_start, b.simulated_at, i.opportunity_id
  FROM acd.candidate_alert_batches b
  JOIN acd.candidate_alert_items i ON i.candidate_id = b.candidate_id AND i.batch_id = b.id;

CREATE FUNCTION acd_preview_mail.purge_expired()
RETURNS bigint LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  WITH removed AS (
    DELETE FROM acd_preview_mail.auth_outbox
    WHERE created_at <= statement_timestamp() - interval '15 minutes'
    RETURNING 1
  ) SELECT count(*) FROM removed
$$;

REVOKE ALL ON FUNCTION acd_preview_mail.purge_expired() FROM PUBLIC;
GRANT USAGE ON SCHEMA acd_preview_mail TO acd_preview_identity_runtime, acd_preview_outbox_operator;
GRANT INSERT (kind, recipient, entry_url) ON acd_preview_mail.auth_outbox TO acd_preview_identity_runtime;
GRANT SELECT ON acd_preview_mail.current_auth_outbox, acd_preview_mail.simulated_alert_outbox TO acd_preview_outbox_operator;
GRANT EXECUTE ON FUNCTION acd_preview_mail.purge_expired() TO acd_preview_outbox_operator;
