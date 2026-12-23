-- Installed only by the disposable review launcher. The shared migration
-- remains the default for existing deployments and archived rehearsals.
ALTER TABLE acd.employer_enquiries
  ALTER COLUMN contact_name DROP NOT NULL,
  DROP CONSTRAINT employer_enquiries_message_check,
  ADD COLUMN vacancy_url text CHECK (length(vacancy_url) <= 1800 AND vacancy_url LIKE 'https://%'),
  ADD CONSTRAINT structured_local_enquiry_message CHECK (
    length(message) <= 4000 AND (intent = 'vacancy' OR length(message) > 0)
  ),
  ADD CONSTRAINT structured_local_enquiry_contact CHECK (intent = 'vacancy' OR contact_name IS NOT NULL);

CREATE FUNCTION acd.submit_employer_enquiry(
  key uuid, kind text, contact text, company text, email text, body text, vacancy text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  enquiry acd.employer_enquiries%ROWTYPE;
BEGIN
  IF kind = 'vacancy' AND vacancy IS NULL THEN
    RAISE EXCEPTION 'Vacancy URL is required' USING ERRCODE = '23514';
  END IF;
  INSERT INTO acd.employer_enquiries (
    request_key, intent, contact_name, organisation, contact_email, message, vacancy_url
  ) VALUES (key, kind, nullif(btrim(contact), ''), btrim(company), btrim(email), btrim(body), vacancy)
  ON CONFLICT (request_key) DO NOTHING
  RETURNING * INTO enquiry;
  IF FOUND THEN
    RETURN enquiry.id;
  END IF;
  SELECT * INTO STRICT enquiry FROM acd.employer_enquiries WHERE request_key = key;
  IF (enquiry.intent, enquiry.contact_name, enquiry.organisation, enquiry.contact_email, enquiry.message, enquiry.vacancy_url)
    IS DISTINCT FROM (kind, nullif(btrim(contact), ''), btrim(company), btrim(email), btrim(body), vacancy) THEN
    RAISE EXCEPTION 'Enquiry request conflicts with an earlier request' USING ERRCODE = '23505';
  END IF;
  RETURN enquiry.id;
END;
$$;

ALTER FUNCTION acd.submit_employer_enquiry(uuid, text, text, text, text, text, text) OWNER TO acd_candidate_executor;
REVOKE ALL ON FUNCTION acd.submit_employer_enquiry(uuid, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acd.submit_employer_enquiry(uuid, text, text, text, text, text, text) TO acd_employer_intake;
