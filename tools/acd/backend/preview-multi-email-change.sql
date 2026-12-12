-- Apply as one transaction using the dedicated preview migrator.
DO $acd_email_change$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR current_setting('server_version_num')::int / 10000 <> 17
    OR to_regclass('acd_preview_multi_identity.multi_account_mail') IS NULL
    OR to_regclass('acd.candidate_accounts') IS NULL THEN
    RAISE EXCEPTION 'Expected the isolated ACD multi-account preview database';
  END IF;
END
$acd_email_change$;

SET LOCAL search_path = acd_preview_multi_identity, pg_catalog;

CREATE TABLE email_change (
  subject text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES "session"(id) ON DELETE CASCADE,
  id uuid NOT NULL UNIQUE,
  current_address_digest text NOT NULL,
  proposed_address bytea NOT NULL,
  credential_digest text NOT NULL,
  phase text NOT NULL CHECK (phase IN ('current', 'new')),
  issued_codes text[] NOT NULL,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  code_issued_at timestamptz NOT NULL,
  code_expires_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX email_change_expires_at ON email_change (expires_at);
CREATE INDEX email_change_session_id ON email_change (session_id);

CREATE TABLE email_change_audit (
  subject_digest text NOT NULL,
  event text NOT NULL CHECK (event IN ('started', 'current-confirmed', 'completed', 'cancelled', 'attempt-limit')),
  occurred_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX email_change_audit_occurred_at ON email_change_audit (occurred_at);

-- A verified mailbox could identify the existing reviewer at rollout. From then
-- on, only that immutable subject has reviewer access, even if the address changes.
CREATE TABLE employer_reviewer_binding (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  eligible_before timestamptz NOT NULL DEFAULT statement_timestamp(),
  subject text
);
INSERT INTO employer_reviewer_binding DEFAULT VALUES;

CREATE FUNCTION pin_employer_reviewer(configured_email text)
RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  UPDATE acd_preview_multi_identity.employer_reviewer_binding b SET subject = u.id
  FROM acd_preview_multi_identity."user" u
  WHERE b.subject IS NULL AND u.email = configured_email AND u."emailVerified"
    AND u."createdAt" <= b.eligible_before AND u."updatedAt" <= b.eligible_before
$$;
REVOKE EXECUTE ON FUNCTION pin_employer_reviewer(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pin_employer_reviewer(text) TO acd_preview_multi_identity_runtime;

ALTER TABLE multi_account_mail DROP CONSTRAINT multi_account_mail_kind_check,
  ADD CONSTRAINT multi_account_mail_kind_check
    CHECK (kind IN ('verification', 'reset', 'signup-code', 'reset-code', 'password-changed', 'email-changed'));

CREATE FUNCTION sync_changed_candidate_email(
  target_subject text, target_key text, authenticated_at timestamptz
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  verified_address text;
BEGIN
  IF NOT acd.candidate_privacy_ready() OR target_key !~ '^[0-9a-f]{64}$'
    OR authenticated_at IS NULL OR authenticated_at > statement_timestamp() THEN
    RETURN false;
  END IF;
  SELECT email INTO verified_address FROM acd_preview_multi_identity."user"
    WHERE id = target_subject AND "emailVerified";
  IF verified_address IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('acd-candidate:' || target_key, 0));
  UPDATE acd.candidate_accounts SET contact_email = verified_address
  WHERE identity_key = target_key AND identity_since <= authenticated_at
    AND NOT onboarding_about_pending
    AND acd.candidate_identity_is_current(target_key, authenticated_at);
  RETURN FOUND;
END
$$;
REVOKE EXECUTE ON FUNCTION sync_changed_candidate_email(text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sync_changed_candidate_email(text, text, timestamptz) TO acd_preview_multi_identity_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON email_change TO acd_preview_multi_identity_runtime;
GRANT SELECT, INSERT, DELETE ON email_change_audit TO acd_preview_multi_identity_runtime;
GRANT SELECT (subject) ON employer_reviewer_binding TO acd_preview_multi_identity_runtime;
