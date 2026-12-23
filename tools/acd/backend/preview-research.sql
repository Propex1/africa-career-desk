-- Apply once to the protected test database. No catalogue or candidate write grants.
DO $guard$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR to_regclass('acd_preview_multi_identity.employer_reviewer_binding') IS NULL THEN
    RAISE EXCEPTION 'Expected isolated reviewer database';
  END IF;
END
$guard$;
CREATE TABLE acd.preview_research_batches (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reviewed_on date NOT NULL,
  payload jsonb NOT NULL,
  CHECK (jsonb_typeof(payload->'drafts') = 'array' AND payload->>'day' = to_char(reviewed_on,'YYYY-MM-DD'))
);
REVOKE ALL ON acd.preview_research_batches FROM PUBLIC;
CREATE FUNCTION acd.preview_research_batch(reviewer text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT payload FROM acd.preview_research_batches
  WHERE EXISTS (SELECT FROM acd_preview_multi_identity.employer_reviewer_binding b WHERE b.subject=reviewer)
  ORDER BY reviewed_on DESC, id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION acd.preview_research_batch(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.preview_research_batch(text) TO acd_preview_multi_identity_login;
