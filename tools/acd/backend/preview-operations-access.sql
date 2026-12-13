-- Isolated preview only. No publisher, candidate or provider permissions are added.
DO $guard$
BEGIN
  IF current_database()<>'acd_preview' OR current_user<>'acd_preview_migrator'
    OR current_setting('server_version_num')::int/10000<>17
    OR to_regclass('acd.employer_editorial_intake') IS NULL
    OR to_regclass('acd_preview_multi_identity.employer_reviewer_binding') IS NULL THEN
    RAISE EXCEPTION 'Expected isolated preview operational storage and the existing reviewer binding';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION acd.preview_editorial_operations(reviewer text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH latest AS (
    SELECT day,state,source_checks FROM acd.daily_shadow_runs ORDER BY day DESC LIMIT 1
  ), cases AS (
    SELECT s.id, r.payload#>>'{classificationInput,title}' AS title,
      r.payload#>>'{classificationInput,company}' AS company,
      i.outcome, i.reason AS shadow_reason,
      CASE WHEN expiry.verified THEN i.reason || ' · Official application deadline passed on ' || (current_capture.payload->>'deadlineDate')
        WHEN p.proposal IS NULL THEN i.reason ELSE concat_ws(' · ',
        i.reason, 'Validated proposal ' || (p.proposal->>'scopeRecommendation'), p.proposal->>'scopeReason',
        coalesce(p.proposal#>>'{result,reason}',p.proposal#>>'{result,classification,rationale}'),
        p.proposal#>>'{result,classification,jobFunction}') END AS reason,
      CASE WHEN expiry.verified THEN 'skipped expired' WHEN p.proposal IS NOT NULL THEN 'validated proposal'
        WHEN current_capture.previous_revision=i.revision_id AND i.source_review->>'identity'='confirmed'
          AND jsonb_array_length(current_capture.payload#>'{classificationInput,evidence,responsibilities}')>0 THEN 'evidence ready'
        ELSE i.inference_status END AS inference,
      p.proposal->>'scopeRecommendation' AS proposal_scope,
      p.proposal->>'scopeReason' AS proposal_reason,
      coalesce(p.proposal#>>'{result,reason}',p.proposal#>>'{result,classification,rationale}') AS proposal_classification_reason,
      s.review_status,
      CASE WHEN expiry.verified THEN 'expired' WHEN i.outcome='blocked' OR d.current_revision<>i.revision_id
        OR s.set_revision IS DISTINCT FROM i.proposal_set_revision THEN 'held'
        ELSE s.publication_readiness END AS readiness,
      m.outcome AS morning_check,
      CASE WHEN s.legal_required THEN 'investment-legal'
        WHEN i.reason IN ('unverified-official-application','insufficient-source-evidence') THEN 'source-verification'
        WHEN i.outcome='review' THEN 'editorial' END AS internal_queue
    FROM latest x JOIN acd.daily_shadow_items i ON i.day=x.day
    JOIN acd.editorial_discovery_revisions r ON r.id=i.revision_id
    JOIN acd.editorial_discoveries d ON d.id=i.discovery_id
    JOIN acd.editorial_discovery_revisions current_capture ON current_capture.id=d.current_revision
    JOIN acd.editorial_state s ON s.id=i.case_id
    CROSS JOIN LATERAL (SELECT current_capture.previous_revision=i.revision_id
      AND current_capture.payload->>'deadlineDate'<to_char(now() AT TIME ZONE 'Europe/Zurich','YYYY-MM-DD')
      AND current_capture.payload#>>'{provenance,deadlineVerification,workflowRunId}'='49105180919'
      AND current_capture.payload#>>'{provenance,deadlineVerification,workflowAttempt}'='2'
      AND current_capture.payload#>>'{provenance,deadlineVerification,contentHash}'=i.source_review->>'contentHash' AS verified) expiry
    LEFT JOIN LATERAL (
      SELECT p.envelope->'proposal' AS proposal
      FROM acd.editorial_proposals p JOIN acd.editorial_inference_claims c ON c.proposal_id=p.id
      WHERE p.case_id=s.id AND p.source_revision=s.source_revision AND p.evidence_revision=s.evidence_revision
        AND c.status='completed' AND c.actor_id=p.actor_id AND c.case_id=p.case_id
        AND c.source_revision=p.source_revision AND c.evidence_revision=p.evidence_revision
      ORDER BY p.received_at DESC,p.id DESC LIMIT 1
    ) p ON true
    LEFT JOIN LATERAL (SELECT outcome FROM acd.daily_shadow_morning_checks
      WHERE day=x.day AND case_id=i.case_id ORDER BY checked_at DESC,(outcome<>'verified') DESC,check_key DESC LIMIT 1) m ON true
  )
  SELECT jsonb_build_object(
    'run',(SELECT to_jsonb(x) FROM latest x),
    'routing',coalesce((SELECT jsonb_object_agg(outcome,total) FROM (SELECT outcome,count(*) AS total FROM cases GROUP BY outcome) grouped),'{}'),
    'cases',coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM (SELECT * FROM cases ORDER BY title,id LIMIT 100) c),'[]'),
    'employerIntake',jsonb_build_object(
      'awaitingSource',(SELECT count(*) FROM acd.employer_editorial_intake q
        WHERE NOT EXISTS (SELECT FROM acd.employer_editorial_links l WHERE l.receipt=q.receipt)),
      'linked',(SELECT count(*) FROM acd.employer_editorial_links)
    )
  ) WHERE EXISTS (SELECT FROM acd_preview_multi_identity.employer_reviewer_binding b WHERE b.subject=reviewer)
$$;

REVOKE ALL ON FUNCTION acd.preview_editorial_operations(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.preview_editorial_operations(text) TO acd_preview_multi_identity_login;

CREATE ROLE acd_preview_shadow_worker NOLOGIN;
GRANT USAGE ON SCHEMA acd TO acd_preview_shadow_worker;
GRANT SELECT ON acd.public_jobs, acd.daily_shadow_runs, acd.daily_shadow_items,
  acd.daily_shadow_morning_checks, acd.daily_shadow_inference_control, acd.source_vacancies, acd.editorial_discoveries,
  acd.editorial_discovery_revisions, acd.editorial_state, acd.editorial_proposals, acd.editorial_decisions,
  acd.taxonomy_registry TO acd_preview_shadow_worker;
GRANT INSERT ON acd.daily_shadow_runs, acd.daily_shadow_items, acd.daily_shadow_morning_checks,
  acd.source_vacancies, acd.editorial_discoveries, acd.editorial_discovery_revisions TO acd_preview_shadow_worker;
GRANT UPDATE(state,finished_at) ON acd.daily_shadow_runs TO acd_preview_shadow_worker;
GRANT UPDATE(current_revision) ON acd.editorial_discoveries TO acd_preview_shadow_worker;
GRANT EXECUTE ON FUNCTION acd.lock_editorial_case(text), acd.editorial_excerpts(jsonb,jsonb),
  acd.editorial_hash(jsonb), acd.nonblank_string(jsonb),
  acd.valid_mapped_classification(jsonb,text,text) TO acd_preview_shadow_worker;
