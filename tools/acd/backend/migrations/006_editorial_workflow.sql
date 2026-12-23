CREATE ROLE acd_phase3_editor NOLOGIN;
CREATE ROLE acd_phase3_editorial_executor NOLOGIN;
GRANT USAGE ON SCHEMA acd TO acd_phase3_editor, acd_phase3_editorial_executor;

CREATE TABLE acd.editor_principals (
  login_oid oid PRIMARY KEY,
  actor_id text UNIQUE NOT NULL CHECK (btrim(actor_id) <> '')
);

CREATE TABLE acd.editorial_discoveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id text NOT NULL,
  source_key text NOT NULL,
  current_revision uuid,
  UNIQUE (source_id, source_key),
  FOREIGN KEY (source_id, source_key) REFERENCES acd.source_vacancies(source_id, source_vacancy_key)
);

CREATE TABLE acd.editorial_discovery_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  discovery_id uuid NOT NULL REFERENCES acd.editorial_discoveries(id),
  capture_key text NOT NULL,
  previous_revision uuid,
  payload jsonb NOT NULL,
  source_revision text NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (discovery_id, id),
  UNIQUE (discovery_id, capture_key),
  FOREIGN KEY (discovery_id, previous_revision) REFERENCES acd.editorial_discovery_revisions(discovery_id, id)
);
ALTER TABLE acd.editorial_discoveries ADD FOREIGN KEY (id, current_revision)
  REFERENCES acd.editorial_discovery_revisions(discovery_id, id);

CREATE TABLE acd.editorial_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id text NOT NULL,
  source_revision text NOT NULL,
  evidence_revision text NOT NULL,
  actor_id text NOT NULL,
  request_key text NOT NULL,
  envelope jsonb NOT NULL,
  input jsonb NOT NULL,
  investment_legal boolean NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  catalogue_proposal_id uuid UNIQUE REFERENCES acd.classification_proposals(id),
  UNIQUE (actor_id, request_key),
  UNIQUE (case_id, id)
);
CREATE INDEX editorial_proposals_case_revision ON acd.editorial_proposals (case_id, source_revision, evidence_revision);

CREATE TABLE acd.editorial_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id text NOT NULL,
  proposal_id uuid NOT NULL,
  previous_id uuid,
  source_revision text NOT NULL,
  evidence_revision text NOT NULL,
  record_revision text NOT NULL,
  proposal_set_revision text NOT NULL,
  actor_id text NOT NULL,
  request_key text NOT NULL,
  request jsonb NOT NULL,
  result jsonb,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (actor_id, request_key),
  UNIQUE (case_id, id),
  FOREIGN KEY (case_id, proposal_id) REFERENCES acd.editorial_proposals(case_id, id),
  FOREIGN KEY (case_id, previous_id) REFERENCES acd.editorial_decisions(case_id, id)
);
CREATE UNIQUE INDEX editorial_decisions_single_initial ON acd.editorial_decisions(case_id) WHERE previous_id IS NULL;
CREATE UNIQUE INDEX editorial_decisions_single_successor ON acd.editorial_decisions(previous_id) WHERE previous_id IS NOT NULL;

CREATE FUNCTION acd.editorial_hash(input jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
RETURN encode(sha256(convert_to(input::text, 'UTF8')), 'hex');

CREATE VIEW acd.editorial_current AS
WITH cases AS (
  SELECT r.opportunity_id AS id, 'catalogue'::text AS kind, r.payload, r.classification_input AS input,
         r.classification_input_revision AS source_revision
  FROM acd.reconciled_selection s JOIN acd.opportunity_revisions r USING (snapshot_id)
  UNION ALL
  SELECT 'discovery:' || d.id, 'discovery', r.payload, r.payload->'classificationInput', r.source_revision
  FROM acd.editorial_discoveries d JOIN acd.editorial_discovery_revisions r
    ON (r.discovery_id, r.id) = (d.id, d.current_revision)
)
SELECT id, kind, payload, input, source_revision,
       acd.editorial_hash(jsonb_build_array(source_revision, payload->'country', payload->'locationDisplay',
         payload->'boardSection', payload->'investmentLegalReview',
         coalesce(payload->'careerClassification'->>'jobFunction' = 'Investment Legal', false))) AS evidence_revision,
       acd.editorial_hash(payload) AS record_revision,
       (payload->'investmentLegalReview' = 'true'::jsonb) IS TRUE
         OR coalesce(payload->'careerClassification'->>'jobFunction' = 'Investment Legal', false) AS legal_flag
FROM cases;

CREATE VIEW acd.editorial_state AS
SELECT c.*, packets.count::integer AS proposal_count, packets.conflicting,
       packets.legal_flag OR c.legal_flag OR coalesce(
         d.source_revision = c.source_revision AND d.evidence_revision = c.evidence_revision AND (
           d.result#>>'{classification,jobFunction}' = 'Investment Legal'
           OR d.result->>'suggestedJobFunction' = 'Investment Legal'
         ), false
       ) AS legal_required, packets.set_revision,
       d.id AS decision_id,
       CASE
         WHEN d.id IS NULL THEN 'awaiting-review'
         WHEN d.source_revision <> c.source_revision OR d.evidence_revision <> c.evidence_revision THEN 'source-changed'
         WHEN d.proposal_set_revision <> packets.set_revision THEN 'new-proposals'
         WHEN d.request->>'action' = 'reject' OR d.result->>'kind' IS DISTINCT FROM 'mapped'
           OR d.request->>'eligibility' <> 'in-scope' THEN 'on-hold'
         ELSE 'reviewed'
       END AS review_status,
       CASE
         WHEN c.payload->>'publicationStatus' = 'removed' OR c.payload->>'lifecycleStatus' = 'closed'
           OR c.payload->>'availability' IN ('withdrawn', 'duplicate') THEN 'unavailable'
         WHEN c.payload->>'deadlineDate' ~ '^\d{4}-\d{2}-\d{2}$'
           AND c.payload->>'deadlineDate' < to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD') THEN 'expired'
         WHEN d.id IS NULL OR d.source_revision <> c.source_revision OR d.evidence_revision <> c.evidence_revision
           OR d.proposal_set_revision <> packets.set_revision THEN 'requires-editorial-review'
         WHEN d.request->>'eligibility' IS DISTINCT FROM 'in-scope' OR d.result->>'kind' IS DISTINCT FROM 'mapped' THEN 'on-hold'
         WHEN d.record_revision <> c.record_revision OR d.request->>'verifiedApplyUrl' IS DISTINCT FROM c.payload->>'applyUrl'
           OR NOT coalesce(c.payload->>'applyUrl' ~ '^https?://[^[:space:]]+$', false)
           OR d.recorded_at < now() - interval '24 hours' THEN 'requires-source-verification'
         ELSE 'requires-separate-publication-approval'
       END AS publication_readiness
FROM acd.editorial_current c
LEFT JOIN LATERAL (
  SELECT count(*) AS count,
         count(DISTINCT jsonb_build_array(p.envelope->'proposal'->'scopeRecommendation',
           p.envelope#>'{proposal,result,kind}', p.envelope#>'{proposal,result,classification,areaId}',
           p.envelope#>'{proposal,result,classification,subcategoryId}', p.envelope#>'{proposal,result,classification,jobFunction}',
           p.envelope#>'{proposal,result,suggestedAreaId}', p.envelope#>'{proposal,result,suggestedJobFunction}')) > 1 AS conflicting,
         coalesce(bool_or(p.investment_legal), false) AS legal_flag,
         acd.editorial_hash(coalesce(jsonb_agg(p.id ORDER BY p.id), '[]')) AS set_revision
  FROM acd.editorial_proposals p
  WHERE p.case_id = c.id AND p.source_revision = c.source_revision AND p.evidence_revision = c.evidence_revision
) packets ON true
LEFT JOIN LATERAL (
  SELECT prior.* FROM acd.editorial_decisions prior WHERE prior.case_id = c.id
    AND NOT EXISTS (SELECT 1 FROM acd.editorial_decisions newer WHERE newer.previous_id = prior.id)
) d ON true;

CREATE FUNCTION acd.editorial_actor(editor boolean) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor text;
BEGIN
  IF editor THEN
    SELECT p.actor_id INTO actor FROM acd.editor_principals p JOIN pg_catalog.pg_roles r ON r.oid = p.login_oid
      WHERE r.rolname = session_user;
  ELSE
    SELECT p.actor_id INTO actor FROM acd.proposal_principals p JOIN pg_catalog.pg_roles r ON r.oid = p.login_oid
      WHERE r.rolname = session_user;
  END IF;
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Unbound editorial principal' USING ERRCODE = '42501';
  END IF;
  RETURN actor;
END;
$$;

-- Locks share the Phase 2 selection/report lock order. All discovery revision
-- writes and editorial submissions take the same per-case lock.
CREATE FUNCTION acd.lock_editorial_case(case_key text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF case_key NOT LIKE 'discovery:%' THEN
    PERFORM snapshot_id FROM acd.active_snapshot WHERE singleton FOR SHARE;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(case_key, 1120306));
END;
$$;

CREATE FUNCTION acd.editorial_excerpts(input jsonb, payload jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
RETURN jsonb_strip_nulls(jsonb_build_object(
  'summary', input->'evidence'->'summary', 'aboutRole', input->'evidence'->'aboutRole',
  'country', payload->'country', 'locationDisplay', payload->'locationDisplay'
)) || (
  SELECT coalesce(jsonb_object_agg('duty:' || duty.ordinality, duty.value), '{}')
  FROM jsonb_array_elements(input->'evidence'->'responsibilities') WITH ORDINALITY AS duty(value, ordinality)
);

CREATE FUNCTION acd.editorial_input_packet(case_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE packet jsonb;
actor text := acd.editorial_actor(false);
BEGIN
  SELECT jsonb_build_object('opportunityId', c.id, 'sourceRevision', c.source_revision,
    'evidenceRevision', c.evidence_revision, 'evidence', c.input->'evidence', 'title', c.input->'title',
    'company', c.input->'company', 'sourceUrl', c.input->'sourceUrl', 'boardSection', c.payload->'boardSection',
    'investmentLegalReview', c.legal_flag, 'excerpts', acd.editorial_excerpts(c.input, c.payload), 'producerActorId', actor)
  INTO packet FROM acd.editorial_current c WHERE c.id = case_key;
  RETURN packet;
END;
$$;

CREATE FUNCTION acd.valid_editorial_result(result jsonb, source_url text) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF jsonb_typeof(result) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF result->>'kind' = 'mapped' THEN
    RETURN (result - ARRAY['kind', 'classification']) = '{}'::jsonb
      AND acd.valid_mapped_classification(result->'classification', '2026-11-28', 'proposed')
      AND (result#>>'{classification,sourceUrl}' = source_url) IS TRUE;
  END IF;
  RETURN coalesce(result->>'kind' = 'unresolved', false)
    AND (result - ARRAY['kind', 'reason', 'suggestedAreaId', 'suggestedJobFunction']) = '{}'::jsonb
    AND acd.nonblank_string(result->'reason')
    AND EXISTS (SELECT 1 FROM acd.taxonomy_registry t WHERE version = '2026-11-28'
      AND (NOT result ? 'suggestedAreaId' OR t.area_children ? (result->>'suggestedAreaId'))
      AND (NOT result ? 'suggestedJobFunction' OR t.job_functions ? (result->>'suggestedJobFunction')));
END;
$$;

CREATE FUNCTION acd.editorial_submit(envelope jsonb, request_key text)
RETURNS TABLE (proposal_id uuid, disposition text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor text := acd.editorial_actor(false);
proposal jsonb := envelope->'proposal';
case_key text := proposal->>'opportunityId';
current_case acd.editorial_current%ROWTYPE;
prior acd.editorial_proposals%ROWTYPE;
recorded uuid;
catalogue_id uuid;
refs jsonb;
section jsonb;
citation jsonb;
legal_required boolean;
BEGIN
  IF NOT acd.nonblank_string(to_jsonb(request_key)) OR length(request_key) > 200
    OR NOT acd.nonblank_string(proposal->'opportunityId') THEN
    RAISE EXCEPTION 'Invalid proposal identity or request key' USING ERRCODE = '22023';
  END IF;
  PERFORM acd.lock_editorial_case(case_key);
  SELECT * INTO prior FROM acd.editorial_proposals p WHERE p.actor_id = actor AND p.request_key = editorial_submit.request_key;
  IF FOUND THEN
    IF prior.envelope IS DISTINCT FROM envelope THEN
      RAISE EXCEPTION 'Editorial proposal idempotency conflict' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT prior.id, 'already-exists'::text;
    RETURN;
  END IF;
  SELECT * INTO current_case FROM acd.editorial_current c WHERE c.id = case_key;
  IF NOT FOUND OR current_case.source_revision IS DISTINCT FROM proposal->>'sourceRevision'
    OR current_case.evidence_revision IS DISTINCT FROM envelope->>'evidenceRevision'
    OR current_case.input->'evidence' IS DISTINCT FROM proposal->'evidence' THEN
    RAISE EXCEPTION 'Stale editorial source, evidence revision or evidence' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(envelope) IS DISTINCT FROM 'object'
    OR (envelope - ARRAY['proposal','evidenceRevision','citations','investmentLegalReview']) <> '{}'::jsonb
    OR jsonb_typeof(envelope->'investmentLegalReview') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(proposal) IS DISTINCT FROM 'object'
    OR (proposal - ARRAY['contractVersion','taxonomyVersion','opportunityId','sourceRevision','evidence','result',
      'scopeRecommendation','scopeReason','createdAt','producer']) <> '{}'::jsonb
    OR proposal->>'contractVersion' IS DISTINCT FROM 'acd-v2/1'
    OR proposal->>'taxonomyVersion' IS DISTINCT FROM '2026-11-28'
    OR NOT acd.offset_timestamp(proposal->'createdAt') OR NOT acd.nonblank_string(proposal->'scopeReason')
    OR NOT coalesce(proposal->>'scopeRecommendation' IN ('in-scope','needs-review','outside-future-scope'), false)
    OR jsonb_typeof(proposal->'producer') IS DISTINCT FROM 'object'
    OR ((proposal->'producer') - ARRAY['actorId','model','promptVersion']) <> '{}'::jsonb
    OR proposal#>>'{producer,actorId}' IS DISTINCT FROM actor
    OR (proposal->'producer' ? 'model' AND NOT acd.nonblank_string(proposal#>'{producer,model}'))
    OR (proposal->'producer' ? 'promptVersion' AND NOT acd.nonblank_string(proposal#>'{producer,promptVersion}'))
    OR NOT acd.valid_editorial_result(proposal->'result', current_case.input->>'sourceUrl')
    OR (proposal->>'scopeRecommendation' = 'outside-future-scope' AND
      ((proposal->'result') - ARRAY['kind','reason']) <> '{}'::jsonb)
    OR jsonb_typeof(envelope->'citations') IS DISTINCT FROM 'object'
    OR ((envelope->'citations') - ARRAY['eligibility','geography','legal','classification']) <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Invalid editorial proposal' USING ERRCODE = '22023';
  END IF;
  refs := acd.editorial_excerpts(current_case.input, current_case.payload);
  FOREACH section IN ARRAY ARRAY[
    envelope#>'{citations,eligibility}', envelope#>'{citations,geography}',
    envelope#>'{citations,legal}', envelope#>'{citations,classification}']
  LOOP
    IF jsonb_typeof(section) IS DISTINCT FROM 'array' OR jsonb_array_length(section) > 8 THEN
      RAISE EXCEPTION 'Invalid citation list' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(DISTINCT value) FROM jsonb_array_elements(section)) <> jsonb_array_length(section) THEN
      RAISE EXCEPTION 'Duplicate editorial citation' USING ERRCODE = '22023';
    END IF;
    FOR citation IN SELECT value FROM jsonb_array_elements(section) LOOP
      IF jsonb_typeof(citation) IS DISTINCT FROM 'object' OR (citation - ARRAY['ref','quote']) <> '{}'::jsonb
        OR NOT acd.nonblank_string(citation->'ref') OR NOT acd.nonblank_string(citation->'quote')
        OR NOT (length(citation->>'quote') BETWEEN 3 AND 500)
        OR NOT coalesce(strpos(refs->>(citation->>'ref'), citation->>'quote') > 0, false) THEN
        RAISE EXCEPTION 'Citation does not match current evidence' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END LOOP;
  IF (proposal#>>'{result,kind}' = 'mapped' OR (proposal->'result') ? 'suggestedAreaId'
      OR (proposal->'result') ? 'suggestedJobFunction') AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(envelope#>'{citations,classification}') q
    WHERE q->>'ref' LIKE 'duty:%'
  ) THEN
    RAISE EXCEPTION 'A mapping or classification hint requires duty evidence' USING ERRCODE = '22023';
  END IF;
  IF proposal->>'scopeRecommendation' <> 'needs-review' AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(envelope#>'{citations,eligibility}') q
    WHERE q->>'ref' LIKE 'duty:%'
  ) THEN
    RAISE EXCEPTION 'A definite eligibility recommendation requires duty evidence' USING ERRCODE = '22023';
  END IF;
  legal_required := current_case.legal_flag OR (envelope->>'investmentLegalReview')::boolean
    OR coalesce(proposal#>>'{result,classification,jobFunction}' = 'Investment Legal', false)
    OR coalesce(proposal#>>'{result,suggestedJobFunction}' = 'Investment Legal', false);

  IF current_case.kind = 'catalogue' THEN
    SELECT p.proposal_id INTO catalogue_id FROM acd.save_proposal(proposal, 'editorial/1:' || request_key) p;
  END IF;
  INSERT INTO acd.editorial_proposals (id, case_id, source_revision, evidence_revision, actor_id, request_key,
    envelope, input, investment_legal, catalogue_proposal_id)
  VALUES (coalesce(catalogue_id, gen_random_uuid()), case_key, current_case.source_revision, current_case.evidence_revision,
    actor, request_key, envelope, refs, legal_required, catalogue_id)
  RETURNING id INTO recorded;
  RETURN QUERY SELECT recorded, 'created'::text;
END;
$$;

CREATE FUNCTION acd.editorial_queue(after_key text, page_size integer) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM acd.editorial_actor(true);
  IF page_size IS NULL OR page_size NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Queue page size must be 1 to 100' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY SELECT to_jsonb(q) FROM (
    SELECT s.id, s.kind, s.input->>'title' AS title, s.input->>'company' AS company,
      s.review_status, s.publication_readiness, s.conflicting, s.legal_required, s.proposal_count
    FROM acd.editorial_state s
    WHERE (after_key IS NULL OR s.id > after_key)
      AND (s.review_status <> 'reviewed' OR s.publication_readiness = 'requires-source-verification')
      AND (s.kind = 'discovery' OR s.publication_readiness NOT IN ('unavailable', 'expired')
        OR s.proposal_count > 0 OR s.decision_id IS NOT NULL)
    ORDER BY s.id LIMIT page_size
  ) q;
END;
$$;

CREATE FUNCTION acd.editorial_inspect(case_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE state jsonb;
packets jsonb;
decisions jsonb;
legacy jsonb;
BEGIN
  PERFORM acd.editorial_actor(true);
  SELECT to_jsonb(s) INTO state FROM acd.editorial_state s WHERE id = case_key;
  SELECT coalesce(jsonb_agg(to_jsonb(p) - 'request_key' ORDER BY p.received_at, p.id), '[]')
    INTO packets FROM acd.editorial_proposals p WHERE p.case_id = case_key;
  SELECT coalesce(jsonb_agg(to_jsonb(d) - 'request_key' ORDER BY d.recorded_at, d.id), '[]')
    INTO decisions FROM acd.editorial_decisions d WHERE d.case_id = case_key;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'proposal', p.proposal, 'verifiedLogin', p.validated_login IS NOT NULL)
    ORDER BY p.received_at, p.id), '[]') INTO legacy
  FROM acd.classification_proposals p WHERE p.opportunity_id = case_key
    AND NOT EXISTS (SELECT 1 FROM acd.editorial_proposals e WHERE e.catalogue_proposal_id = p.id);
  IF state IS NULL AND packets = '[]'::jsonb AND decisions = '[]'::jsonb AND legacy = '[]'::jsonb THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('current', state, 'proposals', packets, 'decisions', decisions, 'priorCatalogueProposals', legacy);
END;
$$;

CREATE FUNCTION acd.editorial_review(command jsonb, request_key text)
RETURNS TABLE (decision_id uuid, disposition text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor text := acd.editorial_actor(true);
case_key text := command->>'caseId';
state acd.editorial_state%ROWTYPE;
packet acd.editorial_proposals%ROWTYPE;
prior acd.editorial_decisions%ROWTYPE;
final_result jsonb;
recorded uuid;
BEGIN
  IF jsonb_typeof(command) IS DISTINCT FROM 'object'
    OR (command - ARRAY['caseId','proposalId','sourceRevision','evidenceRevision','recordRevision','proposalSetRevision',
        'previousDecisionId','action','eligibility','reason','correction','legalReviewAcknowledged','verifiedApplyUrl']) <> '{}'::jsonb
    OR NOT acd.nonblank_string(command->'caseId')
    OR NOT acd.nonblank_string(to_jsonb(request_key)) OR length(request_key) > 200
    OR NOT coalesce(command->>'action' IN ('accept','reject','correct','request-evidence'), false)
    OR NOT coalesce(command->>'eligibility' IN ('in-scope','needs-review','outside-future-scope'), false)
    OR NOT acd.nonblank_string(command->'reason')
    OR NOT command ? 'previousDecisionId'
    OR jsonb_typeof(command->'legalReviewAcknowledged') IS DISTINCT FROM 'boolean'
    OR (command ? 'correction') IS DISTINCT FROM (command->>'action' = 'correct') THEN
    RAISE EXCEPTION 'Invalid editorial review command' USING ERRCODE = '22023';
  END IF;
  PERFORM acd.lock_editorial_case(case_key);
  SELECT * INTO prior FROM acd.editorial_decisions d WHERE d.actor_id = actor AND d.request_key = editorial_review.request_key;
  IF FOUND THEN
    IF prior.request IS DISTINCT FROM command THEN
      RAISE EXCEPTION 'Editorial decision idempotency conflict' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT prior.id, 'already-exists'::text;
    RETURN;
  END IF;

  SELECT * INTO state FROM acd.editorial_state s WHERE s.id = case_key;
  IF NOT FOUND OR state.source_revision IS DISTINCT FROM command->>'sourceRevision'
    OR state.evidence_revision IS DISTINCT FROM command->>'evidenceRevision'
    OR state.record_revision IS DISTINCT FROM command->>'recordRevision'
    OR state.set_revision IS DISTINCT FROM command->>'proposalSetRevision'
    OR state.decision_id::text IS DISTINCT FROM command->>'previousDecisionId' THEN
    RAISE EXCEPTION 'Editorial case, proposals or decision changed; refresh before review' USING ERRCODE = '40001';
  END IF;
  IF NOT coalesce(pg_input_is_valid(command->>'proposalId', 'uuid'), false) THEN
    RAISE EXCEPTION 'Invalid editorial proposal ID' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO packet FROM acd.editorial_proposals p WHERE p.id = (command->>'proposalId')::uuid
    AND p.case_id = case_key AND p.source_revision = state.source_revision AND p.evidence_revision = state.evidence_revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposal does not belong to the current editorial revision' USING ERRCODE = '22023'; END IF;

  CASE command->>'action'
    WHEN 'accept' THEN final_result := packet.envelope#>'{proposal,result}';
    WHEN 'correct' THEN
      final_result := command->'correction';
      IF NOT acd.valid_editorial_result(final_result, state.input->>'sourceUrl') THEN
        RAISE EXCEPTION 'Invalid editorial correction' USING ERRCODE = '22023';
      END IF;
    ELSE final_result := NULL;
  END CASE;

  IF (state.legal_required OR coalesce(final_result#>>'{classification,jobFunction}' = 'Investment Legal', false)
    OR coalesce(final_result->>'suggestedJobFunction' = 'Investment Legal', false))
    AND (final_result IS NOT NULL OR command->>'eligibility' <> 'needs-review')
    AND command->'legalReviewAcknowledged' <> 'true'::jsonb THEN
    RAISE EXCEPTION 'Mandatory Investment Legal review must be explicitly recorded' USING ERRCODE = '22023';
  END IF;
  IF command->>'eligibility' = 'outside-future-scope'
    AND (final_result - ARRAY['kind','reason']) <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Outside-scope decisions cannot accept a mapping' USING ERRCODE = '22023';
  END IF;
  IF command ? 'verifiedApplyUrl' AND (
    NOT acd.nonblank_string(command->'verifiedApplyUrl')
    OR command->>'verifiedApplyUrl' IS DISTINCT FROM state.payload->>'applyUrl'
    OR state.publication_readiness IN ('expired', 'unavailable')
    OR command->>'eligibility' <> 'in-scope'
    OR final_result->>'kind' IS DISTINCT FROM 'mapped'
  ) THEN
    RAISE EXCEPTION 'Source verification must refer to the current available Apply URL and an in-scope mapping' USING ERRCODE = '22023';
  END IF;

  INSERT INTO acd.editorial_decisions (case_id, proposal_id, previous_id, source_revision, evidence_revision,
    record_revision, proposal_set_revision, actor_id, request_key, request, result)
  VALUES (case_key, packet.id, state.decision_id, state.source_revision, state.evidence_revision, state.record_revision,
    state.set_revision, actor, request_key, command, final_result)
  RETURNING id INTO recorded;
  RETURN QUERY SELECT recorded, 'created'::text;
END;
$$;

GRANT SELECT ON acd.editor_principals, acd.proposal_principals, acd.editorial_current,
  acd.editorial_state, acd.taxonomy_registry TO acd_phase3_editorial_executor;
GRANT SELECT (id, opportunity_id, proposal, validated_login, received_at)
  ON acd.classification_proposals TO acd_phase3_editorial_executor;
GRANT SELECT (singleton, snapshot_id), UPDATE (singleton) ON acd.active_snapshot TO acd_phase3_editorial_executor;
GRANT SELECT, INSERT ON acd.editorial_proposals, acd.editorial_decisions TO acd_phase3_editorial_executor;
GRANT EXECUTE ON FUNCTION acd.nonblank_string(jsonb), acd.offset_timestamp(jsonb),
  acd.valid_mapped_classification(jsonb, text, text), acd.save_proposal(jsonb, text) TO acd_phase3_editorial_executor;
REVOKE EXECUTE ON FUNCTION acd.editorial_hash(jsonb), acd.editorial_actor(boolean),
  acd.lock_editorial_case(text), acd.editorial_excerpts(jsonb, jsonb), acd.valid_editorial_result(jsonb, text),
  acd.editorial_input_packet(text), acd.editorial_submit(jsonb, text),
  acd.editorial_queue(text, integer), acd.editorial_inspect(text), acd.editorial_review(jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.editorial_hash(jsonb), acd.editorial_actor(boolean), acd.lock_editorial_case(text),
  acd.editorial_excerpts(jsonb, jsonb), acd.valid_editorial_result(jsonb, text) TO acd_phase3_editorial_executor;

ALTER FUNCTION acd.editorial_input_packet(text) OWNER TO acd_phase3_editorial_executor;
ALTER FUNCTION acd.editorial_submit(jsonb, text) OWNER TO acd_phase3_editorial_executor;
ALTER FUNCTION acd.editorial_queue(text, integer) OWNER TO acd_phase3_editorial_executor;
ALTER FUNCTION acd.editorial_inspect(text) OWNER TO acd_phase3_editorial_executor;
ALTER FUNCTION acd.editorial_review(jsonb, text) OWNER TO acd_phase3_editorial_executor;
GRANT EXECUTE ON FUNCTION acd.editorial_input_packet(text), acd.editorial_submit(jsonb, text) TO acd_phase1_proposer;
GRANT EXECUTE ON FUNCTION acd.editorial_queue(text, integer), acd.editorial_inspect(text),
  acd.editorial_review(jsonb, text) TO acd_phase3_editor;
