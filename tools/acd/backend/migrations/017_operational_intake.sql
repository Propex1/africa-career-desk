CREATE TABLE acd.employer_editorial_intake (
  receipt uuid PRIMARY KEY REFERENCES acd.employer_enquiries(id) ON DELETE CASCADE,
  posting_url text NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX employer_editorial_intake_posting ON acd.employer_editorial_intake(posting_url);
REVOKE ALL ON acd.employer_editorial_intake FROM PUBLIC;

CREATE FUNCTION acd.queue_editorial_employer_vacancy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE posting text := to_jsonb(NEW)->>'vacancy_url';
BEGIN
  IF NEW.intent = 'vacancy' AND posting LIKE 'https://%' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(posting,1120317));
    INSERT INTO acd.employer_editorial_intake(receipt, posting_url)
    VALUES (NEW.id, posting) ON CONFLICT DO NOTHING;

    -- Independently observed exact posting only. An enquiry never authorizes a source fetch.
    INSERT INTO acd.employer_editorial_links(receipt, discovery_id, revision_id)
    SELECT NEW.id, d.id, r.id
      FROM acd.editorial_discoveries d
      JOIN acd.editorial_discovery_revisions r ON r.id=d.current_revision
      JOIN acd.daily_shadow_items i ON i.revision_id=r.id
      WHERE i.source_review->>'identity'='confirmed' AND i.source_review->>'availability'='active'
        AND NOT coalesce(i.source_review->>'conflictingEvidence'='true',false)
        AND i.source_review->>'sourceUrl'=posting AND r.payload#>>'{classificationInput,sourceUrl}'=posting
        AND i.outcome<>'blocked'
        AND i.checked_at>=statement_timestamp()-interval '24 hours'
        AND i.checked_at<=statement_timestamp()
      ORDER BY i.checked_at DESC, d.id LIMIT 1
      ON CONFLICT (receipt) DO NOTHING;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER queue_editorial_employer_vacancy AFTER INSERT ON acd.employer_enquiries
FOR EACH ROW EXECUTE FUNCTION acd.queue_editorial_employer_vacancy();

CREATE FUNCTION acd.link_observed_employer_vacancies() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.outcome<>'blocked' AND NEW.source_review->>'identity'='confirmed'
    AND NEW.source_review->>'availability'='active'
    AND NOT coalesce(NEW.source_review->>'conflictingEvidence'='true',false)
    AND NEW.checked_at BETWEEN statement_timestamp()-interval '24 hours' AND statement_timestamp() THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.source_review->>'sourceUrl',1120317));
    INSERT INTO acd.employer_editorial_links(receipt, discovery_id, revision_id)
    SELECT q.receipt, NEW.discovery_id, NEW.revision_id
      FROM acd.employer_editorial_intake q
      JOIN acd.editorial_discoveries d ON d.id=NEW.discovery_id AND d.current_revision=NEW.revision_id
      JOIN acd.editorial_discovery_revisions r ON r.id=d.current_revision
      WHERE q.posting_url=NEW.source_review->>'sourceUrl'
        AND q.posting_url=r.payload#>>'{classificationInput,sourceUrl}'
      ON CONFLICT (receipt) DO NOTHING;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER link_observed_employer_vacancies AFTER INSERT ON acd.daily_shadow_items
FOR EACH ROW EXECUTE FUNCTION acd.link_observed_employer_vacancies();

INSERT INTO acd.employer_editorial_intake(receipt, posting_url)
SELECT e.id, to_jsonb(e)->>'vacancy_url' FROM acd.employer_enquiries e
WHERE e.intent='vacancy' AND to_jsonb(e)->>'vacancy_url' LIKE 'https://%'
ON CONFLICT DO NOTHING;

REVOKE ALL ON FUNCTION acd.queue_editorial_employer_vacancy(), acd.link_observed_employer_vacancies() FROM PUBLIC;
