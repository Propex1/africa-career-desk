-- Isolated preview only. This installs an empty admission list and never authorizes inference.
DO $guard$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='acd_preview_shadow_login' AND rolcanlogin
      AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolbypassrls)
    OR NOT pg_has_role('acd_preview_shadow_login','acd_preview_shadow_worker','USAGE')
    OR pg_has_role('acd_preview_shadow_login','acd_phase1_proposer','MEMBER')
    OR EXISTS (SELECT 1 FROM acd.editor_principals p JOIN pg_roles r ON r.oid=p.login_oid
      WHERE r.rolname='acd_preview_shadow_login')
    OR EXISTS (SELECT 1 FROM acd.proposal_principals p JOIN pg_roles r ON r.oid=p.login_oid
      WHERE (r.rolname='acd_preview_shadow_login' OR p.actor_id='acd-preview-editorial-evaluation')
      AND (r.rolname,p.actor_id) IS DISTINCT FROM ('acd_preview_shadow_login'::name,'acd-preview-editorial-evaluation'::text)) THEN
    RAISE EXCEPTION 'Expected the isolated preview and the restricted shadow runner';
  END IF;
END
$guard$;

CREATE TABLE IF NOT EXISTS acd.preview_editorial_evaluation_scope (
  approval_digest text NOT NULL CHECK (approval_digest ~ '^[a-f0-9]{64}$'),
  case_id text NOT NULL,
  observation_day date NOT NULL,
  input_hash text NOT NULL CHECK (input_hash ~ '^[a-f0-9]{64}$'),
  revision_id uuid NOT NULL,
  source_revision text NOT NULL,
  evidence_revision text NOT NULL,
  record_revision text NOT NULL,
  proposal_set_revision text NOT NULL,
  inference_key text NOT NULL CHECK (inference_key ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (approval_digest, case_id),
  FOREIGN KEY (observation_day, case_id) REFERENCES acd.daily_shadow_items(day, case_id)
);

REVOKE ALL ON acd.preview_editorial_evaluation_scope FROM PUBLIC, acd_preview_shadow_login, acd_preview_shadow_worker;

INSERT INTO acd.proposal_principals (login_oid, actor_id)
SELECT oid, 'acd-preview-editorial-evaluation' FROM pg_roles WHERE rolname='acd_preview_shadow_login'
ON CONFLICT (login_oid) DO NOTHING;

CREATE OR REPLACE FUNCTION acd.preview_editorial_evaluation_request(
  action text, approval_key text, subject text, request_key text, claim_token uuid, envelope jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $request$
DECLARE
  admitted acd.preview_editorial_evaluation_scope%ROWTYPE;
BEGIN
  IF session_user <> 'acd_preview_shadow_login' OR action IS NULL OR action NOT IN ('input','claim','finish')
    OR subject IS NULL OR subject !~ '^discovery:[a-f0-9-]{36}$' THEN
    RAISE EXCEPTION 'Restricted preview editorial producer required' USING ERRCODE='42501';
  END IF;

  PERFORM acd.lock_editorial_case(subject);
  SELECT allowed.* INTO admitted
  FROM acd.preview_editorial_evaluation_scope allowed
  JOIN acd.daily_shadow_runs run ON run.day=allowed.observation_day AND run.input_hash=allowed.input_hash
  JOIN acd.daily_shadow_items item ON item.day=run.day AND item.case_id=allowed.case_id
  JOIN acd.editorial_discoveries d ON d.id=item.discovery_id AND d.current_revision=allowed.revision_id
  JOIN acd.editorial_discovery_revisions r ON r.id=d.current_revision AND r.previous_revision=item.revision_id
  JOIN acd.editorial_state s ON s.id=item.case_id
  WHERE allowed.approval_digest=approval_key AND allowed.case_id=subject AND run.state='complete'
    AND allowed.expires_at > clock_timestamp()
    AND s.source_revision=allowed.source_revision AND s.evidence_revision=allowed.evidence_revision
    AND s.record_revision=allowed.record_revision AND s.set_revision=allowed.proposal_set_revision
    AND item.source_review->>'identity'='confirmed' AND item.source_review->>'availability'='active'
    AND item.source_review->>'verifiedApplyUrl'=r.payload->>'applyUrl';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No current approved editorial evaluation case' USING ERRCODE='42501';
  END IF;

  IF action='input' THEN RETURN acd.editorial_input_packet(subject); END IF;
  IF request_key IS DISTINCT FROM admitted.inference_key THEN
    RAISE EXCEPTION 'Inference key differs from approved request' USING ERRCODE='42501';
  END IF;
  IF action='claim' THEN
    RETURN acd.claim_editorial_inference(subject, admitted.source_revision, admitted.evidence_revision, request_key);
  END IF;

  RETURN acd.finish_editorial_inference(request_key, claim_token, envelope);
END
$request$;

REVOKE ALL ON FUNCTION acd.preview_editorial_evaluation_request(text,text,text,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.preview_editorial_evaluation_request(text,text,text,text,uuid,jsonb) TO acd_preview_shadow_login;
