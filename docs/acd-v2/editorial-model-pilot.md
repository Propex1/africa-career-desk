# ACD editorial model pilot

This draft stacks on [PR #18](https://github.com/Propex1/africa-career-desk/pull/18) at `c0ade50a2590529def3152bbb06edb980fc53284`, which depends on [PR #17](https://github.com/Propex1/africa-career-desk/pull/17) and [PR #14](https://github.com/Propex1/africa-career-desk/pull/14). It preserves the eligibility v1.0/v1.1 code, historical reference, 46 development cases, 90-case holdout and prior evaluation results. The seven career areas and 23 subcategories retain their approved IDs and labels.

## Why this path is separate

PR #14 supplies historical vacancy evidence, policy, an initial deterministic baseline and the distinction between publication and eligibility. PR #17 introduces the frozen v1.1 candidate and a proposal contract validator. PR #18 independently replays v1.1 and adds provider-compatible structured output, an execution budget and a journal. Its provider adapter still calls PR #17’s validator, which reruns v1.1 to check geography, legal remit and minimum duty evidence. [Frozen v1 policy](eligibility-framework-v1.md) · [PR #17 evaluation](editorial-validation-v11.md) · [PR #18 holdout and code review](independent-model-evaluation.md)

| Architectural issue | Pilot behaviour |
|---|---|
| Mostly English phrase matching gates geography. French prose such as “Afrique Centrale” can be missed; a foreign location may also obscure an explicit mandate. | The model identifies African location, African mandate, explicitly non-African-only remit or uncertainty. It must quote exact retained text. Location alone cannot support a foreign-only exclusion. Unclear geographic evidence routes eligibility to review while a well-grounded activity can remain proposed. |
| English title and duty patterns determine whether legal work qualifies. A valid specialist legal recommendation can be rejected, and ordinary participation in a transaction can be mistaken for legal work. | The model describes the legal remit and cites the relevant duties. Direct or possible Investment Legal, an Investment Legal job-function recommendation, or a trusted routing flag triggers mandatory review. The two known legal cases carry flags outside the provider payload. An inconsistent legal function stays unresolved pending review. |
| Deterministic activity and function rules have weak coverage on unseen roles. Requiring agreement with those outputs would import their abstentions and errors. | No v1.1 eligibility, category, function or geography output participates in pilot validation. The model assesses the primary work product, its beneficiary and decision responsibility. It can propose any supported registry pair and function or leave a field unresolved. |
| Evidence location is easy to validate superficially. A real duty index may support an unrelated claim. | Citations carry a source reference and exact original-language substring. Definite eligibility and proposed mappings need duty citations, and geography uses appropriate reference types. A correct substring still requires an editor to verify semantic relevance. |
| Model calls must be unable to confer publication authority. | The adapter sends no tools and accepts a closed schema. The only output is a revision-bound proposal with mandatory human review and publication readiness fixed to **not ready**. The pilot can write only its local journal. It has no store, admin route, database credential or publication capability. |

Malformed shape, stale identity or revision, invented quotes, out-of-registry combinations and outside-scope output with a mapping are rejected and reported separately. Genuine gaps and conflicting evidence are preserved as review outcomes. A well-formed response and the effective recommendation are both retained, so review can distinguish the model's reasoning from policy routing. The validator does not establish that a literal quote semantically proves a claim. Human interpretation and source quality remain decisive, including when the model overlooks a legal remit or follows misleading vacancy text in its reasoning.

## Locked pilot

[Selection](../../tools/acd/editorial-reference/pilot-selection-v2.json) · [Locked approval manifest](../../tools/acd/editorial-reference/pilot-plan-v2.json) · [24-case adjudication packet](pilot-editorial-adjudication.md)

| Item | Setting |
|---|---|
| Selection | 28 unique vacancies ordered before model execution. 25 are holdout cases and three are development controls, including the sole existing owner-confirmed Beltone label and two provisional Investment Legal controls. |
| Evidence | 24 retained editorial views and four original-language excerpt views, three French and one Portuguese. All seven areas have a proposed example. The list includes specialist positives, four provisional negatives, borderline duties, unresolved risk and missing duties. |
| Inference inputs | Vacancy ID and revisions, title, employer, screened summary, retained duties and location fields. Native views use verified original-language excerpts in place of English duties and summary. Historical decisions, editorial labels, previous recommendations, requirements, inferred region and trusted legal flags stay outside the provider payload. |
| Provider and model | OpenAI Responses, standard service tier, `gpt-5.4-mini-2026-03-17`, medium reasoning. No tools and `store: false`. |
| Versions | Protocol `acd-editorial-pilot/1.0.0`, prompt `acd-classification/2.0.0-pilot`, validator `acd-proposal-validation/2.0.0-pilot`. The plan binds the frozen inputs, per-request hashes and evaluation code. |
| Limits | 4,096 output tokens per attempt, including reasoning tokens. 45-second request timeout. One retry on a qualifying transient HTTP error, for at most 56 requests. Ambiguous transport failures stop the run without retry. |
| Pricing and cap | USD 0.75 per million input tokens and USD 4.50 per million output tokens. The conservative room for all 56 attempts is **USD 1.6228785**. The enforced local reservation cap for this run is **USD 2.00**. |

The reservation accounts for uncached input using serialized UTF-8 bytes plus an overhead allowance and all allowed output tokens. It is an operational estimate. The runner checks reported usage and stops if the provider exceeds its reservation. The actual bill remains subject to provider metering and prices. Use a dedicated evaluation credential and a provider-side spending control as available, and reconfirm rates before approving the run. [Provider model snapshot, reasoning settings and rates](https://developers.openai.com/api/docs/models/gpt-5.4-mini)

## Tests and reporting

On the 28 locked input views the frozen v1.1 candidate proposed five mappings and abstained on 23. Its eligibility decisions were nine in scope, 17 Needs Review and two outside scope. This is the matched-input deterministic baseline for the pilot. It uses the same selected text and fields, including original-language views. It does not alter the independent holdout report.

The complete mocked run validated 25 responses across 28 planned cases and made one simulated retry. It exercised four proposed mappings, 21 mapping abstentions, a mandatory legal hold with a proposed mapping, an invalid action field, malformed JSON and a refusal. Mock decisions are prescribed test inputs. They exercise the measurement and validation path and establish no model accuracy. Unit checks also cover mismatched identity/revision, forged quotes, disallowed area/function combinations, an overseas mandate supported only by French prose, conflicted geography, missing duties, trusted legal routing and embedded publish/remove instructions.

Live journal replay will report planned and validated counts, invalid and unrecorded responses, raw versus effective eligibility, mapping coverage, scope and mapping abstentions, and per-axis agreement with provisional judgments. The held-out cases and development controls have separate counts. The sole owner-confirmed development control is reported on its own. There are zero independently confirmed holdout labels. Record citation relevance and missed or unwarranted classifications manually against the adjudicated cases before drawing conclusions.

```sh
node tools/acd/editorial-reference/run-model-pilot-v2.mjs
node --test tools/acd/editorial-reference/model-pilot-v2.test.mjs tools/acd/editorial-reference/independent-evaluation.test.mjs tools/acd/editorial-reference/framework-v11.test.ts tools/acd/editorial-reference/framework-v1.test.ts tools/acd/editorial-reference/reference.test.ts
node tools/acd/editorial-reference/evaluate-holdout-v11.mjs --verify-source --summary
node tools/acd/editorial-reference/evaluate-benchmark-v11.mjs --verify-source --summary
npm run acd:test
npm run acd:v2:preflight
npx tsc --noEmit --incremental false
```

## Execution decision

The pilot is ready for explicit approval as an offline, proposal-only evaluation. After approval of the exact manifest and USD 2.00 cap, provision a scoped key in `ACD_MODEL_EVAL_OPENAI_KEY` through a secret channel. The execute mode requires that manifest’s approval digest and the credential. It reserves each attempt before sending and exclusively creates a private, digest-named journal. The same workspace cannot claim the same run twice. An interrupted run leaves a partial journal and requires fresh approval for any additional requests.

For approved execution, supply `--execute-approved=<approvalDigest>` to the runner. Review the resulting journal offline using `--review-log=<journal path>`. No real model call has been made in preparing this PR.

Before production integration, adjudicate the 24-case packet without seeing model outputs, add duty-backed negatives and more original-language cases to an independently labelled evaluation set, and run the approved pilot. Verify semantic grounding, model/provider failure behaviour and actual costs. Then test a revision-invalidated editor-only proposal queue in shadow mode, with separate authenticated human decisions for approval, publication and removal.
