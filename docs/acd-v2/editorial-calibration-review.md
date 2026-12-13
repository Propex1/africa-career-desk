# Editorial calibration and hosted evaluation handoff

The review branch starts from the hosted operations review commit `0d2c493f49fb1db1b3f6714f5a5e5622d9b34de2`. Its editorial reference code matches draft PR #26 at `5d3beca3301a3e9537a8c845c2542f3e1dce46d4`. The opt-in review profile uses the existing evidence-ID prompt, validator, taxonomy, and backend adapter. It adds guidance on decision-bearing duties and keeps an exclusion in review when the model reports that those duties are missing. Frozen pilot plans retain their original behaviour. The change is based on the existing rulebook and pilot findings. Historical calibration is pending restricted access. [Operating rulebook](operational-editorial-rulebook.md) · [Earlier pilot findings](first-live-editorial-evaluation.md)

## Historical calibration

Use Agent B's scoped access to the 196 calibration rows. The documented projection contains vacancy identity, reviewed fingerprint, location, source, description and the historical owner outcome. The historical outcome is an inclusion signal. Review the duty and geography evidence before assigning current eligibility. Record expiry, duplicates and publication history separately. Establish current taxonomy expectations only from supported duties or a confirmed label. Report dispositions and failure counts by family, with the number of ambiguous or unusable rows. For each proposed rule change, inspect both owner approvals and rejections and check similar but opposite examples. Prioritise disagreements affecting inclusion and exclusion, then differences in area, subcategory and function. Keep raw evidence, outcomes and notes private. [Hosted migration](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7674414586)

Keep the 173 historical evidence-review cases and the nine candidate holdouts out of calibration. Before calling those nine independent, have the private corpus custodian compare exact identity and revision, normalized source URL and employer/title, and near-duplicate duties against unpublished examples and previously exposed cohorts. Keep uncertain overlaps out of blind scoring and have the custodian join labels only after predictions are sealed. [Independence findings](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7673296414)

## Offline preflight and live evaluation

Agent B can export the one sealed 13 December 2026 Zurich run in the format accepted by `buildHostedEditorialPlan`. Read the 15 current discovery rows and receipts in one read-only snapshot. Verify the official source, confirmed identity and exact Apply URL for active cases. Confirm that each current revision is the sealed observation or a verified successor for the same requisition. Supply the run's `day` and `inputHash`. Each `cases` entry contains the sealed `observedRevisionId`, the current `revisionId`, `recordRevision`, `proposalSetRevision`, `availability`, `verifiedApplyUrl`, and the existing `EditorialInput` as `input`. Confirmed expired or closed cases stay in the manifest without a request. Unresolved availability holds the batch. A read-only preflight can use a placeholder producer actor and empty requirements. These two fields are omitted from the provider request and inference key. Keep the export and private manifest out of Git. [Sealed run handoff](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7671686697)

```js
import { buildHostedEditorialPlan } from "./tools/acd/editorial-reference/hosted-evaluation-plan.mjs";

const plan = buildHostedEditorialPlan(privateLedgerExport);
console.log({ cases: plan.cases.length, maximumUsd: plan.config.budgetUsd });
```

The read-only preflight found 15 current cases and 15 exact Apply receipts. All 15 editorial packets have empty responsibilities and role context. The retained source descriptions are present on all 15 sealed revisions. The existing collector handoff supplies the title as the summary. The offline framework returned Needs Review with unresolved classification for all 15. The preflight therefore reports a zero execution budget and issues no approval digest. Review of the retained descriptions yielded exact duty excerpts for 13 cases and an explicit past application deadline for two. Verify the date against the current source before treating either record as a lifecycle skip. A working form supplies Apply evidence. [Current collector handoff](../../tools/acd/backend/hosted-shadow.ts)

For an evidence-ready cohort, the plan reserves one standard OpenAI Responses request per active vacancy with no retries and up to 4,096 output tokens each. The rate used is USD 0.75 per million uncached input tokens and USD 4.50 per million output tokens. With the 13 duty-enriched draft packets and two provisional lifecycle skips, the maximum reservation is **USD 0.38340975** for conservative ceilings of 191,725 input and 53,248 output tokens. Recompute with the approved successor revisions and verified lifecycle findings. The present evidence-incomplete payloads have a hypothetical reservation of USD 0.4340085 and a zero execution budget. Actual billed tokens and cache discounts determine the charge. The proposed run would use `gpt-5.4-mini-2026-03-17`, with storage disabled in the request. The credential check returned HTTP 401. The available OpenAI credit balance remains unverified. Vercel's usage report returned zero requests in the last 30 days. [Model rates](https://vercel.com/ai-gateway/models/gpt-5.4-mini) · [Gateway credit endpoint](https://vercel.com/docs/ai-gateway/observability-and-spend/usage)

The planner is offline. Before any live attempt, confirm the provider credential and available funding, recheck the current revisions, and record owner approval of the exact manifest digest and maximum reservation. Reuse the existing evaluator's sequential transport and private, exclusive journal safeguards. Apply the existing stop handling for auth, funding, rate limits, unknown usage and ambiguous transport. A started attempt consumes its reservation. Keep provider responses inaccessible to the adjudicator until the independent judgments have been recorded.

Score these 15 as an operational cohort. Record include, exclude, review, skip, invalid and unattempted counts across all 15. Compare eligibility and the area, subcategory and function tuple separately. Record direction-specific errors among independently resolved sampled cases and separate lifecycle and evidence holds. Sample exclusions as well as inclusions across sources. Prioritise conflicted evidence, potential Investment Legal, cross-border remit and materially different mappings for owner decisions. This cohort supplies a small operational check. Independent holdout accuracy remains a separate measure.

## Agent B integration

- Review the retained official descriptions with Agent A and bind verbatim responsibilities and any evidenced geography through the existing discovery evidence revision path. Track the original sealed observation as the predecessor. Preserve the sealed ledger row and reverify the Apply receipt against the new revision when required. Resume the preflight after the new bindings exist.
- Pass `calibrationReviewDecoder` to the existing `agentAAdapter` and use the existing editorial inference claim and proposal path once approved. Compare current case, source, evidence, record and proposal-set revisions against the manifest. Recheck before submission and hold any changed case. Keep confirmed source and Apply evidence independent of the model result.
- Store validated results as current evidence-bound proposals through the bound producer. Use the existing protected proposal panel and add the current proposal status to the operational view if needed. Preserve the sealed run observations and their original routing. Ensure an old result stays visible as history without becoming current. Verify an unbound reviewer cannot read the proposals.
- Keep routing, review and publication as separate actions. On the disposable PostgreSQL path, verify one proposal and one claim per exact request, a stale case hold, a duplicate attempt, mandatory Investment Legal review, and an unchanged catalogue. Use the mocked transport tests before considering a live run.

```sh
node --experimental-strip-types --test \
  tools/acd/editorial-reference/hosted-evaluation-plan.test.mjs \
  tools/acd/editorial-reference/editorial-operating.test.mjs \
  tools/acd/editorial-reference/model-pilot-v3.test.mjs \
  tools/acd/editorial-reference/run-model-pilot-v4.test.mjs
```
