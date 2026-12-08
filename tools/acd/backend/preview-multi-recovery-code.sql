-- Apply as the dedicated migrator after preview-multi-signup-code.sql.
DO $acd_multi_recovery_code$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR current_setting('server_version_num')::int / 10000 <> 17
    OR to_regclass('acd_preview_multi_identity.multi_account_mail') IS NULL THEN
    RAISE EXCEPTION 'Expected the dedicated ACD multi-account preview schema';
  END IF;
END
$acd_multi_recovery_code$;

ALTER TABLE acd_preview_multi_identity.multi_account_mail
  ADD COLUMN reset_grant_digest text,
  ADD COLUMN reset_grant_expires_at timestamptz,
  DROP CONSTRAINT multi_account_mail_kind_check,
  DROP CONSTRAINT multi_account_mail_verification_digest_check,
  DROP CONSTRAINT multi_account_mail_signup_code_check,
  ADD CONSTRAINT multi_account_mail_kind_check
    CHECK (kind IN ('verification', 'reset', 'signup-code', 'reset-code', 'password-changed')),
  ADD CONSTRAINT multi_account_mail_verification_digest_check
    CHECK ((kind IN ('verification', 'signup-code', 'reset-code')) = (verification_digest IS NOT NULL)),
  ADD CONSTRAINT multi_account_mail_code_state_check
    CHECK ((kind IN ('signup-code', 'reset-code')) = (code_issued_at IS NOT NULL)
      AND (kind = 'signup-code' OR signup_proof_digest IS NULL)
      AND (kind IN ('signup-code', 'reset-code') OR code_attempts = 0)),
  ADD CONSTRAINT multi_account_mail_reset_grant_check
    CHECK ((reset_grant_digest IS NULL) = (reset_grant_expires_at IS NULL)
      AND (reset_grant_digest IS NULL OR (kind = 'reset-code' AND consumed_at IS NOT NULL)));

CREATE INDEX multi_account_mail_latest_reset_code
  ON acd_preview_multi_identity.multi_account_mail (subject, code_issued_at DESC)
  WHERE kind = 'reset-code';
