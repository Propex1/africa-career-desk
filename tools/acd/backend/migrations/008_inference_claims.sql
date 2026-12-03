CREATE TABLE acd.editorial_inference_claims (
  actor_id text NOT NULL,
  inference_key text NOT NULL CHECK (inference_key ~ '^[0-9a-f]{64}$'),
  case_id text NOT NULL,
  source_revision text NOT NULL,
  evidence_revision text NOT NULL,
  claim_token uuid NOT NULL DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'in-progress' CHECK (status IN ('in-progress', 'completed', 'held')),
  proposal_id uuid REFERENCES acd.editorial_proposals(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  PRIMARY KEY (actor_id, inference_key),
  CHECK ((status = 'completed') = (proposal_id IS NOT NULL)),
  CHECK ((status = 'in-progress') = (finished_at IS NULL))
);

CREATE FUNCTION acd.claim_editorial_inference(
  subject text, source_token text, evidence_token text, inference_key text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor text := acd.editorial_actor(false);
  existing acd.editorial_inference_claims%ROWTYPE;
  current_case acd.editorial_current%ROWTYPE;
  token uuid;
BEGIN
  IF inference_key IS NULL OR inference_key !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid inference key' USING ERRCODE = '22023';
  END IF;

  PERFORM acd.lock_editorial_case(subject);
  SELECT * INTO current_case FROM acd.editorial_current c WHERE c.id = subject;
  IF NOT FOUND OR current_case.source_revision IS DISTINCT FROM source_token
    OR current_case.evidence_revision IS DISTINCT FROM evidence_token THEN
    RAISE EXCEPTION 'Stale classification packet' USING ERRCODE = '40001';
  END IF;
  IF current_case.payload->>'boardSection' IS DISTINCT FROM 'Jobs'
    OR current_case.payload->>'availability' IN ('withdrawn', 'duplicate')
    OR current_case.payload->>'publicationStatus' = 'removed'
    OR current_case.payload->>'lifecycleStatus' = 'closed'
    OR (current_case.payload->>'deadlineDate' ~ '^\d{4}-\d{2}-\d{2}$'
      AND current_case.payload->>'deadlineDate' < to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'not-current-individual-vacancy');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(current_case.input#>'{evidence,responsibilities}') duty
    WHERE duty ~ '[^[:space:]]'
  ) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'missing-duty-evidence');
  END IF;

  INSERT INTO acd.editorial_inference_claims (actor_id, inference_key, case_id, source_revision, evidence_revision)
  VALUES (actor, inference_key, subject, source_token, evidence_token)
  ON CONFLICT ON CONSTRAINT editorial_inference_claims_pkey DO NOTHING
  RETURNING claim_token INTO token;
  IF FOUND THEN RETURN jsonb_build_object('status', 'claimed', 'claimToken', token); END IF;

  SELECT * INTO existing FROM acd.editorial_inference_claims c
  WHERE c.actor_id = actor AND c.inference_key = claim_editorial_inference.inference_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'Retry editorial inference claim' USING ERRCODE = '40001'; END IF;
  IF (existing.case_id, existing.source_revision, existing.evidence_revision)
      IS DISTINCT FROM (subject, source_token, evidence_token) THEN
    RAISE EXCEPTION 'Inference key belongs to a different packet' USING ERRCODE = '23505';
  END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object(
    'status', CASE WHEN existing.status = 'completed' THEN 'reused' ELSE existing.status END,
    'proposalId', existing.proposal_id
  ));
END;
$$;

CREATE FUNCTION acd.finish_editorial_inference(inference_key text, token uuid, envelope jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor text := acd.editorial_actor(false);
  claim acd.editorial_inference_claims%ROWTYPE;
  subject text;
  saved uuid;
BEGIN
  SELECT c.case_id INTO subject FROM acd.editorial_inference_claims c
  WHERE c.actor_id = actor AND c.inference_key = finish_editorial_inference.inference_key AND c.claim_token = token;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown inference claim' USING ERRCODE = '42501'; END IF;
  PERFORM acd.lock_editorial_case(subject);
  SELECT * INTO claim FROM acd.editorial_inference_claims c
  WHERE c.actor_id = actor AND c.inference_key = finish_editorial_inference.inference_key AND c.claim_token = token
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown inference claim' USING ERRCODE = '42501'; END IF;
  IF claim.status = 'held' THEN RETURN jsonb_build_object('status', 'held'); END IF;
  IF envelope IS NULL THEN
    IF claim.status = 'completed' THEN RETURN jsonb_build_object('status', 'reused', 'proposalId', claim.proposal_id); END IF;
    UPDATE acd.editorial_inference_claims c SET status = 'held', finished_at = clock_timestamp()
      WHERE c.actor_id = actor AND c.inference_key = finish_editorial_inference.inference_key;
    RETURN jsonb_build_object('status', 'held');
  END IF;
  IF (claim.case_id, claim.source_revision, claim.evidence_revision) IS DISTINCT FROM
     (envelope#>>'{proposal,opportunityId}', envelope#>>'{proposal,sourceRevision}', envelope->>'evidenceRevision') THEN
    RAISE EXCEPTION 'Submission differs from its inference claim' USING ERRCODE = '22023';
  END IF;
  SELECT s.proposal_id INTO saved FROM acd.editorial_submit(envelope, 'inference/1:' || inference_key) s;
  IF claim.status = 'completed' THEN RETURN jsonb_build_object('status', 'reused', 'proposalId', saved); END IF;
  UPDATE acd.editorial_inference_claims c SET status = 'completed', proposal_id = saved, finished_at = clock_timestamp()
    WHERE c.actor_id = actor AND c.inference_key = finish_editorial_inference.inference_key;
  RETURN jsonb_build_object('status', 'stored', 'proposalId', saved);
END;
$$;

CREATE FUNCTION acd.editorial_identity() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
RETURN acd.editorial_actor(true);

GRANT SELECT, INSERT ON acd.editorial_inference_claims TO acd_phase3_editorial_executor;
GRANT EXECUTE ON FUNCTION acd.editorial_submit(jsonb, text) TO acd_phase3_editorial_executor;
GRANT UPDATE (status, proposal_id, finished_at) ON acd.editorial_inference_claims TO acd_phase3_editorial_executor;
ALTER FUNCTION acd.claim_editorial_inference(text, text, text, text) OWNER TO acd_phase3_editorial_executor;
ALTER FUNCTION acd.finish_editorial_inference(text, uuid, jsonb) OWNER TO acd_phase3_editorial_executor;
ALTER FUNCTION acd.editorial_identity() OWNER TO acd_phase3_editorial_executor;
REVOKE EXECUTE ON FUNCTION acd.claim_editorial_inference(text, text, text, text),
  acd.finish_editorial_inference(text, uuid, jsonb), acd.editorial_identity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.claim_editorial_inference(text, text, text, text),
  acd.finish_editorial_inference(text, uuid, jsonb) TO acd_phase1_proposer;
GRANT EXECUTE ON FUNCTION acd.editorial_identity() TO acd_phase3_editor;
