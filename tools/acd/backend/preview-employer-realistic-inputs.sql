-- Apply as one transaction using the dedicated owner-review migrator.
DO $guard$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR current_setting('server_version_num')::int / 10000 <> 17
    OR to_regprocedure('acd.submit_preview_employer_enquiry(uuid,uuid,text,text,text,jsonb,jsonb)') IS NULL
    OR to_regclass('acd.preview_employer_mail') IS NULL THEN
    RAISE EXCEPTION 'Expected the isolated employer preview database';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION acd.submit_preview_employer_enquiry(
  key uuid, proposed_receipt uuid, fingerprint text, client_key text, email_key text,
  enquiry jsonb, mail jsonb
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  saved acd.employer_enquiries%ROWTYPE;
  kind text := enquiry->>'intent';
  address text := enquiry->>'contactEmail';
  link text := enquiry->>'vacancyLink';
  affected integer;
BEGIN
  IF key IS NULL OR proposed_receipt IS NULL OR fingerprint IS NULL OR client_key IS NULL OR email_key IS NULL
    OR fingerprint !~ '^[0-9a-f]{64}$' OR client_key !~ '^[0-9a-f]{64}$' OR email_key !~ '^[0-9a-f]{64}$'
    OR kind IS NULL OR kind NOT IN ('vacancy', 'promotion')
    OR address IS NULL OR address !~ '^[^@[:space:]]+@([a-z0-9-]+\.)+[a-z][a-z0-9-]*$'
    OR (kind = 'vacancy' AND link IS NULL)
    OR (link IS NOT NULL AND link !~ '^https://([a-z0-9-]+\.)+[a-z][a-z0-9-]*(:[0-9]{1,5})?([/?#]|$)')
    OR jsonb_typeof(mail) IS DISTINCT FROM 'array' OR jsonb_array_length(mail) <> 2 THEN
    RAISE EXCEPTION 'Invalid preview enquiry' USING ERRCODE='23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('acd-preview-employer-request:' || key, 0));
  SELECT * INTO saved FROM acd.employer_enquiries WHERE request_key=key;
  IF NOT FOUND THEN
    SELECT e.* INTO saved FROM acd.preview_employer_request_aliases a
    JOIN acd.employer_enquiries e ON e.id=a.receipt
    WHERE a.request_key=key AND a.expires_at>statement_timestamp();
  END IF;
  IF FOUND THEN
    IF saved.preview_fingerprint IS DISTINCT FROM fingerprint THEN
      RAISE EXCEPTION 'Enquiry request conflicts with an earlier request' USING ERRCODE='23505';
    END IF;
    RETURN saved.id;
  END IF;

  IF NOT acd.reserve_preview_employer_limit('network:' || client_key, 600, 8) THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('acd-preview-employer-payload:' || fingerprint, 0));
  SELECT * INTO saved FROM acd.employer_enquiries
    WHERE preview_fingerprint=fingerprint AND received_at >= statement_timestamp()-interval '24 hours'
    ORDER BY received_at DESC LIMIT 1;
  IF FOUND THEN
    INSERT INTO acd.preview_employer_request_aliases(request_key,receipt,expires_at)
      VALUES(key,saved.id,statement_timestamp()+interval '24 hours')
      ON CONFLICT (request_key) DO UPDATE SET receipt=excluded.receipt,expires_at=excluded.expires_at;
    RETURN saved.id;
  END IF;

  IF NOT acd.reserve_preview_employer_limit('mailbox:' || email_key, 3600, 4)
    OR NOT acd.reserve_preview_employer_limit('total', 86400, 60) THEN RETURN NULL; END IF;
  DELETE FROM acd.preview_employer_limits WHERE ctid IN (
    SELECT ctid FROM acd.preview_employer_limits WHERE expires_at <= statement_timestamp() LIMIT 30 FOR UPDATE SKIP LOCKED
  );
  DELETE FROM acd.preview_employer_request_aliases WHERE ctid IN (
    SELECT ctid FROM acd.preview_employer_request_aliases WHERE expires_at <= statement_timestamp() LIMIT 30 FOR UPDATE SKIP LOCKED
  );
  INSERT INTO acd.employer_enquiries (id,request_key,preview_fingerprint,intent,contact_name,organisation,contact_email,message,vacancy_url)
    VALUES(proposed_receipt,key,fingerprint,kind,enquiry->>'contactName',enquiry->>'organisation',address,enquiry->>'message',link);
  INSERT INTO acd.preview_employer_mail(receipt,kind,sender,recipient,subject,body)
    SELECT proposed_receipt,m.kind,m.sender,m.recipient,m.subject,m.body
    FROM jsonb_to_recordset(mail) AS m(kind text,sender text,recipient text,subject text,body text)
    WHERE m.kind='notification' OR (m.kind='acknowledgement' AND m.recipient=address);
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 2 THEN RAISE EXCEPTION 'Invalid queued messages' USING ERRCODE='23514'; END IF;
  RETURN proposed_receipt;
END
$$;

ALTER TABLE acd.preview_employer_mail
  ADD COLUMN live_test_attempts smallint NOT NULL DEFAULT 0 CHECK (live_test_attempts BETWEEN 0 AND 3),
  ADD COLUMN live_test_available_at timestamptz,
  ADD COLUMN live_test_sent_at timestamptz;

CREATE FUNCTION acd.claim_preview_employer_live_test(target uuid, verified_address text, verified_subject text, email_key text)
RETURNS TABLE(kind text,subject text,body text,attempt integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF email_key IS NULL OR email_key !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('acd-preview-employer-live:' || target, 0));
  PERFORM e.id FROM acd.employer_enquiries e JOIN acd_preview_multi_identity."user" u
    ON u.id=verified_subject AND u.email=verified_address AND u."emailVerified"
    WHERE e.id=target AND e.contact_email=verified_address AND e.preview_fingerprint IS NOT NULL
      AND e.received_at>=statement_timestamp()-interval '1 hour';
  IF NOT FOUND THEN RETURN; END IF;

  -- Count a pair once. A retry reuses the same provider idempotency keys.
  IF NOT EXISTS (SELECT FROM acd.preview_employer_mail m WHERE m.receipt=target AND m.live_test_attempts>0) THEN
    IF NOT acd.reserve_preview_employer_limit('live-mailbox:' || email_key,86400,2)
      OR NOT acd.reserve_preview_employer_limit('live-total',86400,3) THEN
      RAISE EXCEPTION 'Preview live email budget reached' USING ERRCODE='P0429';
    END IF;
  END IF;
  RETURN QUERY
    UPDATE acd.preview_employer_mail m
    SET live_test_attempts=m.live_test_attempts+1,live_test_available_at=statement_timestamp()+interval '2 minutes'
    WHERE m.receipt=target AND m.live_test_sent_at IS NULL AND m.live_test_attempts<3
      AND (m.live_test_available_at IS NULL OR m.live_test_available_at<=statement_timestamp())
    RETURNING m.kind,m.subject,m.body,m.live_test_attempts::integer;
END
$$;

CREATE FUNCTION acd.finish_preview_employer_live_test(target uuid, mail_kind text, claimed_attempt integer, accepted boolean)
RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  UPDATE acd.preview_employer_mail SET
    live_test_sent_at=CASE WHEN accepted THEN statement_timestamp() ELSE NULL END,
    live_test_available_at=CASE WHEN accepted THEN NULL ELSE statement_timestamp()+interval '30 seconds' END
  WHERE receipt=target AND kind=mail_kind AND live_test_attempts=claimed_attempt AND live_test_sent_at IS NULL
$$;

CREATE FUNCTION acd.status_preview_employer_live_test(target uuid, verified_address text, verified_subject text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN count(*)<>2 THEN 'unavailable'
    WHEN bool_and(m.live_test_sent_at IS NOT NULL) THEN 'sent'
    WHEN bool_or(m.live_test_attempts=3 AND m.live_test_sent_at IS NULL
      AND m.live_test_available_at<=statement_timestamp()) THEN 'exhausted'
    ELSE 'pending' END
  FROM acd.employer_enquiries e JOIN acd.preview_employer_mail m ON m.receipt=e.id
    JOIN acd_preview_multi_identity."user" u ON u.id=verified_subject AND u.email=verified_address AND u."emailVerified"
  WHERE e.id=target AND e.contact_email=verified_address AND e.preview_fingerprint IS NOT NULL
    AND e.received_at>=statement_timestamp()-interval '1 hour'
$$;

REVOKE ALL ON FUNCTION acd.claim_preview_employer_live_test(uuid,text,text,text),
  acd.finish_preview_employer_live_test(uuid,text,integer,boolean), acd.status_preview_employer_live_test(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.claim_preview_employer_live_test(uuid,text,text,text),
  acd.finish_preview_employer_live_test(uuid,text,integer,boolean), acd.status_preview_employer_live_test(uuid,text,text)
  TO acd_preview_employer_login;
