# ACD2 catalogue integration, 23 December 2026

This review branch joins the existing candidate interface and backend to the current public catalogue. Production, the owner preview, candidate accounts and publication settings are independent of this branch. The existing Vercel rule excludes acd2/work-* branches from automatic deployment. Do not use this branch as the production target.

## Reconciliation

The December 21 catalogue supplies the current ordering, maintenance, removals, programme membership and original URLs. The two regional CrossBoundary MBA records use the same identifiers as the older preview programmes and their later public job records are retained once. No deletion is inferred from a missing collector observation.

The review overlay supplies proposed classifications tied to unchanged evidence. The public records are unchanged. General commercial expansion and programme administration remain unclassified. The local baseline shows eligible ACD1 listings even where a career classification, supported experience value or country is missing. The hosted preview still enforces its existing rules. Neither the catalogue check nor the research queue grants approval.

## Local verification

Use Node 24, a clean checkout and the lockfile. Run the following from the website repository with no production environment variables. Bind the development server to loopback only.

```sh
npm ci
npm run acd:content:check
npm run acd:test
npm run build
ACD_LOCAL_CATALOGUE_REVIEW=1 npm run dev -- --hostname 127.0.0.1
```

For the backend tests use an empty disposable loopback PostgreSQL database named acd_phase1. Set ACD_PHASE1_DATABASE_URL only for those tests. Never point this suite at a shared database.

```sh
node --import tsx --test --test-concurrency=1 tools/acd/backend/*.test.ts
```

## Private research rehearsal

Keep both SQLite inputs and the new output file outside this repository. No mailbox, account or provider configuration is needed. Pass the actual audit day in Zurich. The historical example only replays that day.

```sh
node --import tsx tools/acd/backend/catalogue-rehearsal.ts "$STOCK" "$AUDIT" "$NEW_PRIVATE_OUTPUT" 2026-12-23
```

The output is a private review file. It is created exclusively with mode 0600. A missing or changed revision, date, title, source, policy, decision, hold or taxonomy mismatch requires another check. Review identities across both catalogues, including saved references, before any import. Keep originals and alternate links separately. The draft queue requires fresh source and application evidence, location review, content review and approval. No writes to PostgreSQL, release selection, alert dispatch or scheduling occur in this command.

## Next gates

Reconcile the current selected preview snapshot separately from the source branch. Confirm identity aliases before migrating bookmarks. Test the publication path, location uncertainty, replay and notification deduplication on a separate non-delivering staging environment. Do not treat a generic Africa label as permission to send country-specific mail. Preserve the last known good release for rollback. Obtain owner sign-off before changing production or sending alerts.

## Hosted catalogue review

The dedicated acd2/catalogue-review branch is intended for Vercel-protected previews only. The original acd2/work-integration-preview remains excluded from automatic builds. Verify project protection before creating a preview. Only the exact repository and preview branch activate the read-only board. Keep production and the separate account preview unchanged. Never copy account secrets or private research files into this deployment.

Review the existing catalogue using the new career filters. The profile link opens the existing account preview in another tab with its own selected catalogue. Bookmarks and preferences are not shared with this read-only board. Check the banner, job count, a known job URL, an employer link, robots policy and account entry separately. No private drafts, mail activation or snapshot selection are part of this deployment.

## Research and editorial handoff

The separate /research-preview/ page shows a dated review of public vacancy facts. It never feeds the candidate board, saved jobs, search index or alerts. Keep Vercel preview protection enabled. An absent or inconsistent payload returns 404.

1. Research runs catalogue-rehearsal against the private stock and matching evidence for the same day. Resolve identity, duplicate, revision and deadline holds upstream. A reachable page alone does not establish an open role.
2. Editorial checks the employer URL, application path, location uncertainty, taxonomy pair and short English summary for every draft. Keep a private JSON map of exact detail URLs to these summaries.
3. Run `node --import tsx tools/acd/backend/research-review.ts REHEARSAL SUMMARIES OUTPUT` using private paths outside the checkout. Inspect the projection before deployment. Only public posting facts and counts belong here. Store the small JSON as encrypted ACD_CATALOGUE_REVIEW_BATCH_V1 scoped exclusively to preview on acd2/catalogue-review. Redeploy the preview to refresh. For larger or scheduled batches use a dedicated read-only store.
4. QA verifies anonymous access is blocked, checks totals, mobile filters and employer links, and compares the board to the unchanged baseline. A draft still requires full editorial copy, renewed availability checks and owner approval. Never treat a review as permission to publish or send alerts.

## Unified owner preview

Use acd2/owner-review for profile, employer, board and editorial QA. Keep the Vercel access check and the existing exact-origin, identity and reviewer bindings. The login document accepts external top-level GET navigation. APIs, frames and cross-origin writes do not inherit that exception.

Install preview-research.sql once on the isolated preview database. The trusted operator can call stageIntegration with a pool, the checked-out content commit, the projection date and the validated private research projection generated above. Compare the active predecessor and reconcile all rows, URLs, memberships, classifications and board queries before explicitly selecting a successor. No stage operation publishes jobs or sends alerts. The dated research batch is independently visible only to the bound reviewer via Editorial workspace → Research drafts. Keep draft approval separate from catalogue selection.

Preserve existing discovery IDs for exact employer URL, title and company matches. Check both slugs. Unmapped ACD1 jobs remain available on the protected board and cannot claim a missing career area or country. The public site, scheduled scraping, automatic approvals and outbound alerts are outside this preview.
