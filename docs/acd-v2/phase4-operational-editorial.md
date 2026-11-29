# Operational AI editorial integration

Phase 4 connects the evidence-ID classifier to Agent B’s authenticated editorial intake. It has been tested against disposable PostgreSQL and mocked model responses. It produces an advisory proposal for an exact evidence revision. Eligibility, career mapping and publication readiness remain separate.

## Authenticated deployment path

Use Agent B’s `classifyEditorialCase` with the unchanged Phase 3 decoder and **one stable bound service producer identity**. Its PostgreSQL ledger claims work before the provider callback, on the same authoritative database that stores proposals. Run all workers against that database. Keep request settings fixed at the approved model, prompt and output envelope across worker restarts and credential rotation. The filesystem adapter and its tests remain a local rehearsal. Deploying it alongside the database path would introduce two independent claim stores. [Agent B workflow](https://github.com/Propex1/africa-career-desk/pull/21) · [Rehearsal adapter](../../tools/acd/editorial-reference/operational-editorial.ts)

Migration 009 makes the same inference key unique across producer identities. The original actor can reuse its completed result. A different actor attempting the same key receives a uniqueness conflict before any provider callback. Treat that conflict as duplicate work and retain the original claim. Preserve the bound identity through credential rotation so the original worker lane can reuse results. An interrupted process can leave a claim in progress, and an ambiguous failure can leave it held. Neither can send a repeat request. Do not expire or reset claims automatically. An operator must review the journal and provider usage before requesting approval to recover an interrupted case. If pre-existing cross-actor duplicates prevent the unique index from being created, stop the migration and reconcile them without discarding claim history.

The database also ties both producer provenance and mapped `proposedBy` to the bound actor on new submissions. Legacy rows remain intact. The producer needs no editor read privilege. When the workflow reuses a proposal it returns an ID, while the authenticated editor reads the private case through the separate editor interface. Deny unauthenticated users before checking case existence. Never pass browser-selected actor IDs, bearer tokens or database credentials into the producer. The backend HTTP interface serves editorial reads and decisions and exposes no classification endpoint. Keep these controls when wiring the reviewed web identity bridge.

The operational decoder uses the retained duties, summary, role context and geography. Applicant qualifications remain in the canonical proposal and private review packet. They can help an editor interpret seniority and resolve context, but sparse cases demonstrate the downside of feeding qualifications as duty evidence. For example, the older IFC Associate Investment Officer fixture lists finance experience and Portuguese fluency but contains no retained duties. It still requires editor review. The deployed model view remains unchanged. If evaluation later identifies recurring ambiguity attributable to this exclusion, test contextual use in a separately versioned and approved plan.

Neither operational path supplies a live provider, scheduler, or web classification action. The authorized evaluation runner stops on credit and quota errors. Before enabling any operational provider, approve a shared work-lane pause on credit or quota failure that survives process restarts and prevents new dispatches until an operator resumes it. Confirm the provider limits, work-lane control and service identity in the intended hosting environment. Approval of the independent evaluation does not approve operational or recurring inference.

## Reproduce integration checks

Combine the approved draft heads locally with Agent B’s `1343f2ca27e443d81fbf3ba6dd8cf663a7d9b8cd` and Agent D’s #22 for the registry-backed collector test. Agent C’s #15 was included in the combined review checkout. Use a fresh, disposable loopback PostgreSQL 17 database named `acd_phase1`. Set `ACD_PHASE1_DATABASE_URL` for that database, then run the commands below. The dedicated regression uses separate OS processes and real restricted logins. It demonstrates duplicate suppression while a claim is active, reuse after worker exit, and preservation of a claim after a worker is forcibly interrupted. Its provider transport is a mock.

```sh
ACD_REQUIRE_AGENT_A_INTEGRATION=1 npm run acd:backend:test
ACD_REQUIRE_FINAL_EDITORIAL_INTEGRATION=1 node --test tools/acd/editorial-reference/editorial-deployment.integration.test.mjs
```

## Next evaluation

Run the new entry point with no arguments to display the exact approval digest, model, request digests and budget without making any API calls.

```sh
node tools/acd/editorial-reference/run-model-pilot-v4.mjs
node --test tools/acd/editorial-reference/run-model-pilot-v4.test.mjs
```

The runner preserves the Phase 3 dataset digest and per-request digests. Its execution digest binds the runner source and stop policy. The verified dry-run digest is `e4a2c79dee843b4c4983ac5d62f26699ca6b1c3d302dfdc7dd0a9fdf9d4d6718`. Have reviewers fill the 26 rows blind, reconcile disagreements and freeze their decisions against the packet’s dataset digest. Keep these decisions outside the model input. Compare effective results and evidence quality with the frozen v1.1 baseline after the authorized evaluation. The plan reserves **$1.5017835** for up to 52 attempts under the **$2.00** cap. It requires both `--execute-approved=<execution digest>` and `--approve-budget=2.00`, along with the scoped evaluation credential. Obtain independent adjudication and confirm credit coverage before requesting that approval. [Owner packet](phase4-owner-adjudication.md)

The runner reserves and journals each attempt before sending, allows one retry on eligible transient server responses, and stops immediately for authentication, credit or quota errors, including all HTTP 429 responses. Unverifiable metering, an ambiguous transport failure or usage above the attempt reservation also stops the run. Journal claims are exclusive in the fixed journal directory. Keep the authorized journal directory across restarts. A new checkout does not share those claims.

Use `--review-log=<journal>` for offline accounting and interruption review. Usage totals include cached inputs and reasoning outputs without double-counting them. The reported cost uses the locked rates and distinguishes possibly unmetered attempts from reported token consumption. Actual billing remains a provider ledger check. Retain a partial journal after failure. A missing run-start record or an interrupted run requires separate review and explicit approval of a recovery plan for any further requests.

## Dependency and merge review

| PR | Role and disposition |
|---|---|
| [#14](https://github.com/Propex1/africa-career-desk/pull/14) | Reference archive, historical labels and frozen v1. Preserve for provenance and replay. |
| [#17](https://github.com/Propex1/africa-career-desk/pull/17) | Deterministic v1.1 baseline and its original model proposal contract tests. Keep v1.1 for matched comparison. Its heuristic-gated model adapter is superseded for operational use. |
| [#18](https://github.com/Propex1/africa-career-desk/pull/18) | Independent holdout and reusable request reservation and transport. The original execution CLI belongs to that historical experiment. |
| [#20](https://github.com/Propex1/africa-career-desk/pull/20) | First live pilot protocol, immutable plan and quote validator. Keep for exact replay. Phase 4 uses evidence IDs at the provider boundary. |
| [#23](https://github.com/Propex1/africa-career-desk/pull/23) | Refined prompt, evidence-ID adapter and proposed dataset. Its dry-run manifest remains the input to the Phase 4 execution plan. |
| [#21](https://github.com/Propex1/africa-career-desk/pull/21) | Authenticated editorial intake and review. This is the parallel backend dependency for any deployed integration. |

With owner approval, land **#21 → #22 → #14 → #17 → #18 → #20 → #23 → #24** into the ACD 2.0 integration branch. #21 must precede #24 because migration 009 extends migration 008. #22 supplies the registered source used by the combined backend test. Preserve ancestry when landing stacked PRs, or retarget and rebase each child explicitly. Review #15 as a parallel board change. The combined checkout reconciled overlapping package scripts with a clean automatic merge. The shared proposal DTO, taxonomy and production catalogue are unchanged. Keep legacy entry points for historical replay and use the Phase 4 runner for the separately approved next evaluation. Deployment requires approval of the protected sign-in and service actor binding, and a verified database backup and restore that preserves claims.
