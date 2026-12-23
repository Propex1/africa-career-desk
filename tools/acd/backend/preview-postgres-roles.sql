-- Apply only on the verified dedicated Neon preview branch, as one transaction.
-- Leave the runtime principals without login access until the reviewed
-- Preview configuration has a secure place for the issued credentials.
DO $acd_preview_role_setup$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR to_regnamespace('acd_preview_identity') IS NULL
    OR to_regnamespace('acd_preview_mail') IS NULL THEN
    RAISE EXCEPTION 'Expected the dedicated ACD preview database and schema';
  END IF;
END
$acd_preview_role_setup$;

SET LOCAL createrole_self_grant = 'set, inherit';

CREATE ROLE acd_preview_identity_login NOLOGIN IN ROLE acd_preview_identity_runtime;
CREATE ROLE acd_preview_candidate_login NOLOGIN IN ROLE acd_candidate_service;
CREATE ROLE acd_preview_lock_login NOLOGIN IN ROLE acd_preview_candidate_lock;

ALTER ROLE acd_preview_identity_login IN DATABASE acd_preview SET search_path TO acd_preview_identity, pg_catalog;
ALTER ROLE acd_preview_candidate_login IN DATABASE acd_preview SET search_path TO pg_catalog;
ALTER ROLE acd_preview_lock_login IN DATABASE acd_preview SET search_path TO pg_catalog;
