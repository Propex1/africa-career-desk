-- Apply as one transaction to the isolated owner-review database.
DO $guard$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR current_setting('server_version_num')::int / 10000 <> 17
    OR to_regprocedure('acd.submit_employer_enquiry(uuid,text,text,text,text,text,text)') IS NULL
    OR to_regclass('acd_preview_multi_identity.employer_reviewer_binding') IS NULL THEN
    RAISE EXCEPTION 'Expected the structured intake and reviewer binding on the isolated preview';
  END IF;
END
$guard$;

ALTER TABLE acd.employer_enquiries ADD COLUMN preview_fingerprint text CHECK (preview_fingerprint ~ '^[0-9a-f]{64}$');
CREATE INDEX employer_enquiries_preview_fingerprint ON acd.employer_enquiries(preview_fingerprint, received_at DESC)
  WHERE preview_fingerprint IS NOT NULL;

-- Identical submissions with independently generated request keys share a receipt.
CREATE TABLE acd.preview_employer_request_aliases (
  request_key uuid PRIMARY KEY,
  receipt uuid NOT NULL REFERENCES acd.employer_enquiries(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX preview_employer_aliases_expiry ON acd.preview_employer_request_aliases(expires_at);

CREATE TABLE acd.preview_employer_limits (
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  uses integer NOT NULL CHECK (uses > 0),
  PRIMARY KEY (bucket, window_start)
);
CREATE INDEX preview_employer_limits_expiry ON acd.preview_employer_limits(expires_at);

CREATE TABLE acd.preview_employer_mail (
  receipt uuid NOT NULL REFERENCES acd.employer_enquiries(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('notification', 'acknowledgement')),
  sender text NOT NULL CHECK (length(sender) BETWEEN 3 AND 254),
  recipient text NOT NULL CHECK (length(recipient) BETWEEN 3 AND 254),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 150),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 6000),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  simulated_at timestamptz,
  PRIMARY KEY (receipt, kind)
);

CREATE VIEW acd.preview_employer_review_queue WITH (security_barrier=true) AS
SELECT e.id AS reference,e.intent,e.organisation,e.contact_name,e.contact_email,e.vacancy_url,e.message,
  e.received_at,e.closed_at,CASE WHEN e.closed_at IS NULL THEN 'pending' ELSE 'reviewed' END AS review_status,
  coalesce((SELECT jsonb_agg(jsonb_build_object('kind',m.kind,'recipient',m.recipient,'subject',m.subject,
    'body',m.body,'simulated_at',m.simulated_at) ORDER BY m.kind)
    FROM acd.preview_employer_mail m WHERE m.receipt=e.id),'[]'::jsonb) AS mail
FROM acd.employer_enquiries e;
REVOKE ALL ON acd.preview_employer_review_queue FROM PUBLIC;
GRANT SELECT ON acd.preview_employer_review_queue TO acd_employer_operator;

CREATE FUNCTION acd.reserve_preview_employer_limit(bucket_name text, seconds integer, maximum integer)
RETURNS boolean LANGUAGE sql
SET search_path = pg_catalog, pg_temp AS $$
  WITH period AS (
    SELECT to_timestamp(floor(extract(epoch FROM statement_timestamp()) / seconds) * seconds) AS started
  ), charged AS (
    INSERT INTO acd.preview_employer_limits(bucket,window_start,expires_at,uses)
    SELECT bucket_name,started,started+make_interval(secs=>seconds),1 FROM period
    ON CONFLICT (bucket,window_start) DO UPDATE SET uses=preview_employer_limits.uses+1
    WHERE preview_employer_limits.uses < maximum RETURNING 1
  )
  SELECT EXISTS (SELECT FROM charged)
$$;
REVOKE ALL ON FUNCTION acd.reserve_preview_employer_limit(text,integer,integer) FROM PUBLIC;

CREATE FUNCTION acd.submit_preview_employer_enquiry(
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
    OR address IS NULL OR address !~ '^[^@[:space:]]+@([a-z0-9-]+\.)+invalid$'
    OR (kind = 'vacancy' AND link IS NULL)
    OR (link IS NOT NULL AND link !~ '^https://([a-z0-9-]+\.)+invalid([/?#]|$)')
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

CREATE FUNCTION acd.claim_preview_employer_mail(target uuid)
RETURNS TABLE(kind text,sender text,recipient text,subject text,body text,attempt integer)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  WITH claimable AS (
    SELECT m.receipt,m.kind FROM acd.preview_employer_mail m
    WHERE m.receipt=target AND m.simulated_at IS NULL AND m.attempts<5 AND m.available_at<=statement_timestamp()
    ORDER BY m.kind FOR UPDATE SKIP LOCKED
  )
  UPDATE acd.preview_employer_mail m SET attempts=m.attempts+1,available_at=statement_timestamp()+interval '2 minutes'
  FROM claimable c WHERE m.receipt=c.receipt AND m.kind=c.kind
  RETURNING m.kind,m.sender,m.recipient,m.subject,m.body,m.attempts
$$;

CREATE FUNCTION acd.finish_preview_employer_mail(target uuid, mail_kind text, attempt integer, simulated boolean)
RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  UPDATE acd.preview_employer_mail SET
    simulated_at=CASE WHEN simulated THEN statement_timestamp() ELSE NULL END,
    available_at=CASE WHEN simulated THEN statement_timestamp() ELSE statement_timestamp()+interval '30 seconds' END
  WHERE receipt=target AND kind=mail_kind AND attempts=attempt AND simulated_at IS NULL
$$;

CREATE FUNCTION acd.review_preview_employer_enquiries(reviewer text, reviewed boolean, page_offset integer)
RETURNS TABLE(receipt uuid,intent text,organisation text,contact_name text,contact_email text,
  vacancy_url text,message text,received_at timestamptz,closed_at timestamptz,mail jsonb)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.id,e.intent,e.organisation,e.contact_name,e.contact_email,e.vacancy_url,e.message,e.received_at,e.closed_at,
    coalesce((SELECT jsonb_agg(jsonb_build_object('kind',m.kind,'recipient',m.recipient,
      'subject',m.subject,'body',m.body,'simulatedAt',m.simulated_at) ORDER BY m.kind)
      FROM acd.preview_employer_mail m WHERE m.receipt=e.id),'[]'::jsonb)
  FROM acd.employer_enquiries e
  WHERE (e.closed_at IS NOT NULL)=reviewed
    AND EXISTS (SELECT FROM acd_preview_multi_identity.employer_reviewer_binding b WHERE b.subject=reviewer)
  ORDER BY e.received_at DESC,e.id DESC
  LIMIT 51 OFFSET greatest(0,least(page_offset,5000))
$$;

CREATE FUNCTION acd.close_preview_employer_enquiry(reviewer text, target uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  UPDATE acd.employer_enquiries SET closed_at=statement_timestamp()
  WHERE id=target AND closed_at IS NULL
    AND EXISTS (SELECT FROM acd_preview_multi_identity.employer_reviewer_binding b WHERE b.subject=reviewer)
$$;

REVOKE ALL ON FUNCTION acd.submit_preview_employer_enquiry(uuid,uuid,text,text,text,jsonb,jsonb),
  acd.claim_preview_employer_mail(uuid), acd.finish_preview_employer_mail(uuid,text,integer,boolean),
  acd.review_preview_employer_enquiries(text,boolean,integer), acd.close_preview_employer_enquiry(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.submit_preview_employer_enquiry(uuid,uuid,text,text,text,jsonb,jsonb),
  acd.claim_preview_employer_mail(uuid), acd.finish_preview_employer_mail(uuid,text,integer,boolean) TO acd_preview_employer_login;
GRANT USAGE ON SCHEMA acd TO acd_preview_multi_identity_runtime;
GRANT EXECUTE ON FUNCTION acd.review_preview_employer_enquiries(text,boolean,integer),
  acd.close_preview_employer_enquiry(text,uuid) TO acd_preview_multi_identity_runtime;
