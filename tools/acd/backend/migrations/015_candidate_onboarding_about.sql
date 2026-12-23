-- Existing accounts are treated as having finished onboarding. New registration
-- explicitly opens the optional About You step after required preferences.
ALTER TABLE acd.candidate_accounts
  ADD COLUMN onboarding_about_pending boolean NOT NULL DEFAULT false;

GRANT UPDATE (onboarding_about_pending) ON acd.candidate_accounts TO acd_candidate_service;
