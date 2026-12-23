CREATE ROLE acd_candidate_service NOLOGIN;
CREATE ROLE acd_candidate_alert_worker NOLOGIN;
CREATE ROLE acd_candidate_executor NOLOGIN;
CREATE ROLE acd_employer_intake NOLOGIN;
CREATE ROLE acd_employer_operator NOLOGIN;

-- Only the catalogue identity and applied sequence travel with a restore.
CREATE TABLE acd.candidate_recovery (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  catalogue_id uuid NOT NULL DEFAULT gen_random_uuid(),
  deletion_sequence integer NOT NULL DEFAULT 0 CHECK (deletion_sequence >= 0)
);
CREATE TABLE acd.candidate_privacy_ready (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton)
);
CREATE TABLE acd.candidate_deletions (
  sequence integer PRIMARY KEY CHECK (sequence > 0),
  candidate_id uuid NOT NULL UNIQUE,
  identity_key text NOT NULL CHECK (identity_key ~ '^[a-f0-9]{64}$'),
  deleted_at timestamptz NOT NULL
);
CREATE INDEX candidate_deletions_identity ON acd.candidate_deletions (identity_key, deleted_at DESC);
INSERT INTO acd.candidate_recovery DEFAULT VALUES;
INSERT INTO acd.candidate_privacy_ready DEFAULT VALUES;

CREATE TABLE acd.candidate_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_key text NOT NULL UNIQUE CHECK (identity_key ~ '^[a-f0-9]{64}$'),
  identity_since timestamptz NOT NULL,
  contact_email text,
  has_contact boolean GENERATED ALWAYS AS (contact_email IS NOT NULL) STORED,
  profile jsonb NOT NULL CHECK (jsonb_typeof(profile) = 'object'),
  career_interests text[] NOT NULL CHECK (cardinality(career_interests) > 0 AND array_position(career_interests, NULL) IS NULL),
  countries text[] NOT NULL CHECK (cardinality(countries) > 0 AND array_position(countries, NULL) IS NULL),
  experience text[] NOT NULL CHECK (cardinality(experience) > 0 AND array_position(experience, NULL) IS NULL),
  alerts text NOT NULL CHECK (alerts IN ('daily', 'weekly', 'off')),
  opted_in_on date,
  CHECK ((alerts = 'off') = (opted_in_on IS NULL)),
  CHECK (alerts = 'off' OR (contact_email IS NOT NULL AND length(contact_email) BETWEEN 3 AND 254))
);

CREATE TABLE acd.candidate_jobs (
  candidate_id uuid REFERENCES acd.candidate_accounts(id) ON DELETE CASCADE,
  opportunity_id text REFERENCES acd.opportunities(id),
  saved boolean NOT NULL,
  applied boolean NOT NULL,
  archived boolean NOT NULL,
  PRIMARY KEY (candidate_id, opportunity_id),
  CHECK (saved OR applied)
);
CREATE TABLE acd.candidate_job_requests (
  candidate_id uuid REFERENCES acd.candidate_accounts(id) ON DELETE CASCADE,
  request_key uuid,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  PRIMARY KEY (candidate_id, request_key)
);

CREATE TABLE acd.candidate_alert_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES acd.candidate_accounts(id) ON DELETE CASCADE,
  cadence text NOT NULL CHECK (cadence IN ('daily', 'weekly')),
  window_start date NOT NULL,
  snapshot_id uuid NOT NULL REFERENCES acd.board_snapshots(id),
  simulated_at timestamptz NOT NULL,
  UNIQUE (candidate_id, cadence, window_start),
  UNIQUE (candidate_id, id)
);
CREATE TABLE acd.candidate_alert_items (
  candidate_id uuid,
  opportunity_id text REFERENCES acd.opportunities(id),
  batch_id uuid NOT NULL,
  PRIMARY KEY (candidate_id, opportunity_id),
  FOREIGN KEY (candidate_id, batch_id) REFERENCES acd.candidate_alert_batches(candidate_id, id) ON DELETE CASCADE
);

CREATE TABLE acd.employer_enquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_key uuid NOT NULL UNIQUE,
  intent text NOT NULL CHECK (intent IN ('vacancy', 'promotion', 'recruitment')),
  contact_name text NOT NULL CHECK (length(contact_name) BETWEEN 1 AND 120),
  organisation text NOT NULL CHECK (length(organisation) BETWEEN 1 AND 160),
  contact_email text NOT NULL CHECK (length(contact_email) BETWEEN 3 AND 254 AND contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 4000),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  closed_at timestamptz
);

GRANT USAGE ON SCHEMA acd TO acd_candidate_service, acd_candidate_alert_worker,
  acd_candidate_executor, acd_employer_intake, acd_employer_operator;
GRANT SELECT ON acd.candidate_privacy_ready, acd.candidate_deletions TO acd_candidate_executor;
GRANT SELECT, UPDATE (deletion_sequence) ON acd.candidate_recovery TO acd_candidate_executor;
GRANT INSERT ON acd.candidate_deletions TO acd_candidate_executor;

CREATE FUNCTION acd.candidate_privacy_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT FROM acd.candidate_privacy_ready)
$$;

CREATE FUNCTION acd.candidate_identity_is_current(identity text, authenticated_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  SELECT acd.candidate_privacy_ready() AND NOT EXISTS (
    SELECT FROM acd.candidate_deletions d
    WHERE d.identity_key = identity AND d.deleted_at >= authenticated_at
  )
$$;

ALTER TABLE acd.candidate_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE acd.candidate_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE acd.candidate_job_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE acd.candidate_alert_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE acd.candidate_alert_items ENABLE ROW LEVEL SECURITY;

-- Only the trusted session-verifying server has a candidate service login.
-- Use transaction-local settings so a pooled connection cannot retain a user.
CREATE POLICY candidate_own_account ON acd.candidate_accounts TO acd_candidate_service
  USING (identity_key = current_setting('acd.candidate_identity', true)
    AND identity_since <= nullif(current_setting('acd.candidate_authenticated', true), '')::timestamptz
    AND acd.candidate_identity_is_current(identity_key,
      nullif(current_setting('acd.candidate_authenticated', true), '')::timestamptz));
CREATE POLICY candidate_own_jobs ON acd.candidate_jobs TO acd_candidate_service
  USING (EXISTS (SELECT FROM acd.candidate_accounts a WHERE a.id = candidate_id));
CREATE POLICY candidate_own_job_requests ON acd.candidate_job_requests TO acd_candidate_service
  USING (EXISTS (SELECT FROM acd.candidate_accounts a WHERE a.id = candidate_id));
CREATE POLICY candidate_alert_accounts ON acd.candidate_accounts FOR SELECT TO acd_candidate_alert_worker
  USING (acd.candidate_privacy_ready());
CREATE POLICY candidate_alert_batches ON acd.candidate_alert_batches TO acd_candidate_alert_worker
  USING (acd.candidate_privacy_ready());
CREATE POLICY candidate_alert_items ON acd.candidate_alert_items TO acd_candidate_alert_worker
  USING (acd.candidate_privacy_ready());
CREATE POLICY candidate_executor_accounts ON acd.candidate_accounts TO acd_candidate_executor USING (true);

GRANT SELECT, INSERT, UPDATE (profile, contact_email, career_interests, countries, experience, alerts, opted_in_on)
  ON acd.candidate_accounts TO acd_candidate_service;
GRANT SELECT, INSERT, UPDATE, DELETE ON acd.candidate_jobs TO acd_candidate_service;
GRANT SELECT, INSERT ON acd.candidate_job_requests TO acd_candidate_service;
GRANT SELECT (id, has_contact, career_interests, countries, experience, alerts, opted_in_on)
  ON acd.candidate_accounts TO acd_candidate_alert_worker;
GRANT SELECT, INSERT ON acd.candidate_alert_batches, acd.candidate_alert_items TO acd_candidate_alert_worker;
GRANT SELECT (id, identity_key, identity_since), UPDATE (id), DELETE ON acd.candidate_accounts TO acd_candidate_executor;

GRANT SELECT ON acd.public_snapshot, acd.public_jobs TO acd_candidate_service, acd_candidate_alert_worker;
GRANT SELECT ON acd.taxonomy_registry TO acd_candidate_service, acd_candidate_alert_worker;
GRANT EXECUTE ON FUNCTION acd.nonblank_string(jsonb), acd.valid_mapped_classification(jsonb, text, text)
  TO acd_candidate_service, acd_candidate_alert_worker;
GRANT SELECT ON acd.active_snapshot, acd.snapshot_syncs, acd.reconciled_snapshots TO acd_candidate_executor;
GRANT UPDATE (singleton) ON acd.active_snapshot TO acd_candidate_executor;
GRANT UPDATE (reconciled_at) ON acd.snapshot_syncs TO acd_candidate_executor;

CREATE FUNCTION acd.delete_candidate(authenticated_at timestamptz)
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

CREATE FUNCTION acd.lock_candidate_alert_account(target uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT acd.candidate_privacy_ready() THEN
    RAISE EXCEPTION 'Candidate recovery is required' USING ERRCODE = '55000';
  END IF;
  PERFORM id FROM acd.candidate_accounts WHERE id = target FOR UPDATE;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION acd.lock_candidate_alert_catalogue()
RETURNS uuid LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.snapshot_id FROM acd.active_snapshot a
  JOIN acd.snapshot_syncs s USING (snapshot_id)
  JOIN acd.reconciled_snapshots r USING (snapshot_id)
  WHERE current_setting('transaction_isolation') = 'read committed'
  FOR SHARE OF a, s
$$;

GRANT SELECT, INSERT ON acd.employer_enquiries TO acd_candidate_executor;
GRANT SELECT, UPDATE (closed_at), DELETE ON acd.employer_enquiries TO acd_employer_operator;
CREATE FUNCTION acd.submit_employer_enquiry(key uuid, kind text, contact text, company text, email text, body text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  enquiry acd.employer_enquiries%ROWTYPE;
BEGIN
  INSERT INTO acd.employer_enquiries (request_key, intent, contact_name, organisation, contact_email, message)
  VALUES (key, kind, btrim(contact), btrim(company), btrim(email), btrim(body))
  ON CONFLICT (request_key) DO NOTHING
  RETURNING * INTO enquiry;
  IF FOUND THEN
    RETURN enquiry.id;
  END IF;
  SELECT * INTO STRICT enquiry FROM acd.employer_enquiries WHERE request_key = key;
  IF (enquiry.intent, enquiry.contact_name, enquiry.organisation, enquiry.contact_email, enquiry.message)
    IS DISTINCT FROM (kind, btrim(contact), btrim(company), btrim(email), btrim(body)) THEN
    RAISE EXCEPTION 'Enquiry request conflicts with an earlier request' USING ERRCODE = '23505';
  END IF;
  RETURN enquiry.id;
END;
$$;

ALTER FUNCTION acd.candidate_privacy_ready() OWNER TO acd_candidate_executor;
ALTER FUNCTION acd.candidate_identity_is_current(text, timestamptz) OWNER TO acd_candidate_executor;
ALTER FUNCTION acd.delete_candidate(timestamptz) OWNER TO acd_candidate_executor;
ALTER FUNCTION acd.lock_candidate_alert_account(uuid) OWNER TO acd_candidate_executor;
ALTER FUNCTION acd.lock_candidate_alert_catalogue() OWNER TO acd_candidate_executor;
ALTER FUNCTION acd.submit_employer_enquiry(uuid, text, text, text, text, text) OWNER TO acd_candidate_executor;
REVOKE EXECUTE ON FUNCTION acd.candidate_privacy_ready(), acd.candidate_identity_is_current(text, timestamptz),
  acd.delete_candidate(timestamptz), acd.lock_candidate_alert_account(uuid), acd.lock_candidate_alert_catalogue(),
  acd.submit_employer_enquiry(uuid, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.candidate_privacy_ready() TO acd_candidate_service, acd_candidate_alert_worker;
GRANT EXECUTE ON FUNCTION acd.candidate_identity_is_current(text, timestamptz), acd.delete_candidate(timestamptz)
  TO acd_candidate_service;
GRANT EXECUTE ON FUNCTION acd.lock_candidate_alert_account(uuid), acd.lock_candidate_alert_catalogue()
  TO acd_candidate_alert_worker;
GRANT EXECUTE ON FUNCTION acd.submit_employer_enquiry(uuid, text, text, text, text, text) TO acd_employer_intake;
