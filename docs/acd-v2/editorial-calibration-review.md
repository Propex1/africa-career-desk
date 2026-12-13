# Editorial calibration and hosted evaluation handoff

The review branch starts from the hosted operations review commit `0d2c493f49fb1db1b3f6714f5a5e5622d9b34de2`. The opt-in review profile reuses the evidence-ID prompt, validator, taxonomy and backend adapter from the editorial reference work in draft PR #26 at `5d3beca3301a3e9537a8c845c2542f3e1dce46d4`. The `3.2.0-review` profile incorporates the historical calibration. Frozen pilot plans retain their original behaviour. [Operating rulebook](operational-editorial-rulebook.md) · [Earlier pilot findings](first-live-editorial-evaluation.md)

## Historical calibration

Agent B's restricted reader returned 196 calibration cases across 42 employers, with 128 historical approvals and 68 rejections. Case IDs, reviewed fingerprints and exact descriptions were unique within this set. The read-only transaction verified zero unrelated relation grants. The analysis used the projected descriptions, locations and outcomes. It did not access owner notes or the independent evaluation sets. [Restricted access handoff](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7675372131)

The offline diagnostic ran Framework 1.1 over all 196 cases. It used bounded responsibility sections for 99, explicit duty clauses for 65, alternate source layouts for 20 and manually delimited sections for 10. Two cases retained no duties for this replay. One had only search-index evidence and one needed language-aware assessment of the original Japanese duties. Role context and qualifications were omitted from the diagnostic to avoid treating employer or candidate claims as duties. Manual comparison of the definite disagreements used the original descriptions to check apparent scope, mixed duties and extraction omissions. Historical decisions supply selection signals. They do not establish current availability, a reason for rejection, or an approved taxonomy tuple.

| Historical outcome | Framework Include | Framework Exclude | Framework Review | Review guard replay |
|---|---:|---:|---:|---|
| Approved | 61 | 5 | 62 | 61 include, 67 review |
| Rejected | 16 | 10 | 42 | 16 include, 10 exclude, 42 review |

The guard replay applied the new exclusion check to the framework's offline dispositions. All five historical approvals with a definite offline exclusion went to Review on retained deal origination, financing execution or institutional markets duties. All ten exclusions aligned with historical rejection stayed outside scope. The 16 historical rejections with an offline inclusion remained subject to investigation. Some descriptions showed genuine credit, lending or risk work, so historical rejection alone provides an insufficient basis for excluding similar work today. Six baseline outputs mapped an area, subcategory and function. The calibration view provides no confirmed mappings against which to score them. Treat these counts as in-sample diagnostics.

Three patterns informed the changes.

- **Institutional coverage and financing.** Retained capital-markets cues appeared in 16 approvals and two rejections. Cross-selling occurred alongside both institutional work and general account growth. Require evidence of the vacancy's corporate lending, advisory execution or institutional markets responsibilities. Distinguish coverage from trading by the actual work product. A definite incidental-work exclusion goes to Review when another retained duty shows possible specialist origination, institutional distribution or financing execution. The evaluator records the conflicting duty number in the scope reason.
- **Commercial and product work.** Commercial cues appeared in 13 approvals and 17 rejections, and product or delivery cues in four approvals and seven rejections. A product portfolio, pricing, margin or a tender estimate can serve commercial operations. Compare the beneficiary and the decision affected with actual forecast, scenario, capital appraisal or underwriting responsibilities. The prompt now asks for this distinction before proposing FP&A, Strategic Finance or a banking classification.
- **Credit and risk.** Deal and credit work-product cues appeared in 28 approvals and seven rejections. Risk cues appeared in 20 approvals and six rejections. Look for the candidate's own credit recommendation, covenant assessment or stress-test analysis and how it is used. Keep substantive finance eligible when a cross-cutting risk mandate lacks a precise child. Review competing primary duties or unclear African remit. The authenticated Investment Legal flag still requires review.

Cue groups overlap and are phrase counts by case on the retained duty slices. They guide review and prompt wording. The runtime guard is deliberately narrow and uses English cue patterns. The prompt still asks the model to interpret the original language and cite the source. The guard never turns an exclusion into an inclusion. An evidenced exclusively non-African mandate still supports exclusion. [Calibrated review profile](../../tools/acd/editorial-reference/classification-calibration-review.ts)

Keep the 173 historical evidence-review cases and the nine candidate holdouts out of calibration. Before calling those nine independent, have the private corpus custodian compare exact identity and revision, normalized source URL and employer/title, and near-duplicate duties against unpublished examples and previously exposed cohorts. Keep uncertain overlaps out of blind scoring and have the custodian join labels only after predictions are sealed. [Independence findings](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7673296414)

## Offline preflight and live evaluation

Agent B can export the one sealed 13 December 2026 Zurich run in the format accepted by `buildHostedEditorialPlan`. Read the 15 current discovery rows and receipts in one read-only snapshot. Verify the official source, confirmed identity and exact Apply URL for active cases. Confirm that each current revision is the sealed observation or a verified successor for the same requisition. Supply the run's `day` and `inputHash`. Each `cases` entry contains the sealed `observedRevisionId`, the current `revisionId`, `recordRevision`, `proposalSetRevision`, `availability`, `verifiedApplyUrl`, and the existing `EditorialInput` as `input`. Confirmed expired or closed cases stay in the manifest without a request. Unresolved availability holds the batch. A read-only preflight can use a placeholder producer actor and empty requirements. These two fields are omitted from the provider request and inference key. Keep the export and private manifest out of Git. [Sealed run handoff](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7671686697)

```js
import { buildHostedEditorialPlan } from "./tools/acd/editorial-reference/hosted-evaluation-plan.mjs";

const plan = buildHostedEditorialPlan(privateLedgerExport);
console.log({ cases: plan.cases.length, maximumUsd: plan.config.budgetUsd });
```

The initial preflight found 15 exact Apply receipts and empty duty fields. The later integration bound 57 reviewed excerpts to 15 verified successor revisions. The 13 cases with duty evidence form the evaluation cohort. A fresh official-source run confirmed the two FinDev deadlines had passed, so both cases remain in the manifest as skips. The original observation and its Apply receipt remain part of each binding. [Verified deadline recheck](https://github.com/Propex1/africa-career-desk/actions/runs/49105180919/attempts/2)

The bound cohort reserves one standard OpenAI Responses request per active vacancy with no retries and up to 4,096 output tokens each. The rates are USD 0.75 per million uncached input tokens and USD 4.50 per million output tokens. The `3.2.0-review` prompt adds 1,681 bytes to each of the 13 requests. Under the planner's conservative byte-based ceiling, that raises the previous input ceiling from 191,725 to 213,578 tokens. The output ceiling stays at 53,248. The recomputed maximum is **USD 0.39979950**, which supersedes the provisional USD 0.40628850 estimate based on 222,230 input tokens. The model remains `gpt-5.4-mini-2026-03-17` with response storage disabled. [Model rates](https://vercel.com/ai-gateway/models/gpt-5.4-mini)

The protected `editorial-preflight` phase reads the bound manifest and provider metadata using GET requests. It checks the direct OpenAI model with `ACD_MODEL_EVAL_OPENAI_KEY` and can check the Vercel balance with `ACD_MODEL_EVAL_GATEWAY_KEY`, both scoped to the `acd-operations-preview` GitHub environment. A direct model-access success does not verify OpenAI credit. Confirm available OpenAI API credit and spending settings in the corresponding organization. The Vercel check reports regular credit and Token Pass balances separately. Its catalog lists the GPT-5.4 mini alias. A switch from the dated snapshot would require a separate manifest and owner approval. [Vercel balance API](https://vercel.com/docs/ai-gateway/sdks-and-apis/rest-api) · [Workflow](../../.github/workflows/acd-preview-operations.yml)

The planner is offline. Before any live attempt, confirm the provider credential and available funding, recheck the current revisions, and record owner approval of the exact manifest digest and maximum reservation. Reuse the existing evaluator's sequential transport and private, exclusive journal safeguards. Apply the existing stop handling for auth, funding, rate limits, unknown usage and ambiguous transport. A started attempt consumes its reservation. Keep provider responses inaccessible to the adjudicator until the independent judgments have been recorded.

Score these 15 as an operational cohort. Record include, exclude, review, skip, invalid and unattempted counts across all 15. Compare eligibility and the area, subcategory and function tuple separately. Record direction-specific errors among independently resolved sampled cases and separate lifecycle and evidence holds. Sample exclusions as well as inclusions across sources. Give first priority to exclusions with cited financing or institutional duties and inclusions justified mainly by product, delivery or commercial KPIs. Escalate material duty or geography conflicts, potential Investment Legal and consequential mapping differences. This cohort supplies a small operational check. Independent holdout accuracy remains a separate measure.

## Agent B integration

- Retrieve the complete 57-excerpt packet through the private Codex handoff. Review the retained official descriptions with Agent A and bind verbatim responsibilities and any evidenced geography through the existing discovery evidence revision path. Track the original sealed observation as the predecessor. Preserve the sealed ledger row and reverify the Apply receipt against the new revision when required. Resume preflight after the new bindings exist. [Private pickup instructions](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7675859338)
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
