-- Apply as one transaction using the isolated preview migrator.
DO $guard$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR current_setting('server_version_num')::int/10000 <> 17
    OR to_regclass('acd.preview_employer_delivery_attempts') IS NULL THEN
    RAISE EXCEPTION 'Expected the isolated employer preview outbox';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION acd.submit_preview_employer_with_delivery(
  key uuid, proposed_receipt uuid, fingerprint text, client_key text, email_key text, enquiry jsonb, mail jsonb, approve_delivery boolean
)
RETURNS TABLE(receipt uuid,delivery text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  saved uuid := acd.submit_preview_employer_enquiry(key,proposed_receipt,fingerprint,client_key,email_key,enquiry,mail);
  queue_acknowledgement boolean := false;
BEGIN
  IF saved IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('acd-employer-delivery:' || saved,0));

  IF approve_delivery IS TRUE AND EXISTS (
    SELECT FROM acd.preview_employer_mail m
    WHERE m.receipt=saved AND m.kind='acknowledgement' AND m.delivery_requested_at IS NULL
  ) THEN
    queue_acknowledgement := acd.reserve_preview_employer_limit('automatic-mail:mailbox:' || email_key,86400,4)
      AND acd.reserve_preview_employer_limit('automatic-mail:total',86400,10);
  END IF;

  -- Intake limits bound administrative mail. The preview mailbox limits apply only to acknowledgements.
  UPDATE acd.preview_employer_mail m SET
    sender=template.sender,recipient=template.recipient,subject=template.subject,
    body=replace(template.body,'Reference: ' || proposed_receipt,'Reference: ' || saved),
    delivery_requested_at=statement_timestamp(),delivery_available_at=statement_timestamp()
  FROM jsonb_to_recordset(mail) AS template(kind text,sender text,recipient text,subject text,body text)
  WHERE m.receipt=saved AND m.kind=template.kind AND m.delivery_requested_at IS NULL
    AND (m.kind='notification' OR (m.kind='acknowledgement' AND queue_acknowledgement));

  RETURN QUERY SELECT saved,CASE
    WHEN bool_and(m.provider_accepted_at IS NOT NULL) THEN 'sent'
    WHEN bool_or(m.provider_accepted_at IS NULL AND (m.delivery_failed_at IS NOT NULL
      OR m.delivery_requested_at<statement_timestamp()-interval '12 hours'
      OR (m.delivery_attempts>=4 AND m.delivery_available_at<=statement_timestamp()))) THEN 'failed'
    ELSE 'queued' END
  FROM acd.preview_employer_mail m WHERE m.receipt=saved AND m.delivery_requested_at IS NOT NULL;
END
$$;

CREATE OR REPLACE FUNCTION acd.claim_preview_employer_delivery(target uuid, approved text[], notification text)
RETURNS TABLE(receipt uuid,kind text,sender text,recipient text,subject text,body text,attempt integer)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  WITH due AS (
    SELECT m.receipt,m.kind FROM acd.preview_employer_mail m JOIN acd.employer_enquiries e ON e.id=m.receipt
    WHERE (target IS NULL OR m.receipt=target)
      AND ((m.kind='notification' AND m.recipient=notification)
        OR (m.kind='acknowledgement' AND m.recipient=e.contact_email AND m.recipient=ANY(approved)))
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
