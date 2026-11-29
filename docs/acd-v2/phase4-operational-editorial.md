# Operational AI editorial integration

Phase 4 connects the evidence-ID classifier to Agent B’s authenticated editorial intake. It has been tested against disposable PostgreSQL and mocked model responses. It produces an advisory proposal for an exact evidence revision. Eligibility, career mapping and publication readiness remain separate.

## Authenticated integration

Use `operationalEditorial` from a trusted server process. Bind `input` and `submit` to `editorialIntake(producerPool)` from Agent B’s workflow. Before requesting a proposal, pass the case ID and the evidence revision observed by the caller. Supply a trusted `findCurrent(packet)` reader that returns authenticated current proposals for the case and authorizes the caller before accessing them. In the integration test this is `editorialWorkflow(editorPool).inspect` through a separate editor login. The producer keeps its restricted grants. The server must never accept a browser-selected database or principal. [Agent B workflow](https://github.com/Propex1/africa-career-desk/pull/21) · [Operational adapter](../../tools/acd/editorial-reference/operational-editorial.ts)

When a compatible proposal exists for that revision, the adapter reuses it. Compatible proposals share the pinned model and prompt, and must retain any trusted mandatory Investment Legal hold. More than one compatible proposal is returned as a conflict. Independent proposals remain visible to editors through Agent B’s conflict workflow. A second authorized producer can reuse a persisted compatible result without sending another request. Changed evidence must go through the adapter on its new revision. The backend checks revision again at submission.

Configure one shared, durable mode-0700 attempt directory per service deployment. An exclusive attempt claim protects concurrent processes on that filesystem. An ambiguous provider send leaves the claim in place, so a repeated request cannot incur another call. A validated result is written and synced before submission. If submission fails or its response is lost, the original authenticated producer can retry with the exact payload and backend idempotency key. A different producer cannot submit the pending payload on its behalf. The directory is a private attempt journal. PostgreSQL remains the proposal store of record. Coordinate any migration to multiple hosts before activating the service.

The model sees the screened evidence view. It returns evidence IDs, which resolve to exact packet references and contiguous quotes. The adapter preserves full authenticated evidence in the existing `acd-v2/1` proposal and uses the authenticated actor for both provenance fields. Only the existing private intake envelope crosses the persistence boundary. The attempt journal retains validator uncertainty and review context; an independently submitted compatible proposal may have only the context represented in its stored envelope. The model provider is injected by the caller. This branch supplies no scheduled producer or operational live provider.

## Reproduce the mocked database integration

Use an isolated checkout of Agent B’s branch or exact commit `2379e4afc8d75a4cfb0c4406900ddee8e06849db`. Install its dependencies there and use a disposable loopback PostgreSQL 17 database named `acd_phase1`. Run the integration test from the Phase 4 checkout with `ACD_PHASE4_BACKEND_CHECKOUT` set to the isolated checkout and `ACD_PHASE1_DATABASE_URL` set to the disposable database. The test runs Agent B’s migrations and creates restricted producer, editor and reader logins. The provider is a mock for every test.

```sh
node --test tools/acd/editorial-reference/operational-editorial.integration.test.mjs
```

The suite covers eligible, ineligible, and ambiguous discoveries, duplicate requests, unchanged and amended evidence, competing proposals, invalid IDs, French and Portuguese citations, Investment Legal review, provider interruption, and idempotent replay of a stored envelope. The public reader cannot see the test discovery.

## Next evaluation

Run the new entry point with no arguments to display the exact approval digest, model, request digests and budget without making any API calls.

```sh
node tools/acd/editorial-reference/run-model-pilot-v4.mjs
node --test tools/acd/editorial-reference/run-model-pilot-v4.test.mjs
```

The runner preserves the Phase 3 dataset digest and per-request digests. Its execution digest also binds the runner source and stop policy, so use the new digest for any future authorization. The plan reserves **$1.5017835** for up to 52 attempts under the **$2.00** cap. It requires both `--execute-approved=<execution digest>` and `--approve-budget=2.00`, along with the scoped evaluation credential. Obtain independent adjudication and confirm credit coverage before requesting that approval. [Owner packet](phase4-owner-adjudication.md)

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

With owner approval, land the editorial commits in dependency order into the ACD 2.0 integration branch, preserving ancestry or explicitly retargeting and rebasing each child after its parent lands. Review the parallel Agent B branch before enabling the combined workflow. A local merge-tree check against its pinned head found no textual conflict. The adapter and intake were exercised together from separate checkouts. The shared proposal DTO, taxonomy and production catalogue are unchanged. Keep legacy entry points for historical reproducibility and use the Phase 4 runner for a separately approved next evaluation. Before deployment, verify the trusted server bindings, durable attempt directory and the combined branch’s authenticated tests.
