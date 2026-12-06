# Protected multi-account preview

The explicit `multi` mail mode is bound to the existing ACD owner-review branch and its exact Vercel preview origin. The server requires Vercel’s trusted client header for registration, verification, login and recovery. Vercel Authentication must cover the deployment and its aliases. The branch can keep its current owner-only mode until the combined revision, protected access and free capacity have been reviewed.

## Prepare the existing isolated preview

1. Apply [the additive identity migration](../../../tools/acd/backend/preview-multi-identity.sql) as one transaction in the existing `acd_preview` database with its migration administrator. It installs a separate Better Auth schema and a disabled login. The legacy preview identity schema and its stored sessions keep their original scope.
2. Issue a credential for the dedicated `acd_preview_multi_identity_login` role and place the pinned pooled URL in `ACD_PREVIEW_MULTI_IDENTITY_DATABASE_URL`. Keep this variable Sensitive and scoped to Preview on `acd2/owner-review`. The role uses the new identity schema by default. Reuse the dedicated candidate and lock roles and the existing server secrets. Keep the verified sender and domain-scoped sending key on the same branch scope.
3. Set `ACD_PREVIEW_CANDIDATE_MAIL_MODE=multi` for the reviewed protected build. The existing owner recipient setting has no bearing on multi-account signup. Keep the established runtime-ready and origin settings scoped to that branch. Reverting the branch configuration to owner mode restores the separate owner-only identity store.

These steps are release preparation for the existing protected preview. They require the coordinator’s exact-commit visual, functional, cost and protection review and the existing private handoff for credentials. Actual signup and inbox checks belong to Work.

## Acceptance and diagnosis

- Register using two distinct inboxes under the tester’s control. Open each verification link and confirm it. Verification in the browser that began signup retains the chosen password. On a different device, confirmation requires choosing a new password. Sign in, save distinct preferences and jobs, and verify that the records are separate. Reset one password and verify new login, rejected old login, revoked prior sessions, and rejected link reuse.
- Auth requests use shared client and account limits. Mail reservations are capped at 20 per UTC day and 120 per UTC month across signup and recovery. A pending message reserves capacity once and can be retried once with the same provider idempotency key. The user can repeat the same request after a transient failure. The dispatcher uses the provider response to clear its encrypted link payload and mark provider acceptance. Inbox receipt is recorded separately by Work.
- For a redacted diagnostic, use response status and code, and aggregate counts for the existing identity schema and mail status. Keep addresses, passwords, tokens, cookie values, database URLs and provider response bodies out of logs and GitHub. An accepted form response stays generic for duplicate and recovery requests.

The public runtime remains disabled. The staging mail worker sends verification and reset only. Newsletter subscriptions and live job alerts stay outside this path, and email changes are unavailable in both real-mail preview modes.
