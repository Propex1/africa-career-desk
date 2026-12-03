-- Different producer credentials must not reserve the same model request twice.
-- Keep the actor-scoped primary key for claim ownership and same-actor replay.
CREATE UNIQUE INDEX editorial_inference_request_once
  ON acd.editorial_inference_claims (inference_key);

-- Keep legacy rows intact. New submissions must use the bound actor in both
-- the trusted provenance and the review-facing mapped classification.
ALTER TABLE acd.editorial_proposals ADD CONSTRAINT editorial_mapped_proposer_matches_actor
  CHECK (envelope#>>'{proposal,result,kind}' IS DISTINCT FROM 'mapped'
    OR envelope#>>'{proposal,result,classification,proposedBy}' IS NOT DISTINCT FROM actor_id) NOT VALID;

ALTER TABLE acd.classification_proposals ADD CONSTRAINT catalogue_mapped_proposer_matches_actor
  CHECK (proposal#>>'{result,kind}' IS DISTINCT FROM 'mapped'
    OR proposal#>>'{result,classification,proposedBy}' IS NOT DISTINCT FROM actor_id) NOT VALID;
