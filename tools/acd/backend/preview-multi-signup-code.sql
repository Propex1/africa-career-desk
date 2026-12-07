-- Apply in one transaction after preview-multi-identity.sql on the isolated Preview database.
DO $acd_multi_signup_code$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR current_setting('server_version_num')::int / 10000 <> 17
    OR to_regclass('acd_preview_multi_identity.multi_account_mail') IS NULL THEN
    RAISE EXCEPTION 'Expected the dedicated ACD multi-account preview schema';
  END IF;
END
$acd_multi_signup_code$;

ALTER TABLE acd_preview_multi_identity.multi_account_mail
  ADD COLUMN code_issued_at timestamptz,
  ADD COLUMN signup_proof_digest text,
  ADD COLUMN code_attempts smallint NOT NULL DEFAULT 0 CHECK (code_attempts BETWEEN 0 AND 5),
  DROP CONSTRAINT multi_account_mail_kind_check,
  DROP CONSTRAINT multi_account_mail_check,
  ADD CONSTRAINT multi_account_mail_kind_check CHECK (kind IN ('verification', 'reset', 'signup-code')),
  ADD CONSTRAINT multi_account_mail_verification_digest_check
    CHECK ((kind IN ('verification', 'signup-code')) = (verification_digest IS NOT NULL)),
  ADD CONSTRAINT multi_account_mail_signup_code_check
    CHECK ((kind = 'signup-code') = (code_issued_at IS NOT NULL)
      AND (kind = 'signup-code' OR (signup_proof_digest IS NULL AND code_attempts = 0)));

CREATE INDEX multi_account_mail_latest_signup_code
  ON acd_preview_multi_identity.multi_account_mail (subject, code_issued_at DESC)
  WHERE kind = 'signup-code';
