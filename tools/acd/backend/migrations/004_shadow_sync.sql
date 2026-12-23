CREATE TABLE acd.snapshot_syncs (
  snapshot_id uuid PRIMARY KEY REFERENCES acd.board_snapshots(id),
  parent_snapshot_id uuid REFERENCES acd.board_snapshots(id),
  decisions jsonb NOT NULL,
  changes jsonb NOT NULL,
  staged_by name NOT NULL DEFAULT session_user,
  staged_at timestamptz NOT NULL DEFAULT now(),
  reconciliation jsonb,
  reconciled_at timestamptz,
  CHECK (parent_snapshot_id IS DISTINCT FROM snapshot_id),
  CHECK ((reconciliation IS NULL) = (reconciled_at IS NULL))
);

-- Reconciliation uses the same public projection as the serving view. The
-- unscoped view is for the shadow operator only.
CREATE VIEW acd.shadow_public_jobs WITH (security_barrier = true) AS
SELECT m.snapshot_id, m.opportunity_id, m.ordinal, r.classification_input_revision,
       CASE WHEN acd.valid_mapped_classification(r.payload->'careerClassification', '2026-11-28', 'approved')
            THEN r.payload ELSE r.payload - 'careerClassification' END AS payload
FROM acd.board_memberships m
JOIN acd.opportunity_revisions r USING (snapshot_id, opportunity_id)
WHERE m.section = 'Jobs'
  AND r.payload->>'boardSection' = 'Jobs'
  AND coalesce(r.payload->>'publicationStatus', 'live') = 'live'
  AND coalesce(r.payload->>'lifecycleStatus', 'active') <> 'closed';

CREATE OR REPLACE VIEW acd.public_jobs WITH (security_barrier = true) AS
SELECT jobs.*
FROM acd.public_snapshot active
JOIN acd.shadow_public_jobs jobs USING (snapshot_id);

-- Actual pointer writes, including the Phase 1 upsert, must obey the gate.
-- Reconciliation and selection are separate explicit local operator actions.
CREATE FUNCTION acd.check_shadow_selection() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  predecessor uuid;
  passed boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    predecessor := OLD.snapshot_id;
    IF predecessor = NEW.snapshot_id THEN
      RETURN NULL;
    END IF;
  END IF;
  SELECT (s.reconciliation->'ok' = 'true'::jsonb
      AND s.reconciliation->>'sourceHash' = b.payload_hash
      AND s.reconciliation->>'snapshotId' = b.id::text) INTO passed
  FROM acd.snapshot_syncs s
  JOIN acd.board_snapshots b ON b.id = s.snapshot_id
  WHERE s.snapshot_id = NEW.snapshot_id
    AND s.parent_snapshot_id IS NOT DISTINCT FROM predecessor
  FOR SHARE OF s;
  IF passed IS TRUE THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM acd.snapshot_syncs WHERE snapshot_id IN (NEW.snapshot_id, predecessor)) THEN
    RAISE EXCEPTION 'Shadow selection requires passing reconciliation and the expected predecessor' USING ERRCODE = '55000';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION acd.check_shadow_selection() FROM PUBLIC;
CREATE TRIGGER check_shadow_selection
AFTER INSERT OR UPDATE ON acd.active_snapshot
FOR EACH ROW EXECUTE FUNCTION acd.check_shadow_selection();

CREATE INDEX snapshot_syncs_parent_idx ON acd.snapshot_syncs (parent_snapshot_id);

CREATE FUNCTION acd.protect_shadow_snapshot_rows() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  before_id uuid;
  after_id uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    before_id := OLD.snapshot_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    after_id := NEW.snapshot_id;
  END IF;
  IF EXISTS (
    SELECT 1 FROM acd.snapshot_syncs
    WHERE snapshot_id IN (before_id, after_id) OR parent_snapshot_id IN (before_id, after_id)
  ) THEN
    RAISE EXCEPTION 'Staged catalogue rows are immutable' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION acd.protect_shadow_snapshot_rows() FROM PUBLIC;
CREATE TRIGGER protect_shadow_revisions
BEFORE INSERT OR UPDATE OR DELETE ON acd.opportunity_revisions
FOR EACH ROW EXECUTE FUNCTION acd.protect_shadow_snapshot_rows();
CREATE TRIGGER protect_shadow_memberships
BEFORE INSERT OR UPDATE OR DELETE ON acd.board_memberships
FOR EACH ROW EXECUTE FUNCTION acd.protect_shadow_snapshot_rows();
CREATE TRIGGER protect_shadow_redirects
BEFORE INSERT OR UPDATE OR DELETE ON acd.url_aliases
FOR EACH ROW EXECUTE FUNCTION acd.protect_shadow_snapshot_rows();
