-- Keep the exact advisory route and the audit context it was based on.
-- Earlier rehearsals have no versioned route and cannot contribute automatic morning candidates.
ALTER TABLE acd.daily_shadow_items
  ADD COLUMN policy_route jsonb,
  ADD COLUMN source_review jsonb,
  ADD CONSTRAINT daily_shadow_route_binding CHECK (policy_route IS NULL OR (
    jsonb_typeof(policy_route) = 'object'
    AND policy_route->>'caseId' IS NOT DISTINCT FROM case_id
    AND policy_route->>'proposalId' IS NOT DISTINCT FROM proposal_id::text
    AND policy_route ?& ARRAY['sourceRevision', 'evidenceRevision', 'recordRevision', 'policyVersion', 'outcome', 'reason']
  ));
