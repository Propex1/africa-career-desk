-- Install only on the isolated owner Preview database. Admissions remain empty.
DO $guard$ BEGIN
  IF current_database()<>'acd_preview' OR current_user<>'acd_preview_migrator' THEN
    RAISE EXCEPTION 'Expected isolated ACD preview publication storage';
  END IF;
END $guard$;

CREATE ROLE acd_preview_catalogue_publisher NOLOGIN;
GRANT USAGE ON SCHEMA acd TO acd_preview_catalogue_publisher;
GRANT SELECT ON acd.reconciled_selection, acd.reconciled_snapshots, acd.shadow_public_jobs,
  acd.active_snapshot, acd.daily_shadow_items, acd.daily_shadow_runs, acd.daily_shadow_morning_checks,
  acd.editorial_discoveries, acd.editorial_discovery_revisions, acd.editorial_state,
  acd.editorial_decisions, acd.editorial_proposals, acd.preview_editorial_evaluation_scope TO acd_preview_catalogue_publisher;
GRANT SELECT, INSERT ON acd.board_snapshots, acd.opportunities, acd.opportunity_revisions,
  acd.board_memberships, acd.url_aliases, acd.snapshot_syncs TO acd_preview_catalogue_publisher;
GRANT UPDATE (reconciliation,reconciled_at) ON acd.snapshot_syncs TO acd_preview_catalogue_publisher;
-- A lockable column. The release credential has no update right on snapshot_id.
GRANT UPDATE (singleton) ON acd.active_snapshot TO acd_preview_catalogue_publisher;
GRANT SELECT ON acd.taxonomy_registry TO acd_preview_catalogue_publisher;
GRANT EXECUTE ON FUNCTION acd.lock_editorial_case(text), acd.editorial_excerpts(jsonb,jsonb),
  acd.editorial_hash(jsonb), acd.nonblank_string(jsonb), acd.valid_mapped_classification(jsonb,text,text)
  TO acd_preview_catalogue_publisher;

CREATE TABLE acd.preview_catalogue_release_approvals (
  digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
  parent uuid NOT NULL REFERENCES acd.board_snapshots(id),
  source_hash text NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
  additions jsonb NOT NULL CHECK (jsonb_typeof(additions)='array' AND jsonb_array_length(additions) BETWEEN 1 AND 15),
  expires_at timestamptz NOT NULL,
  selected_snapshot uuid REFERENCES acd.board_snapshots(id),
  selected_at timestamptz,
  CHECK ((selected_at IS NULL) = (selected_snapshot IS NULL))
);
REVOKE ALL ON acd.preview_catalogue_release_approvals FROM PUBLIC, acd_preview_catalogue_publisher;

CREATE FUNCTION acd.activate_preview_catalogue_release(approval_key text, target uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $release$
DECLARE
  current_snapshot uuid;
  approved acd.preview_catalogue_release_approvals%ROWTYPE;
  proposed jsonb;
BEGIN
  IF current_database()<>'acd_preview' OR NOT pg_has_role(session_user,'acd_preview_catalogue_publisher','USAGE') THEN
    RAISE EXCEPTION 'Restricted preview catalogue publisher required' USING ERRCODE='42501';
  END IF;
  SELECT snapshot_id INTO current_snapshot FROM acd.active_snapshot WHERE singleton FOR UPDATE;
  SELECT * INTO approved FROM acd.preview_catalogue_release_approvals
    WHERE digest=approval_key AND selected_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR current_snapshot IS DISTINCT FROM approved.parent OR NOT EXISTS (
    SELECT 1 FROM acd.reconciled_snapshots r JOIN acd.board_snapshots b ON b.id=r.snapshot_id
    WHERE r.snapshot_id=target AND r.parent_snapshot_id=approved.parent AND b.payload_hash=approved.source_hash
  ) THEN RAISE EXCEPTION 'Preview publication requires an active exact approval and passing reconciliation' USING ERRCODE='42501'; END IF;

  SELECT coalesce(jsonb_agg(r.payload ORDER BY m.ordinal),'[]'::jsonb) INTO proposed
  FROM acd.opportunity_revisions r JOIN acd.board_memberships m USING(snapshot_id,opportunity_id)
  WHERE r.snapshot_id=target AND m.section='Jobs' AND NOT EXISTS (
    SELECT 1 FROM acd.opportunity_revisions p WHERE p.snapshot_id=approved.parent AND p.opportunity_id=r.opportunity_id);
  IF proposed<>approved.additions
    OR EXISTS (SELECT 1 FROM acd.opportunity_revisions p LEFT JOIN acd.opportunity_revisions r
      ON r.snapshot_id=target AND r.opportunity_id=p.opportunity_id
      WHERE p.snapshot_id=approved.parent AND r.payload IS DISTINCT FROM p.payload)
    OR (SELECT count(*) FROM acd.opportunity_revisions WHERE snapshot_id=target)
       <> (SELECT count(*) FROM acd.opportunity_revisions WHERE snapshot_id=approved.parent)+jsonb_array_length(approved.additions)
    OR EXISTS (SELECT 1 FROM acd.board_memberships p LEFT JOIN acd.board_memberships m
      ON m.snapshot_id=target AND m.opportunity_id=p.opportunity_id AND m.section=p.section
      WHERE p.snapshot_id=approved.parent AND m.ordinal IS DISTINCT FROM
        p.ordinal+CASE WHEN p.section='Jobs' THEN jsonb_array_length(approved.additions) ELSE 0 END)
    OR (SELECT count(*) FROM acd.board_memberships WHERE snapshot_id=target)
       <> (SELECT count(*) FROM acd.board_memberships WHERE snapshot_id=approved.parent)+jsonb_array_length(approved.additions)
    OR (SELECT coalesce(jsonb_object_agg(original_slug,destination_slug),'{}'::jsonb) FROM acd.url_aliases WHERE snapshot_id=target)
       <> (SELECT coalesce(jsonb_object_agg(original_slug,destination_slug),'{}'::jsonb) FROM acd.url_aliases WHERE snapshot_id=approved.parent)
  THEN RAISE EXCEPTION 'Preview snapshot differs from the approved add-only publication' USING ERRCODE='42501'; END IF;

  UPDATE acd.active_snapshot SET snapshot_id=target WHERE singleton;
  UPDATE acd.preview_catalogue_release_approvals SET selected_snapshot=target,selected_at=clock_timestamp() WHERE digest=approval_key;
END $release$;
REVOKE EXECUTE ON FUNCTION acd.activate_preview_catalogue_release(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.activate_preview_catalogue_release(text,uuid) TO acd_preview_catalogue_publisher;
