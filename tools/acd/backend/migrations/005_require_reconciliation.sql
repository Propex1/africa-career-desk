CREATE VIEW acd.reconciled_snapshots AS
SELECT s.snapshot_id, s.parent_snapshot_id
FROM acd.snapshot_syncs s
JOIN acd.board_snapshots b ON b.id = s.snapshot_id
WHERE s.reconciliation->'version' = '1'::jsonb
  AND s.reconciliation->'ok' = 'true'::jsonb
  AND s.reconciliation->>'snapshotId' = b.id::text
  AND s.reconciliation->>'sourceHash' = b.payload_hash
  AND s.reconciliation->>'sourceCommit' = b.source_commit
  AND s.reconciliation->>'projectionDate' = to_char(b.projection_date, 'YYYY-MM-DD');

-- Preserve every imported snapshot and proposal. A previously selected legacy
-- import has no passing report and must be staged and reconciled explicitly.
DELETE FROM acd.active_snapshot a
WHERE NOT EXISTS (SELECT 1 FROM acd.reconciled_snapshots r WHERE r.snapshot_id = a.snapshot_id);

ALTER TABLE acd.active_snapshot ADD CONSTRAINT active_snapshot_is_staged
  FOREIGN KEY (snapshot_id) REFERENCES acd.snapshot_syncs(snapshot_id);

CREATE OR REPLACE FUNCTION acd.check_shadow_selection() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  predecessor uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    predecessor := OLD.snapshot_id;
  END IF;
  PERFORM 1
  FROM acd.reconciled_snapshots r
  WHERE r.snapshot_id = NEW.snapshot_id
    AND (predecessor = NEW.snapshot_id OR r.parent_snapshot_id IS NOT DISTINCT FROM predecessor)
  FOR SHARE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shadow selection requires passing reconciliation and the expected predecessor' USING ERRCODE = '55000';
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION acd.prevent_shadow_selection_reset() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Shadow selection cannot be cleared to bypass the expected predecessor' USING ERRCODE = '55000';
END;
$$;
REVOKE EXECUTE ON FUNCTION acd.prevent_shadow_selection_reset() FROM PUBLIC;
CREATE TRIGGER prevent_shadow_selection_delete BEFORE DELETE ON acd.active_snapshot
FOR EACH ROW EXECUTE FUNCTION acd.prevent_shadow_selection_reset();
CREATE TRIGGER prevent_shadow_selection_truncate BEFORE TRUNCATE ON acd.active_snapshot
FOR EACH STATEMENT EXECUTE FUNCTION acd.prevent_shadow_selection_reset();

CREATE VIEW acd.reconciled_selection AS
SELECT a.snapshot_id FROM acd.active_snapshot a
JOIN acd.reconciled_snapshots r USING (snapshot_id);

CREATE OR REPLACE VIEW acd.public_snapshot WITH (security_barrier = true) AS
SELECT snapshot_id FROM acd.reconciled_selection
WHERE current_setting('transaction_isolation') = 'read committed';

GRANT SELECT ON acd.reconciled_selection TO acd_phase1_proposal_executor;

CREATE FUNCTION acd.check_proposal_reconciled_selection() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM acd.reconciled_selection WHERE snapshot_id = NEW.snapshot_id) THEN
    RAISE EXCEPTION 'Proposal requires a reconciled current snapshot' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION acd.check_proposal_reconciled_selection() FROM PUBLIC;
CREATE TRIGGER check_proposal_reconciled_selection BEFORE INSERT ON acd.classification_proposals
FOR EACH ROW EXECUTE FUNCTION acd.check_proposal_reconciled_selection();

CREATE FUNCTION acd.prevent_shadow_lineage_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Staged snapshot lineage and decisions are immutable' USING ERRCODE = '55000';
END;
$$;
REVOKE EXECUTE ON FUNCTION acd.prevent_shadow_lineage_change() FROM PUBLIC;
CREATE TRIGGER prevent_shadow_lineage_change
BEFORE UPDATE OF snapshot_id, parent_snapshot_id, decisions, changes, staged_by, staged_at
OR DELETE ON acd.snapshot_syncs
FOR EACH ROW EXECUTE FUNCTION acd.prevent_shadow_lineage_change();
CREATE TRIGGER prevent_shadow_lineage_truncate BEFORE TRUNCATE ON acd.snapshot_syncs
FOR EACH STATEMENT EXECUTE FUNCTION acd.prevent_shadow_lineage_change();
