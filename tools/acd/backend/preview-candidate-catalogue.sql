-- Candidate fields from one frozen ACD2 test batch. Future imports require a separate release.
BEGIN;
DO $$ BEGIN IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator' THEN RAISE EXCEPTION 'Requires isolated preview'; END IF; END $$;
CREATE VIEW acd.preview_candidate_catalogue_v1 WITH (security_barrier=true) AS
SELECT jsonb_build_object(
  'day', to_char(b.reviewed_on,'YYYY-MM-DD'),
  'total', jsonb_array_length(b.payload->'drafts'),
  'held', 0, 'pending', 0, 'existing', 0,
  'drafts', (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'company', d->'company', 'title', d->'title', 'location', d->'location',
    'url', d->'url', 'area', d->'area', 'sub', d->'sub', 'summary', d->'summary',
    'method', d->'method', 'deadline', d->'deadline', 'checkedDay', d->'checkedDay',
    'sharedListingWith', d->'sharedListingWith',
    'board', jsonb_build_object(
      'jobFunction', d#>'{board,jobFunction}', 'locations', d#>'{board,locations}',
      'responsibilities', d#>'{board,responsibilities}', 'requirements', d#>'{board,requirements}',
      'aboutRole', d#>'{board,aboutRole}', 'region', d#>'{board,region}', 'notes', d#>'{board,notes}'
    ))) ORDER BY i)
    FROM jsonb_array_elements(b.payload->'drafts') WITH ORDINALITY AS item(d,i))
) AS payload
FROM acd.preview_research_batches b
WHERE current_database()='acd_preview' AND b.id=9 AND b.reviewed_on=DATE '2026-12-24'
  AND md5(b.payload::text)='83da662418ba86353481e6f561956b3f';
REVOKE ALL ON acd.preview_candidate_catalogue_v1 FROM PUBLIC;
GRANT SELECT ON acd.preview_candidate_catalogue_v1 TO acd_preview_candidate_login;
COMMIT;
