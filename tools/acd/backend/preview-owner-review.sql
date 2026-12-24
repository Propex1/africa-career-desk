-- Apply once as the preview migrator. Seed the private audit separately.
BEGIN;
-- statement
DO $$ BEGIN
 IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
 THEN RAISE EXCEPTION 'Unexpected database'; END IF;
END $$;
-- statement
CREATE TABLE acd.owner_review_queue (
  job_key text PRIMARY KEY CHECK(job_key ~ '^stock:[a-f0-9]{64}$'),
  item jsonb NOT NULL CHECK(item ? 'id' AND item->>'id'=job_key AND item->>'source' LIKE 'https://%')
);
-- statement
CREATE TABLE acd.owner_review_history (
  job_key text NOT NULL CHECK(length(job_key) BETWEEN 1 AND 200),
  revision text NOT NULL CHECK(revision ~ '^[a-f0-9]{64}$'),
  version integer NOT NULL CHECK(version>0),
  decision text NOT NULL CHECK(decision IN ('Approved','Rejected','Expired','Later')),
  reviewer text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(job_key,version)
);
-- statement
REVOKE ALL ON acd.owner_review_queue,acd.owner_review_history FROM PUBLIC,acd_preview_multi_identity_login;
-- statement
CREATE FUNCTION acd.owner_review_list(actor text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object(
  'queue',(SELECT jsonb_agg(item ORDER BY item->>'group',item->>'company',job_key) FROM acd.owner_review_queue),
  'history',coalesce((SELECT jsonb_object_agg(job_key,jsonb_build_object(
     'revision',revision,'version',version,'decision',decision,'saved',saved_at))
     FROM (SELECT DISTINCT ON (job_key) * FROM acd.owner_review_history ORDER BY job_key,version DESC) recent),'{}'::jsonb))
 WHERE EXISTS(SELECT FROM acd_preview_multi_identity.employer_reviewer_binding WHERE subject=actor)
$$;
-- statement
CREATE FUNCTION acd.owner_review_save(actor text,k text,r text,v integer,d text) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 INSERT INTO acd.owner_review_history(job_key,revision,version,decision,reviewer)
 SELECT k,r,v+1,d,actor
 WHERE EXISTS(SELECT FROM acd_preview_multi_identity.employer_reviewer_binding WHERE subject=actor)
 AND v=coalesce((SELECT max(version) FROM acd.owner_review_history WHERE job_key=k),0)
 AND (k LIKE 'board:%' OR EXISTS(SELECT FROM acd.owner_review_queue WHERE job_key=k))
 ON CONFLICT DO NOTHING RETURNING version
$$;
-- statement
REVOKE ALL ON FUNCTION acd.owner_review_list(text),acd.owner_review_save(text,text,text,integer,text) FROM PUBLIC;
-- statement
GRANT EXECUTE ON FUNCTION acd.owner_review_list(text),acd.owner_review_save(text,text,text,integer,text) TO acd_preview_multi_identity_login;
-- statement
COMMIT;
