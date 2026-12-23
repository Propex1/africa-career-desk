-- Apply as one transaction using the isolated preview migrator.
DO $guard$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR current_setting('server_version_num')::int/10000 <> 17
    OR to_regclass('acd.preview_employer_mail') IS NULL
    OR to_regprocedure('acd.claim_preview_employer_live_test(uuid,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Expected the isolated employer preview outbox';
  END IF;
END
$guard$;

ALTER TABLE acd.preview_employer_mail
  ADD COLUMN delivery_requested_at timestamptz,
  ADD COLUMN delivery_attempts smallint NOT NULL DEFAULT 0 CHECK (delivery_attempts BETWEEN 0 AND 4),
  ADD COLUMN delivery_available_at timestamptz,
  ADD COLUMN provider_accepted_at timestamptz,
  ADD COLUMN delivery_failed_at timestamptz;

CREATE INDEX preview_employer_due_delivery ON acd.preview_employer_mail(delivery_available_at)
  WHERE delivery_requested_at IS NOT NULL AND provider_accepted_at IS NULL AND delivery_failed_at IS NULL;

CREATE TABLE acd.preview_employer_delivery_attempts (
  receipt uuid NOT NULL,
  kind text NOT NULL,
  attempt smallint NOT NULL,
  started_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started','accepted','retryable','rejected')),
  provider_http_status integer CHECK (provider_http_status BETWEEN 100 AND 599),
  provider_code text CHECK (provider_code ~ '^[a-z0-9_]{1,64}$'),
  provider_message_id text CHECK (provider_message_id ~ '^[a-zA-Z0-9_-]{1,100}$'),
  PRIMARY KEY(receipt,kind,attempt),
  FOREIGN KEY(receipt,kind) REFERENCES acd.preview_employer_mail(receipt,kind) ON DELETE CASCADE
);

CREATE FUNCTION acd.submit_preview_employer_with_delivery(
  key uuid, proposed_receipt uuid, fingerprint text, client_key text, email_key text, enquiry jsonb, mail jsonb, approve_delivery boolean
)
RETURNS TABLE(receipt uuid,delivery text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  saved uuid := acd.submit_preview_employer_enquiry(key,proposed_receipt,fingerprint,client_key,email_key,enquiry,mail);
BEGIN
  IF saved IS NULL THEN RETURN; END IF;
  IF approve_delivery IS NOT TRUE THEN RETURN QUERY SELECT saved,'restricted'::text; RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('acd-employer-delivery:' || saved,0));

  IF EXISTS (SELECT FROM acd.preview_employer_mail m WHERE m.receipt=saved AND m.delivery_requested_at IS NOT NULL) THEN
    RETURN QUERY SELECT saved,CASE
      WHEN bool_and(m.provider_accepted_at IS NOT NULL) THEN 'sent'
      WHEN bool_or(m.provider_accepted_at IS NULL AND (m.delivery_failed_at IS NOT NULL
        OR m.delivery_requested_at<statement_timestamp()-interval '12 hours'
        OR (m.delivery_attempts>=4 AND m.delivery_available_at<=statement_timestamp()))) THEN 'failed'
      ELSE 'queued' END
    FROM acd.preview_employer_mail m WHERE m.receipt=saved;
    RETURN;
  END IF;
  IF NOT acd.reserve_preview_employer_limit('automatic-mail:mailbox:' || email_key,86400,4)
    OR NOT acd.reserve_preview_employer_limit('automatic-mail:total',86400,10) THEN
    RETURN QUERY SELECT saved,'limited'::text; RETURN;
  END IF;
  -- An explicit resubmission of a previously simulated request can use the original receipt.
  UPDATE acd.preview_employer_mail m SET
    sender=template.sender,recipient=template.recipient,subject=template.subject,
    body=replace(template.body,'Reference: ' || proposed_receipt,'Reference: ' || saved),
    delivery_requested_at=statement_timestamp(),delivery_available_at=statement_timestamp()
  FROM jsonb_to_recordset(mail) AS template(kind text,sender text,recipient text,subject text,body text)
  WHERE m.receipt=saved AND m.kind=template.kind AND m.delivery_requested_at IS NULL;
  RETURN QUERY SELECT saved,'queued'::text;
END
$$;

CREATE OR REPLACE FUNCTION acd.claim_preview_employer_mail(target uuid)
RETURNS TABLE(kind text,sender text,recipient text,subject text,body text,attempt integer)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  WITH claimable AS (
    SELECT m.receipt,m.kind FROM acd.preview_employer_mail m
    WHERE m.receipt=target AND m.delivery_requested_at IS NULL AND m.simulated_at IS NULL
      AND m.attempts<5 AND m.available_at<=statement_timestamp()
    ORDER BY m.kind FOR UPDATE SKIP LOCKED
  )
  UPDATE acd.preview_employer_mail m SET attempts=m.attempts+1,available_at=statement_timestamp()+interval '2 minutes'
  FROM claimable c WHERE m.receipt=c.receipt AND m.kind=c.kind
  RETURNING m.kind,m.sender,m.recipient,m.subject,m.body,m.attempts
$$;

CREATE FUNCTION acd.claim_preview_employer_delivery(target uuid, approved text[], notification text)
RETURNS TABLE(receipt uuid,kind text,sender text,recipient text,subject text,body text,attempt integer)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  WITH due AS (
    SELECT m.receipt,m.kind FROM acd.preview_employer_mail m JOIN acd.employer_enquiries e ON e.id=m.receipt
    WHERE (target IS NULL OR m.receipt=target) AND e.contact_email=ANY(approved)
      AND m.recipient=CASE WHEN m.kind='notification' THEN notification ELSE e.contact_email END
      AND m.delivery_available_at<=statement_timestamp()
      AND m.delivery_requested_at>=statement_timestamp()-interval '12 hours'
      AND m.provider_accepted_at IS NULL AND m.delivery_failed_at IS NULL AND m.delivery_attempts<4
    ORDER BY m.delivery_available_at,m.receipt,m.kind LIMIT 2 FOR UPDATE OF m SKIP LOCKED
  ), leased AS (
    UPDATE acd.preview_employer_mail m SET
      delivery_attempts=m.delivery_attempts+1,delivery_available_at=statement_timestamp()+interval '1 minute'
    FROM due d WHERE m.receipt=d.receipt AND m.kind=d.kind
    RETURNING m.*
  ), audit AS (
    INSERT INTO acd.preview_employer_delivery_attempts(receipt,kind,attempt)
    SELECT l.receipt,l.kind,l.delivery_attempts FROM leased l
    RETURNING 1
  )
  SELECT l.receipt,l.kind,l.sender,l.recipient,l.subject,l.body,l.delivery_attempts::integer FROM leased l
$$;

CREATE FUNCTION acd.finish_preview_employer_delivery(
  target uuid, mail_kind text, claimed_attempt integer, outcome text, http_status integer,
  response_code text, provider_id text, wait_seconds integer
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF outcome IS NULL OR outcome NOT IN ('accepted','retryable','rejected')
    OR (outcome='accepted' AND provider_id IS NULL) THEN
    RAISE EXCEPTION 'Invalid delivery outcome' USING ERRCODE='23514';
  END IF;
  UPDATE acd.preview_employer_delivery_attempts a SET
    finished_at=statement_timestamp(),status=outcome,provider_http_status=http_status,
    provider_code=response_code,provider_message_id=provider_id
  WHERE a.receipt=target AND a.kind=mail_kind AND a.attempt=claimed_attempt AND a.finished_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE acd.preview_employer_mail m SET
    provider_accepted_at=CASE WHEN outcome='accepted' THEN statement_timestamp() END,
    delivery_failed_at=CASE WHEN outcome='rejected' OR (outcome='retryable' AND claimed_attempt>=4)
      THEN statement_timestamp() END,
    delivery_available_at=CASE WHEN outcome='retryable' AND claimed_attempt<4
      THEN statement_timestamp()+make_interval(secs=>greatest(2,least(wait_seconds,3600))) END
  WHERE m.receipt=target AND m.kind=mail_kind AND m.delivery_attempts=claimed_attempt AND m.provider_accepted_at IS NULL;
END
$$;

REVOKE ALL ON FUNCTION acd.submit_preview_employer_with_delivery(uuid,uuid,text,text,text,jsonb,jsonb,boolean),
  acd.claim_preview_employer_delivery(uuid,text[],text),
  acd.finish_preview_employer_delivery(uuid,text,integer,text,integer,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.submit_preview_employer_with_delivery(uuid,uuid,text,text,text,jsonb,jsonb,boolean),
  acd.claim_preview_employer_delivery(uuid,text[],text),
  acd.finish_preview_employer_delivery(uuid,text,integer,text,integer,text,text,integer) TO acd_preview_employer_login;

-- Preserve previous test history. Its separate action can no longer send mail.
REVOKE EXECUTE ON FUNCTION acd.claim_preview_employer_live_test(uuid,text,text,text),
  acd.finish_preview_employer_live_test(uuid,text,integer,boolean),
  acd.status_preview_employer_live_test(uuid,text,text) FROM acd_preview_employer_login;

CREATE OR REPLACE VIEW acd.preview_employer_review_queue WITH (security_barrier=true) AS
SELECT e.id AS reference,e.intent,e.organisation,e.contact_name,e.contact_email,e.vacancy_url,e.message,
  e.received_at,e.closed_at,CASE WHEN e.closed_at IS NULL THEN 'pending' ELSE 'reviewed' END AS review_status,
  coalesce((SELECT jsonb_agg(jsonb_build_object('kind',m.kind,'recipient',m.recipient,'subject',m.subject,
    'body',m.body,'simulated_at',m.simulated_at,'delivery_requested_at',m.delivery_requested_at,
    'provider_accepted_at',m.provider_accepted_at,'delivery_failed_at',coalesce(m.delivery_failed_at,
      CASE WHEN m.provider_accepted_at IS NULL AND m.delivery_requested_at<statement_timestamp()-interval '12 hours'
        THEN m.delivery_requested_at+interval '12 hours'
        WHEN m.provider_accepted_at IS NULL AND m.delivery_attempts>=4 AND m.delivery_available_at<=statement_timestamp()
        THEN m.delivery_available_at END),
    'attempts',(SELECT jsonb_agg(jsonb_build_object('attempt',a.attempt,'status',a.status,'started_at',a.started_at,
      'finished_at',a.finished_at,'provider_http_status',a.provider_http_status,
      'provider_code',a.provider_code,'provider_message_id',a.provider_message_id) ORDER BY a.attempt)
      FROM acd.preview_employer_delivery_attempts a WHERE a.receipt=m.receipt AND a.kind=m.kind)) ORDER BY m.kind)
    FROM acd.preview_employer_mail m WHERE m.receipt=e.id),'[]'::jsonb) AS mail
FROM acd.employer_enquiries e;

CREATE OR REPLACE FUNCTION acd.review_preview_employer_enquiries(reviewer text, reviewed boolean, page_offset integer)
RETURNS TABLE(receipt uuid,intent text,organisation text,contact_name text,contact_email text,
  vacancy_url text,message text,received_at timestamptz,closed_at timestamptz,mail jsonb)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.reference,e.intent,e.organisation,e.contact_name,e.contact_email,e.vacancy_url,e.message,e.received_at,e.closed_at,e.mail
  FROM acd.preview_employer_review_queue e
  WHERE (e.closed_at IS NOT NULL)=reviewed
    AND EXISTS (SELECT FROM acd_preview_multi_identity.employer_reviewer_binding b WHERE b.subject=reviewer)
  ORDER BY e.received_at DESC,e.reference DESC
  LIMIT 51 OFFSET greatest(0,least(page_offset,5000))
$$;
