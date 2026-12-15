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

CREATE TABLE IF NOT EXISTS acd.preview_editorial_regression_comparisons (
  regression_digest text NOT NULL,
  baseline_digest text NOT NULL,
  case_id text NOT NULL,
  baseline_nano_usd bigint NOT NULL CHECK (baseline_nano_usd >= 0),
  regression_nano_usd bigint NOT NULL CHECK (regression_nano_usd >= 0),
  assessment text NOT NULL CHECK (length(btrim(assessment)) BETWEEN 1 AND 600),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (regression_digest,case_id),
  CHECK (regression_digest <> baseline_digest),
  FOREIGN KEY (regression_digest,case_id) REFERENCES acd.preview_editorial_evaluation_scope(approval_digest,case_id),
  FOREIGN KEY (baseline_digest,case_id) REFERENCES acd.preview_editorial_evaluation_scope(approval_digest,case_id)
);
REVOKE ALL ON acd.preview_editorial_regression_comparisons
  FROM PUBLIC, acd_preview_shadow_login, acd_preview_shadow_worker, acd_preview_multi_identity_login;

CREATE OR REPLACE FUNCTION acd.preview_editorial_operations(reviewer text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH latest AS (
    SELECT day,cycle_id,state,source_checks FROM acd.daily_shadow_runs ORDER BY day DESC,created_at DESC,cycle_id DESC LIMIT 1
  ), observations AS (
    SELECT DISTINCT ON (i.case_id) i.*
    FROM acd.daily_shadow_items i
    WHERE (i.day,i.cycle_id) = (SELECT day,cycle_id FROM latest)
       OR (i.day='2026-12-13' AND i.cycle_id='legacy')
    ORDER BY i.case_id,i.day DESC
  ), cases AS (
    SELECT s.id, i.day AS observation_day,i.cycle_id, r.payload#>>'{classificationInput,title}' AS title,
      r.payload#>>'{classificationInput,company}' AS company,
      CASE WHEN screen.stale THEN 'review' ELSE i.outcome END AS outcome, i.reason AS shadow_reason,
      concat_ws(' · ',
        CASE WHEN expiry.verified THEN i.reason || ' · Official application deadline passed on ' || (current_capture.payload->>'deadlineDate')
          WHEN screen.stale THEN 'Early relevance screen is stale. Review the current evidence.'
          ELSE i.reason END,
        evaluations.summary,
        comparison.assessment,
        CASE WHEN comparison.case_id IS NOT NULL THEN 'API cost, profile 3.2 $'
          || to_char(comparison.baseline_nano_usd / 1000000000::numeric,'FM0.00000000')
          || ', profile 3.3 $' || to_char(comparison.regression_nano_usd / 1000000000::numeric,'FM0.00000000') END
      ) AS reason,
      CASE WHEN expiry.verified THEN 'skipped expired'
        WHEN screen.current THEN 'screened out before inference'
        WHEN evaluations.latest_status='held' THEN 'held for review'
        WHEN evaluations.latest_status='in-progress' THEN 'proposal pending'
        WHEN p.proposal IS NOT NULL THEN 'validated proposal'
        WHEN acd.preview_editorial_capture_matches(current_capture.id,i.revision_id,i.source_review)
          AND i.source_review->>'identity'='confirmed'
          AND jsonb_array_length(current_capture.payload#>'{classificationInput,evidence,responsibilities}')>0 THEN 'evidence ready'
        ELSE i.inference_status END AS inference,
      p.proposal->>'scopeRecommendation' AS proposal_scope,
      p.proposal->>'scopeReason' AS proposal_reason,
      p.proposal->'result' AS proposal_classification,
      coalesce(p.proposal#>>'{result,reason}',p.proposal#>>'{result,classification,rationale}') AS proposal_classification_reason,
      evaluations.history AS evaluation_history,
      CASE WHEN comparison.case_id IS NOT NULL THEN
        jsonb_build_object('assessment',comparison.assessment,'baselineNanoUsd',comparison.baseline_nano_usd,
          'regressionNanoUsd',comparison.regression_nano_usd) END AS regression_comparison,
      s.review_status,
      published.payload->>'slug' AS published_slug,
      CASE WHEN published.opportunity_id IS NOT NULL THEN 'published in protected preview'
        WHEN expiry.verified THEN 'expired' WHEN screen.stale THEN s.publication_readiness
        WHEN i.outcome='blocked' OR d.current_revision<>i.revision_id
        OR s.set_revision IS DISTINCT FROM i.proposal_set_revision THEN 'held'
        ELSE s.publication_readiness END AS readiness,
      m.outcome AS morning_check,
      CASE WHEN s.legal_required THEN 'investment-legal'
        WHEN i.reason IN ('unverified-official-application','insufficient-source-evidence') THEN 'source-verification'
        WHEN i.outcome='review' OR screen.stale THEN 'editorial' END AS internal_queue
    FROM observations i
    JOIN acd.editorial_discovery_revisions r ON r.id=i.revision_id
    JOIN acd.editorial_discoveries d ON d.id=i.discovery_id
    JOIN acd.editorial_discovery_revisions current_capture ON current_capture.id=d.current_revision
    JOIN acd.editorial_state s ON s.id=i.case_id
    LEFT JOIN acd.public_jobs published ON published.opportunity_id=s.id
    CROSS JOIN LATERAL (SELECT i.reason LIKE 'early-relevance:%'
      AND i.policy_route#>>'{earlyRelevance,disposition}' = 'screen-out' AS screened,
      d.current_revision=i.revision_id AND s.set_revision IS NOT DISTINCT FROM i.proposal_set_revision AS bound) relevance
    CROSS JOIN LATERAL (SELECT relevance.screened AND relevance.bound AS current,
      relevance.screened AND NOT relevance.bound AS stale) screen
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
    LEFT JOIN LATERAL (
      SELECT string_agg(concat_ws(' · ',
        CASE WHEN diagnostic.inference_key IS NULL THEN 'Profile 3.2 evaluation' ELSE 'Profile 3.3 evaluation' END,
        CASE WHEN (c.source_revision,c.evidence_revision) IS DISTINCT FROM (s.source_revision,s.evidence_revision)
          THEN 'earlier evidence revision' END,
        CASE WHEN c.status='held' THEN 'Held for human review'
          WHEN c.status='in-progress' THEN 'Proposal pending'
          ELSE 'Validated proposal ' || (proposal.value->>'scopeRecommendation') END,
        proposal.value->>'scopeReason',
        CASE WHEN proposal.value#>>'{result,kind}'='mapped' THEN 'Classification ' || concat_ws(' / ',
          proposal.value#>>'{result,classification,areaId}',proposal.value#>>'{result,classification,subcategoryId}',
          proposal.value#>>'{result,classification,jobFunction}')
          WHEN proposal.value IS NOT NULL THEN 'Classification unresolved' END,
        coalesce(proposal.value#>>'{result,reason}',proposal.value#>>'{result,classification,rationale}')
      ), ' · ' ORDER BY c.created_at,c.inference_key) AS summary,
      (array_agg(c.status ORDER BY c.created_at DESC,c.inference_key DESC))[1] AS latest_status,
      coalesce(jsonb_agg(jsonb_build_object('status',c.status,'evaluatedAt',c.finished_at,
        'currentEvidence',(c.source_revision,c.evidence_revision)=(s.source_revision,s.evidence_revision),
        'scopeRecommendation',proposal.value->>'scopeRecommendation','scopeReason',proposal.value->>'scopeReason',
        'classification',proposal.value->'result') ORDER BY c.created_at,c.inference_key),'[]'::jsonb) AS history
      FROM acd.editorial_inference_claims c
      LEFT JOIN acd.editorial_proposals saved ON saved.id=c.proposal_id AND saved.case_id=c.case_id
        AND saved.source_revision=c.source_revision AND saved.evidence_revision=c.evidence_revision AND saved.actor_id=c.actor_id
      LEFT JOIN acd.preview_editorial_validation_diagnostics diagnostic
        ON diagnostic.actor_id=c.actor_id AND diagnostic.inference_key=c.inference_key
      CROSS JOIN LATERAL (SELECT saved.envelope->'proposal' AS value) proposal
      WHERE c.case_id=s.id AND c.actor_id='acd-preview-editorial-evaluation'
    ) evaluations ON true
    LEFT JOIN LATERAL (
      SELECT c.case_id,c.assessment,c.baseline_nano_usd,c.regression_nano_usd
      FROM acd.preview_editorial_regression_comparisons c
      WHERE c.case_id=s.id
      ORDER BY c.recorded_at DESC,c.regression_digest DESC LIMIT 1
    ) comparison ON true
    LEFT JOIN LATERAL (SELECT outcome FROM acd.daily_shadow_morning_checks
      WHERE day=i.day AND cycle_id=i.cycle_id AND case_id=i.case_id ORDER BY checked_at DESC,(outcome<>'verified') DESC,check_key DESC LIMIT 1) m ON true
  )
  SELECT jsonb_build_object(
    'run',(SELECT to_jsonb(x) FROM latest x),
    'routing',coalesce((SELECT jsonb_object_agg(outcome,total) FROM (
      SELECT outcome,count(*) AS total FROM cases WHERE (observation_day,cycle_id)=(SELECT day,cycle_id FROM latest) GROUP BY outcome
    ) grouped),'{}'),
    'cases',coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM (
      SELECT * FROM cases ORDER BY CASE
        WHEN published_slug IS NOT NULL OR regression_comparison IS NOT NULL OR jsonb_array_length(evaluation_history)>0 THEN 0
        WHEN outcome='review' THEN 1
        WHEN shadow_reason LIKE 'early-relevance:%' THEN 2 ELSE 3 END,
        observation_day DESC,title,id LIMIT 115
    ) c),'[]'),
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
GRANT UPDATE(state,finished_at,resume_input) ON acd.daily_shadow_runs TO acd_preview_shadow_worker;
GRANT UPDATE(current_revision) ON acd.editorial_discoveries TO acd_preview_shadow_worker;
GRANT EXECUTE ON FUNCTION acd.lock_editorial_case(text), acd.editorial_excerpts(jsonb,jsonb),
  acd.editorial_hash(jsonb), acd.nonblank_string(jsonb),
  acd.valid_mapped_classification(jsonb,text,text) TO acd_preview_shadow_worker;
