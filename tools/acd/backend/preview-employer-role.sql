-- The deployment and its single synthetic reviewer binding require separate release verification.
DO $acd_preview_employer_setup$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR to_regprocedure('acd.submit_employer_enquiry(uuid,text,text,text,text,text,text)') IS NULL
    OR to_regnamespace('acd_preview_identity') IS NULL THEN
    RAISE EXCEPTION 'Expected the dedicated ACD preview database and structured intake function';
  END IF;
END
$acd_preview_employer_setup$;

CREATE ROLE acd_preview_employer_login NOLOGIN;
GRANT USAGE ON SCHEMA acd TO acd_preview_employer_login;
GRANT EXECUTE ON FUNCTION acd.submit_employer_enquiry(uuid, text, text, text, text, text, text)
  TO acd_preview_employer_login;
ALTER ROLE acd_preview_employer_login IN DATABASE acd_preview SET search_path TO pg_catalog;
