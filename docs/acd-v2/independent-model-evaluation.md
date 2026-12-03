# Independent evaluation of eligibility v1.1

This work depends on draft [PR #17](https://github.com/Propex1/africa-career-desk/pull/17) at `63864a4f4a118cabdf0c2effa9e463e245db41ad` and its historical reference dependency, [PR #14](https://github.com/Propex1/africa-career-desk/pull/14). The v1.1 candidate, the 46 development cases and the approved registry are byte-for-byte preserved.

## Sample and authority

The [holdout](../../tools/acd/editorial-reference/holdout-v1.json) has **90 additional vacancy records** from the frozen repository snapshot. It contains 86 recovered individual jobs, of which two lack duty text, plus four historically rejected vacancy observations with incomplete sources. Each row contains the exact retained input, revision, provenance, recorded history and an evidence-based provisional assessment. Duties are numbered from one. The 86 recovered jobs were selected across institutional finance, investing, risk/ESG, commercial boundaries and evidence/language gaps. Selection covers all seven career areas by example and deliberately concentrates hard cases.

Selection excluded all 46 development IDs and the earlier named PR #14 challenges. Employer/title identities and shared source URLs were screened. A duty-token Jaccard check at 0.70 found no near-duplicate pairs. PIC's indirect property analyst shares a generic careers URL with the development sample's public-markets multi-manager. Their duties, mandates and record IDs are distinct, and the overlap is logged. The source archive predates v1.1, so this establishes case disjointness from the documented development examples. The sample is purposive and is drawn from the same historical archive. Its editorial assessments are provisional and were written from the evidence before the frozen re-run. There are zero independently owner-confirmed holdout labels.

Among the retained editorial inputs, 83 have English duties, one has English context and French duties, and six have no duties. Four vacancies retain quotable original-language duties verified against the recovered source revision. They support three French and one Portuguese paired excerpt views. The natural-language comparisons reuse vacancy IDs with separately hashed inputs. They are sensitivity checks. A pair may differ in completeness and wording as well as language. The retained corpus cannot support a multilingual error-rate estimate.

The rejected workbook records preserve scope, geography, internal-restriction and source-verification reasons. They establish historical decisions. The missing duties prevent an independent current classification for any of them, including the two that mention scope or geography. Workbook cases remain a separate evidence-gap cohort. No historical decision is used as a confirmed label.

## Results from the frozen candidate

| Measure | Recovered jobs |
|---|---:|
| Cases | 86 |
| v1.1 in scope / Needs Review / outside scope | 42 / 42 / 2 |
| Provisional analyst in scope / Needs Review / outside scope | 59 / 22 / 5 |
| Eligibility agreement with analyst assessment | 55 |
| Career area / subcategory / Job Function agreement | 26 / 25 / 21 |
| Agreement on all four fields | 10 |
| v1.1 proposed subcategory / unresolved | 4 / 82 |
| Unresolved when analyst proposed a subcategory | 59 |
| Needs Review on analyst in-scope cases | 21 |
| In scope on analyst Needs Review cases | 5 |
| Suspected false exclusion on analyst in-scope case | 1 |
| In scope on provisional outside-scope cases | 0 |

Agreement counts include matching abstentions and are diagnostics. The [replayed summary](../../tools/acd/editorial-reference/holdout-v11-summary.json) includes transition counts and per-language comparisons. There is no measurable owner-confirmed accuracy. All four workbook cases stayed on hold. Among the five recovered cases provisionally outside scope, v1.1 rejected one and held four for review. This sample cannot establish a false-inclusion rate.

The main failure is classification coverage. Four of 86 recovered roles received a subcategory, and two of those subcategories differ from the analyst proposal. Concise duty descriptions demonstrate the problem. RMB's Structurer explicitly designs and hedges complex derivatives, and Old Mutual Namibia's Portfolio Manager makes allocation and buy/sell decisions. Both examples stay in Needs Review with no category. By contrast, the candidate correctly abstains from a single child for Ashburton’s cross-strategy credit-risk remit. It also holds both duty-free recovered records and keeps publication readiness independent.

| Original-language view | Retained editorial result | Original-language excerpt result |
|---|---|---|
| CFG Senior Banker, French | Needs Review, unresolved | Needs Review, unresolved |
| Proparco Corporate Investment, French | In scope, unresolved | Needs Review, unresolved |
| CFG Analyste Crédit TPME, French | Needs Review, unresolved | Needs Review, unresolved |
| Standard Bank Angola Debt Solutions, Portuguese | In scope, unresolved | Needs Review, unresolved |

### Code and policy review of PR #17

- **High impact. Narrow phrase gates can suppress clear specialist duties.** The profile requires a mandate regex, often a distinct anchor, at least one signal and a minimum score. Missing a paraphrase can remove a profile entirely. The Uganda Debt Financing VP then falls through to outside scope on a single cross-selling hit, even though credit structuring and term sheets are explicit. Change this only in a subsequent candidate. [Profile and decision rules](../../tools/acd/editorial-reference/framework-v11.ts#L111)
- **High impact. A solitary specialist signal can determine scope even when main duties are commercial.** Mastercard travel partnerships and Africa GreenCo power procurement reach in scope largely from modelling language. Ask whether there is an owned specialist output, who relies on it and what decision it changes. The separate operational conflict patterns do not reliably capture these cases. [Evidence gates](../../tools/acd/editorial-reference/framework-v11.ts#L163)
- **Medium impact. Classification and function signals inherit weaknesses from the profile.** InfraCredit guarantee origination maps to Capital Markets, ARM-Harith infrastructure fund finance maps to Private Equity & Growth, and the Ninety One valuation specialist inherits Investment as a default. A function override also misses the phrase “team of Finance Business Partners” at M-KOPA. The output cites matched duties, but a match does not establish that a duty is primary. [Function and citation path](../../tools/acd/editorial-reference/framework-v11.ts#L205)
- **Medium impact. Geography, language and source sufficiency can conflate.** Accent normalisation does not translate French and Portuguese specialist phrases. Role-level African geography also depends on a mostly English lexicon. Original-text comparisons must capture missing geography separately from missed financial duties. One generic source URL can represent several distinct roles. [Geography checks](../../tools/acd/editorial-reference/framework-v11.ts#L35)
- **Medium impact. The existing runtime validator is reusable, but its offline schema uses composition unsupported by the selected strict provider interface.** The adapter sends a provider-compatible flat nested object and then enforces registry pairs, source binding and citations in the existing runtime validator. The validator still checks Africa and legal gates using v1.1 rules, so native-language failures can come from the validator after a provider returns a sound interpretation. Keep invalid outputs separately and audit gate failures before scoring model accuracy. [PR #17 schema and validator](../../tools/acd/editorial-reference/classification-assistant-v1.ts#L18) · [Provider structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

A subsequent candidate can make work products, transaction lifecycle, authority and evidence language first-class, calibrate scope and mapping abstention independently, and benchmark on a new blinded sample. Preserve this holdout and its results after discussion instead of tuning and retesting it as if it were fresh.

## Opt-in real-model evaluation

The [runner](../../tools/acd/editorial-reference/run-model-evaluation-v1.mjs) defaults to a dry run. It builds requests for the OpenAI Responses API without invoking it in dry-run mode. The plan records the exact dated model, prompt version, protocol version, source revision, request hash, case selection, language view, and local cost reservation. The request separates trusted developer instructions from vacancy evidence and carries no tools or publication actions. It omits labels, decisions, and publication history. A strict schema constrains the wire result. The existing validator checks proposal scope, taxonomy and cited duty indices. The new layer requires uncertainty codes on holds and eligible-but-unresolved mappings. The record keeps citations, editorial eligibility, classification and publication readiness independent. [OpenAI Responses API](https://platform.openai.com/docs/api-reference/responses/create)

For an approved execution, every attempt reserves a conservative estimate before sending. The cap includes retries and abandoned attempts. The estimate uses request bytes and overhead as an upper-bound heuristic at the configured tariffs, and includes the maximum output tokens. Set current provider tariffs and a provider-side project spend limit as well. The local limit cannot guarantee the provider bill. The runner terminates on observed usage above its reservation and on ambiguous transport failures. A small bounded retry loop covers transient HTTP responses. A private, append-only journal records attempts before sending, usage, refusal, invalid results, abstentions and planned items without results. Offline replay reports agreement among validated responses along with coverage and outcome counts for all planned cases. Model-output metrics are pending approval and actual transport validation.

Run the deterministic tests from the repository root with Node 24.

```sh
node tools/acd/editorial-reference/recover.mjs
node tools/acd/editorial-reference/evaluate-holdout-v11.mjs --verify-source --summary
node tools/acd/editorial-reference/evaluate-holdout-v11.mjs --verify-source > tools/acd/editorial-reference/generated/editorial-holdout-v11-results.json
node --test tools/acd/editorial-reference/independent-evaluation.test.mjs tools/acd/editorial-reference/framework-v11.test.ts tools/acd/editorial-reference/framework-v1.test.ts tools/acd/editorial-reference/reference.test.ts
npm run acd:test
npm run acd:v2:preflight
npx tsc --noEmit --incremental false
```

For a dry run, set `model` to a dated snapshot, specify `budgetUsd`, `inputUsdPerMillion`, `outputUsdPerMillion`, `maxCases`, `maxAttemptsPerCase`, `maxOutputTokens` and `timeoutMs` in a local JSON config. Use `--ids=ID,ID` for a pre-registered pilot and `--native` for a separately pinned language run.

```sh
node tools/acd/editorial-reference/run-model-evaluation-v1.mjs --config /tmp/acd-model-eval.json --native
node tools/acd/editorial-reference/run-model-evaluation-v1.mjs --review-log /tmp/acd-model-run.jsonl
```

Following spend approval and key provisioning, execute the frozen plan with the same arguments and add `--execute-approved --journal /tmp/acd-model-run.jsonl`. Use the dedicated `ACD_MODEL_EVAL_OPENAI_KEY` secret. Start with a small pre-specified run that includes a clear positive, a commercial negative, a missing-duty case and a native-language case. Inspect the provider's actual response envelope, reported usage, valid output rate, citation relevance and confidence on the selected cases before expanding. No paid or live model calls were made for this PR.

## Backend integration gates

1. Have the owner adjudicate the policy boundaries below without exposure to model recommendations. Persist label authority, supporting excerpts, adjudication time and source revision. Extend a fresh evaluation cohort with duty-backed negatives and original French and Portuguese descriptions.
2. Run the approved pilot against pinned model and prompt versions. Compare schema validity, costs, evidence relevance, eligibility agreement, mapping coverage and error among classified cases. Review post-validation rejects and disagreements from geography or legal gating.
3. Create an editorial-only proposal adapter with idempotency keyed by opportunity ID, revision, policy, prompt and model. Store each recommendation and its evidence separately from a human decision. A new revision invalidates stale proposals. Reject cross-revision approval and preserve historical lineage.
4. Route weak or conflicting evidence, unsupported taxonomy combinations and expense or provider failures to human review. Test roles, authorization, retries, credential isolation and auditability. Publish and removal must continue through separate explicit human actions.
5. Run in shadow mode first and monitor queue load, abstention by language and high-risk errors. Use a frozen acceptance cohort and operational limits before enabling any editor-facing automation.

## Editorial review package

| Case | Decision to settle |
|---|---|
| Stanbic Uganda Debt Financing VP · DRAFT-1087098186fa | Confirm structured debt and credit-paper ownership qualify despite cross-selling. Provisional Project & Structured Finance. |
| InfraCredit Origination and Structuring · ACD-0026 | Decide whether local-currency guarantees belong primarily to Project & Structured Finance or Capital Markets when markets are a distribution channel. |
| RMB Structurer · ACD-0214 | Confirm actual derivative pricing and hedging qualify directly for Structuring & Financial Engineering despite few duty bullets. |
| Absa Structured Solutions Sales · DRAFT-423529c4a0a4 | Set the threshold for specialist distribution through institutional intermediaries with retail end users. |
| CFG Analyste Crédit TPME · DRAFT-e186e2df5fcd | Confirm French SME credit, projected repayment capacity and guaranteed exposures qualify as Corporate Banking / Risk & Underwriting despite the retail department name. |
| Proparco Corporate Investment · DRAFT-51760136ae78 | Decide the evidentiary threshold for Africa mandate when the work location is embedded only in prose, and how to handle programme-specific applicant restrictions. |
| Standard Bank Angola Debt Solutions · DRAFT-f58827920969 | Confirm Portuguese lender work products carry the same authority as English editorial versions. |
| GuarantCo Credit Manager · ACD-0037 | Determine what Africa mandate evidence is sufficient for a London-based frontier-market portfolio with specialist credit duties. |
| InfraCredit Clean Energy Technical Analyst · ACD-0027 | Decide when engineering diligence directly supporting credit committees is specialist investment support versus outside scope. |
| DBSA Research Specialist · ACD-0099 | Define when sector intelligence and econometrics that serve an investment pipeline qualify as finance. |
| Catalyst Fund ESG & Impact · ACD-0020 and DBSA Loan Book Sustainability · ACD-0146 | Confirm dedicated ESG belongs to the underlying investment field for both venture and development lending. |
| ARM-Harith Head of Finance · ACD-0018 | Confirm an infrastructure GP’s NAV, capital calls and waterfalls classify under its investment field with Fund Finance & Operations. |
| Ninety One Private Markets Valuations · DRAFT-a94c011bab9f | Choose Research & Analysis or Fund Finance & Operations for specialist fair-value ownership. |
| M-KOPA Finance Business Partnering Manager · ACD-0029 | Define when leading business partners and planning cycles becomes Finance Leadership. |
| Ashburton Credit Research Head · ACD-0285 | Decide if broad public/private credit risk should remain without a precise child while retaining a Risk & Underwriting function hint. |
| Mastercard Travel Business Development · DRAFT-b43d108779d4 | Decide whether commercial models and partnership profitability are enough for eligibility without investment authority. |
| Absa M&A Integration Lead · ACD-0243 | Decide how much post-close synergy appraisal qualifies a delivery-led role for Corporate M&A. |
| DBSA Partner-A-District Programme Manager · ACD-0335 | Decide when bankability assessments and financing submissions outweigh programme administration. |
