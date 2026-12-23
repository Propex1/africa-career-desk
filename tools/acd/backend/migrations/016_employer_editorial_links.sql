CREATE TABLE acd.employer_editorial_links (
  receipt uuid PRIMARY KEY REFERENCES acd.employer_enquiries(id) ON DELETE CASCADE,
  discovery_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (discovery_id, revision_id) REFERENCES acd.editorial_discovery_revisions(discovery_id, id)
);

REVOKE ALL ON acd.employer_editorial_links FROM PUBLIC;
