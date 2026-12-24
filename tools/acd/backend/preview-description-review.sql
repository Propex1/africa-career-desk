-- One finite, preview-only editorial queue. Apply once, after preview-candidate-catalogue.sql.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR (SELECT max(id) FROM acd.preview_research_batches) IS DISTINCT FROM 10
    OR NOT EXISTS (SELECT FROM acd.preview_research_batches WHERE id=10
       AND md5(payload::text)='eb09301f966ec8a861e927b6e778488f')
  THEN RAISE EXCEPTION 'Unexpected preview baseline'; END IF;
END $$;
-- statement
CREATE TABLE acd.preview_description_work (
  slot integer PRIMARY KEY,
  source_url text NOT NULL UNIQUE,
  employer text NOT NULL,
  title text NOT NULL,
  location text NOT NULL,
  deadline text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','verified','limited','blocked','unavailable')),
  evidence jsonb, replacement jsonb, saved_at timestamptz, applied_in bigint
);
-- statement
INSERT INTO acd.preview_description_work(slot,source_url,employer,title,location,deadline)
SELECT i-1,d->>'url',d->>'company',d->>'title',d->>'location',d->>'deadline'
FROM acd.preview_research_batches b, jsonb_array_elements(b.payload->'drafts') WITH ORDINALITY a(d,i)
WHERE b.id=10 AND NOT (b.payload->'sourceChecks' ? (d->>'url'));
-- statement
CREATE TABLE acd.preview_description_versions (
  batch_id bigint PRIMARY KEY REFERENCES acd.preview_research_batches(id),
  fingerprint text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now()
);
-- statement
INSERT INTO acd.preview_description_versions(batch_id,fingerprint)
VALUES(10,'eb09301f966ec8a861e927b6e778488f');
-- statement
REVOKE ALL ON acd.preview_description_work, acd.preview_description_versions FROM PUBLIC, acd_preview_candidate_login;
-- statement
CREATE OR REPLACE FUNCTION acd.preview_description_save(item jsonb) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  task acd.preview_description_work%ROWTYPE;
  original jsonb; revised jsonb; board jsonb; k text; v jsonb;
  result text := item->>'status';
  audit_record jsonb := item->'evidence';
BEGIN
  SELECT * INTO STRICT task FROM acd.preview_description_work
  WHERE slot=(item->>'slot')::integer AND source_url=item->>'url' FOR UPDATE;
  IF task.state NOT IN ('pending','blocked') THEN RETURN 'already saved'; END IF;
  IF result IS NULL OR result NOT IN ('verified','limited','blocked','unavailable')
    OR jsonb_typeof(audit_record) IS DISTINCT FROM 'object'
    OR coalesce(audit_record->>'url','') !~ '^https://[^[:space:]]+$'
    OR length(trim(coalesce(audit_record->>'finding',''))) < 15
    OR octet_length(audit_record::text)>6500
  THEN RAISE EXCEPTION 'Provide exact source URL and findings'; END IF;
  SELECT payload->'drafts'->task.slot INTO STRICT original FROM acd.preview_research_batches
  WHERE id=10 AND md5(payload::text)='eb09301f966ec8a861e927b6e778488f';
  IF original->>'url' IS DISTINCT FROM task.source_url THEN RAISE EXCEPTION 'Source mismatch'; END IF;
  IF result IN ('verified','limited') OR (result='blocked' AND task.slot IN (97,98,99)
      AND audit_record->>'archivedDate'='2026-12-23' AND audit_record->>'archiveDigest' ~ '^[0-9a-f]{64}$') THEN
    FOREACH k IN ARRAY ARRAY['summary','aboutRole','notes','experience'] LOOP
      IF k='experience' AND NOT item ? k THEN CONTINUE; END IF;
      IF jsonb_typeof(item->k) IS DISTINCT FROM 'string' OR length(trim(item->>k)) NOT BETWEEN 1 AND 600
        OR (item->>k) ~* '(…|[.][.][.]$|\m(TODO|TBC|lorem ipsum)\M)'
      THEN RAISE EXCEPTION 'Invalid %',k; END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['responsibilities','requirements'] LOOP
      v:=item->k;
      IF jsonb_typeof(v) IS DISTINCT FROM 'array' OR jsonb_array_length(v) NOT BETWEEN 1 AND 14
        OR EXISTS (SELECT FROM jsonb_array_elements(v) e WHERE jsonb_typeof(e)<>'string'
          OR length(trim(e#>>'{}')) NOT BETWEEN 1 AND 600 OR (e#>>'{}') ~* '(…|[.][.][.]$|\m(TODO|TBC|lorem ipsum)\M)')
        OR (SELECT count(DISTINCT lower(trim(t))) FROM jsonb_array_elements_text(v) t)<>jsonb_array_length(v)
      THEN RAISE EXCEPTION 'Invalid %',k; END IF;
    END LOOP;
    IF lower(trim(item->>'summary'))=lower(trim(item->>'aboutRole')) OR octet_length(item::text)-octet_length(audit_record::text)>4600
    THEN RAISE EXCEPTION 'Repeated or oversized copy'; END IF;
    IF result='limited' AND length(trim(coalesce(audit_record->>'exception','')))<12
    THEN RAISE EXCEPTION 'Document the source limitation'; END IF;
    IF result='verified' AND (
      cardinality(regexp_split_to_array(trim(item->>'summary'),'[[:space:]]+')) NOT BETWEEN 35 AND 65
      OR cardinality(regexp_split_to_array(trim(item->>'aboutRole'),'[[:space:]]+')) NOT BETWEEN 50 AND 110
      OR jsonb_array_length(item->'responsibilities') NOT BETWEEN 5 AND 7
      OR jsonb_array_length(item->'requirements')<4)
    THEN RAISE EXCEPTION 'Check ACD1 targets or document a genuine source limitation'; END IF;
    board:=(original->'board')||jsonb_strip_nulls(jsonb_build_object(
      'aboutRole',item->'aboutRole','responsibilities',item->'responsibilities','requirements',item->'requirements',
      'notes',item->'notes','experienceDisplay',item->'experience'));
    revised:=original||jsonb_build_object('summary',item->'summary','board',board);
    -- These corrections are specific to the frozen source identities above.
    IF task.slot IN (19,20) THEN revised:=revised||'{"company":"ARM Holdings"}'::jsonb; END IF;
    IF task.slot=21 THEN revised:=revised||'{"company":"ARM Trustees"}'::jsonb; END IF;
    IF task.slot=26 THEN revised:=revised||'{"title":"Director(a) de Mercados Financeiros e Tesouraria"}'::jsonb; END IF;
    IF task.slot=73 THEN
      revised:=revised||'{"location":"Lagos, Nigeria"}'::jsonb;
      revised:=jsonb_set(revised,'{board,locations}','[{"scope":"city","city":"Lagos","country":"Nigeria"}]'::jsonb);
    END IF;
    IF task.slot=84 THEN
      revised:=jsonb_set(revised,'{location}',to_jsonb('Remote · UTC−1 to UTC+3'::text));
      revised:=jsonb_set(revised #- '{board,region}','{board,locations}',
        '[{"scope":"city","city":"Nairobi","country":"Kenya"},{"scope":"city","city":"Cape Town","country":"South Africa"},
          {"scope":"city","city":"Lagos","country":"Nigeria"},{"scope":"city","city":"Kampala","country":"Uganda"},
          {"scope":"city","city":"Accra","country":"Ghana"},{"scope":"city","city":"Johannesburg","country":"South Africa"}]'::jsonb);
    END IF;
    IF task.slot=85 THEN
      revised:=revised||'{"location":"Nairobi, Kenya"}'::jsonb;
      revised:=jsonb_set(revised,'{board,locations}','[{"scope":"city","city":"Nairobi","country":"Kenya"}]'::jsonb);
    END IF;
    IF task.slot=89 THEN
      revised:=revised||'{"location":"Casablanca-Settat region, Morocco"}'::jsonb;
      revised:=jsonb_set(revised,'{board,locations}','[{"scope":"country","country":"Morocco"}]'::jsonb);
    END IF;
    IF result='blocked' THEN
      revised:=jsonb_set(revised,'{board,recheck}', 'true'::jsonb);
    END IF;
    IF task.slot=99 THEN
      revised:=revised||'{"location":"Nairobi, Kenya"}'::jsonb;
      revised:=jsonb_set(revised,'{board,locations}','[{"scope":"city","city":"Nairobi","country":"Kenya"}]'::jsonb);
    END IF;
    IF task.slot=100 THEN revised:=revised||'{"company":"Stanbic IBTC"}'::jsonb; END IF;
    IF task.slot=101 THEN revised:=revised||'{"company":"Standard Bank Group"}'::jsonb; END IF;
    IF task.slot=102 THEN revised:=revised||'{"location":"Africa · Country unconfirmed"}'::jsonb; END IF;
    -- These eight source pages label the dates as start dates, not deadlines.
    IF task.slot BETWEEN 88 AND 95 THEN revised:=revised||'{"deadline":""}'::jsonb; END IF;
  ELSIF result='unavailable' THEN
    revised:=original||'{"applicationUnavailable":true}'::jsonb;
    revised:=jsonb_set(revised,'{board,notes}',to_jsonb('The original application route is unavailable. Check the employer’s careers page for updates.'::text));
  END IF;
  IF result='blocked' AND revised IS NULL AND task.applied_in IS NOT NULL THEN RETURN 'still blocked'; END IF;
  IF result<>'blocked' AND revised IS NOT NULL AND (clock_timestamp() AT TIME ZONE 'Europe/Zurich')::date=DATE '2026-12-24' THEN
    revised:=revised||'{"checkedDay":"2026-12-24"}'::jsonb;
  END IF;
  UPDATE acd.preview_description_work SET state=result, replacement=revised, saved_at=clock_timestamp(), applied_in=NULL,
    evidence=audit_record WHERE slot=task.slot;
  RETURN result;
END $$;
-- statement
REVOKE ALL ON FUNCTION acd.preview_description_save(jsonb) FROM PUBLIC;
-- statement
CREATE FUNCTION acd.preview_description_checkpoint() RETURNS bigint
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE prior bigint; next_id bigint; copy jsonb; stamp date;
BEGIN
  LOCK TABLE acd.preview_description_work IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE acd.preview_research_batches IN SHARE ROW EXCLUSIVE MODE;
  SELECT b.id,b.payload,b.reviewed_on INTO STRICT prior,copy,stamp
  FROM acd.preview_research_batches b JOIN acd.preview_description_versions r
    ON b.id=r.batch_id AND md5(b.payload::text)=r.fingerprint
  WHERE b.id=(SELECT max(id) FROM acd.preview_research_batches);
  IF NOT EXISTS(SELECT FROM acd.preview_description_work WHERE replacement IS NOT NULL AND applied_in IS NULL)
    THEN RETURN prior; END IF;
  copy:=jsonb_set(copy,'{drafts}',(SELECT jsonb_agg(coalesce(w.replacement,d) ORDER BY i)
    FROM jsonb_array_elements(copy->'drafts') WITH ORDINALITY a(d,i)
    LEFT JOIN acd.preview_description_work w ON w.slot=i-1 AND w.source_url=d->>'url' AND w.applied_in IS NULL));
  IF jsonb_array_length(copy->'drafts')<>104 OR octet_length(copy::text)>580000 THEN
    RAISE EXCEPTION 'Invalid board size'; END IF;
  INSERT INTO acd.preview_research_batches(reviewed_on,payload) VALUES(stamp,copy) RETURNING id INTO next_id;
  INSERT INTO acd.preview_description_versions(batch_id,fingerprint) VALUES(next_id,md5(copy::text));
  UPDATE acd.preview_description_work SET applied_in=next_id WHERE replacement IS NOT NULL AND applied_in IS NULL;
  RETURN next_id;
END $$;
-- statement
REVOKE ALL ON FUNCTION acd.preview_description_checkpoint() FROM PUBLIC;
-- statement
CREATE OR REPLACE VIEW acd.preview_candidate_catalogue_v1 WITH (security_barrier=true) AS
SELECT jsonb_build_object(
  'day', to_char(b.reviewed_on,'YYYY-MM-DD'),
  'total', jsonb_array_length(b.payload->'drafts'),
  'held', 0, 'pending', 0, 'existing', 0,
  'drafts', (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'company', d->'company', 'title', d->'title', 'location', d->'location',
    'url', d->'url', 'area', d->'area', 'sub', d->'sub', 'summary', d->'summary',
    'method', d->'method', 'deadline', d->'deadline', 'checkedDay', d->'checkedDay',
    'sharedListingWith', d->'sharedListingWith',
    'applicationUnavailable', d->'applicationUnavailable',
    'board', jsonb_build_object(
      'jobFunction', d#>'{board,jobFunction}', 'locations', d#>'{board,locations}',
      'recheck', d#>'{board,recheck}',
      'experienceDisplay', d#>'{board,experienceDisplay}',
      'responsibilities', d#>'{board,responsibilities}', 'requirements', d#>'{board,requirements}',
      'aboutRole', d#>'{board,aboutRole}', 'region', d#>'{board,region}', 'notes', d#>'{board,notes}'
    ))) ORDER BY i)
    FROM jsonb_array_elements(b.payload->'drafts') WITH ORDINALITY AS item(d,i))
) AS payload
FROM acd.preview_research_batches b
JOIN acd.preview_description_versions v ON b.id=v.batch_id AND v.fingerprint=md5(b.payload::text)
WHERE current_database()='acd_preview' AND b.id=(SELECT max(batch_id) FROM acd.preview_description_versions);
-- statement
DO $$ BEGIN
  IF (SELECT count(*) FROM acd.preview_description_work)<>85
    OR (SELECT count(DISTINCT employer) FROM acd.preview_description_work)<>26
    OR (SELECT jsonb_array_length(payload->'drafts') FROM acd.preview_candidate_catalogue_v1) IS DISTINCT FROM 104
    OR has_table_privilege('acd_preview_candidate_login','acd.preview_description_work','select')
  THEN RAISE EXCEPTION 'Invalid worklist or preview permissions'; END IF;
END $$;
COMMIT;
