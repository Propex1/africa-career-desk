ALTER TABLE acd.candidate_accounts ADD COLUMN opted_in_at timestamptz;
-- A previous date-only preference cannot prove same-day ordering.
UPDATE acd.candidate_accounts SET opted_in_at = clock_timestamp() WHERE opted_in_on IS NOT NULL;
ALTER TABLE acd.candidate_accounts DROP COLUMN opted_in_on;
ALTER TABLE acd.candidate_accounts ADD CHECK ((alerts = 'off') = (opted_in_at IS NULL));
GRANT UPDATE (opted_in_at) ON acd.candidate_accounts TO acd_candidate_service;
GRANT SELECT (opted_in_at) ON acd.candidate_accounts TO acd_candidate_alert_worker;

ALTER TABLE acd.candidate_alert_batches
  DROP CONSTRAINT candidate_alert_batches_candidate_id_cadence_window_start_key;
ALTER TABLE acd.candidate_alert_batches ADD COLUMN request_key uuid;
ALTER TABLE acd.candidate_alert_batches ADD UNIQUE (candidate_id, request_key);

-- One first-seen marker per stable opportunity ID. Bootstrap and observations
-- without corroborating dates stay marked so later replay cannot notify them.
CREATE TABLE acd.candidate_publication_events (
  opportunity_id text PRIMARY KEY REFERENCES acd.opportunities(id),
  first_selected_at timestamptz
);
WITH RECURSIVE lineage(snapshot_id, parent_snapshot_id) AS (
  SELECT s.snapshot_id, s.parent_snapshot_id FROM acd.snapshot_syncs s
  JOIN acd.active_snapshot USING (snapshot_id)
  UNION ALL
  SELECT s.snapshot_id, s.parent_snapshot_id FROM acd.snapshot_syncs s
  JOIN lineage l ON s.snapshot_id = l.parent_snapshot_id
)
INSERT INTO acd.candidate_publication_events (opportunity_id)
SELECT DISTINCT j.opportunity_id FROM acd.shadow_public_jobs j JOIN lineage USING (snapshot_id);

GRANT SELECT, INSERT ON acd.candidate_publication_events TO acd_candidate_executor;
GRANT SELECT ON acd.shadow_public_jobs TO acd_candidate_executor;
GRANT SELECT ON acd.taxonomy_registry TO acd_candidate_executor;
GRANT EXECUTE ON FUNCTION acd.nonblank_string(jsonb), acd.valid_mapped_classification(jsonb, text, text)
  TO acd_candidate_executor;
REVOKE SELECT ON acd.candidate_publication_events FROM PUBLIC;
CREATE VIEW acd.current_candidate_publication_events WITH (security_barrier = true) AS
SELECT p.opportunity_id, p.first_selected_at
FROM acd.candidate_publication_events p JOIN acd.public_jobs j USING (opportunity_id);
GRANT SELECT ON acd.current_candidate_publication_events TO acd_candidate_alert_worker;

CREATE FUNCTION acd.record_candidate_publication_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  observed_at timestamptz := clock_timestamp();
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.snapshot_id = NEW.snapshot_id THEN
    RETURN NULL;
  END IF;
  INSERT INTO acd.candidate_publication_events (opportunity_id, first_selected_at)
  SELECT j.opportunity_id,
    CASE WHEN j.payload->>'publishedAt' = to_char(observed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') THEN observed_at END
  FROM acd.shadow_public_jobs j
  JOIN acd.reconciled_snapshots s USING (snapshot_id)
  WHERE j.snapshot_id = NEW.snapshot_id AND j.payload->>'status' = 'Active'
  ON CONFLICT (opportunity_id) DO NOTHING;
  RETURN NULL;
END;
$$;
ALTER FUNCTION acd.record_candidate_publication_events() OWNER TO acd_candidate_executor;
REVOKE EXECUTE ON FUNCTION acd.record_candidate_publication_events() FROM PUBLIC;
CREATE TRIGGER record_candidate_publication_events
AFTER INSERT OR UPDATE OF snapshot_id ON acd.active_snapshot
FOR EACH ROW EXECUTE FUNCTION acd.record_candidate_publication_events();

CREATE FUNCTION acd.candidate_last_deletion()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(max(sequence),0) FROM acd.candidate_deletions
  WHERE identity_key = current_setting('acd.candidate_identity', true)
    AND acd.candidate_privacy_ready()
$$;
ALTER FUNCTION acd.candidate_last_deletion() OWNER TO acd_candidate_executor;
REVOKE EXECUTE ON FUNCTION acd.candidate_last_deletion() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.candidate_last_deletion() TO acd_candidate_service;

CREATE OR REPLACE FUNCTION acd.delete_candidate(authenticated_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  candidate uuid;
  identity text := current_setting('acd.candidate_identity', true);
  deletion integer;
BEGIN
  IF NOT acd.candidate_privacy_ready() THEN
    RAISE EXCEPTION 'Candidate recovery is required' USING ERRCODE = '55000';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('acd-candidate:' || identity, 0));
  IF authenticated_at IS DISTINCT FROM nullif(current_setting('acd.candidate_authenticated', true), '')::timestamptz
    OR authenticated_at IS NULL OR authenticated_at > clock_timestamp()
    OR authenticated_at < clock_timestamp() - interval '5 minutes' THEN
    RAISE EXCEPTION 'Recent candidate authentication is required' USING ERRCODE = '42501';
  END IF;
  DELETE FROM acd.candidate_accounts
  WHERE identity_key = identity AND identity_since <= authenticated_at
    AND acd.candidate_identity_is_current(identity, authenticated_at)
  RETURNING id INTO candidate;
  IF candidate IS NULL THEN
    RETURN false;
  END IF;
  UPDATE acd.candidate_recovery SET deletion_sequence = deletion_sequence + 1
  RETURNING deletion_sequence INTO STRICT deletion;
  INSERT INTO acd.candidate_deletions VALUES (deletion, candidate, identity, date_trunc('milliseconds', clock_timestamp()));
  RETURN true;
END;
$$;
