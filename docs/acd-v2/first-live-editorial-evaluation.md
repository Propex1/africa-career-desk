# First live ACD editorial evaluation

The 29 November 2026 pilot increased holdout mapping coverage from two to 15 cases. Eligibility agreement improved on paired cases but yielded the same number of usable holdout agreements overall as v1.1. Six responses failed the exact-quote check. The results support further evaluation within the editorial workflow. They provide no independent estimate of holdout accuracy.

## Run and evidence

Draft PR #20 at commit `041657652ccf716bfa2da623e22c6d879988dc3f` ran once with approval digest `73aa7b547997444b7d7ec2736274f8e2afa17a3a0c105963ed6e4318b3ae46a3`. The pinned model was `gpt-5.4-mini-2026-03-17` with medium reasoning. The locked 28 vacancies comprised 25 holdouts, two provisional legal controls and the owner-confirmed Beltone control. All 28 requests returned HTTP 200. There were 22 validated responses, six citation rejections and zero retries. Every validated response required editorial review and had publication readiness set to `not-ready`. [Locked pilot plan](../../tools/acd/editorial-reference/pilot-plan-v2.json) · [Draft PR #20](https://github.com/Propex1/africa-career-desk/pull/20)

## Confirmed control and provisional performance

v1.1 matched all four confirmed Beltone IR Analyst decisions. The raw model response also matched, but the validator rejected an ellipsis added to a citation. The model therefore produced zero accepted results on the one confirmed control. The holdout contains zero independently confirmed labels.

| Holdout measure | Frozen v1.1 | Effective model proposal |
|---|---:|---:|
| Scope agreement on 20 paired cases | 8/20 | 11/20 |
| Career-area agreement where a provisional area was supplied | 1/12 | 12/12 |
| Subcategory agreement where a provisional child was supplied | 1/12 | 10/12 |
| Job-function agreement where a provisional function was supplied | 1/13 | 11/13 |
| Full mappings across all 25 cases | 2/25 | 15/25 |
| Scope agreements across all 25 cases | 11/25 | 11/25 |

The raw model agreed on eligibility in 16 of the 20 paired cases. On the provisional legal controls, both systems returned Needs Review and Investment Legal. v1.1 supplied both activity mappings and the model left both unresolved.

The model recognized the RMB Structurer’s derivatives duties and the Stanbic Uganda VP’s substantive financing responsibilities. v1.1 excluded the latter, while the model included it and chose Corporate Banking over the provisional Project & Structured Finance label. No accepted model result directly reversed a provisional in-scope or out-of-scope label. Four cases marked Needs Review were included anyway. Absa structured-product distribution, InfraCredit technical diligence, Mastercard partnerships and Absa post-close integration need closer scrutiny of the primary work product and who uses it. Credit committee support can be substantive, but the cited InfraCredit duties more directly establish engineering assessment than underwriting. Three of four raw exclusions moved to review after the model claimed missing duties while citing available duties.

Ashburton’s Credit Research Head illustrates a classification and legal-routing error. Independent credit approval, covenant assessment and workouts better support underwriting than general investment research. Working with legal documents did not establish substantive legal execution. The legal hold remained effective. For IFC’s Associate Investment Officer, duties were absent and review was appropriate, but the model cited the job title as summary text and failed validation.

The model validated two of three French responses. CFG’s SME Credit Analyst matched the four provisional decisions, citing cash-flow analysis and committee submissions. CFG’s Senior Banker matched the area and function, differed on the child and was held on eligibility. Proparco’s French and Standard Bank Angola’s Portuguese responses recognized financing work but failed verbatim citation checks. v1.1 abstained on all four original-language cases.

## Citation regression distinctions

| Vacancy | Original citation failure | Separate editorial issue |
|---|---|---|
| ARM-Harith Head of Finance | Inserted ellipsis | Raw Finance Leadership mapping underweighted NAV, capital calls and waterfalls. |
| GuarantCo Credit Manager | Changed capitalization | Frontier-market duties and Nairobi coverage leave the extent of the Africa mandate for review. |
| IFC Associate Investment Officer | Title attributed to the summary | Absent duties still require review. |
| Proparco corporate investment officer | Inserted ellipses and joined noncontiguous text | Investment and Financing & Origination remain distinct function choices. |
| Standard Bank Angola debt solutions manager | Inserted ellipses | Recovered excerpts support project-debt analysis. Editorial confirmation is pending. |
| Beltone IR Analyst | Inserted ellipsis | Raw scope, area, child and function matched the confirmed control. |

The Phase 3 fixtures preserve the six original wire decisions and reviewer-selected evidence IDs. Repairing the citation protocol leaves substantive decisions to independent adjudication.

## Metering and preservation

OpenAI reported 62,276 input and 42,977 output tokens, including 25,163 reasoning tokens. The total was 105,253 tokens with zero cached input. Metered cost at the locked rates was $0.2401035, including rejected responses. The runner reserved $0.81143925 under the $2.00 cap. The posted promotional credit debit was outside the available usage evidence.

The private review archive holds the original manifest, provider responses, execution journal, usage summary, full results and matched-input comparison. Keep it in an authorized editorial artifact store if workspace retention is limited. Request and response identifiers, timestamps at the individual request level, transport captures and other runtime metadata stay in the restricted archive. Use the checksums below to identify the original artifacts.

| Artifact | SHA-256 |
|---|---|
| Original locked manifest | `6bd542ebe80089407d3d3167011a2d280ab30ff9785d1def7db07d6f60df7004` |
| Provider responses | `a82484fd50a9a7780a64d5e5b59dc52ebbc3dfab11e538e9db044ecdeb7ba9f5` |
| Execution journal | `caf4a10309825800751d5cb5980e6c88e73ad9be89f2964341bc0de5eddecd27` |
| Case comparison | `fed5aca7cc578c5cc830f557161c1537b0a35354efd6d12e5cd8565abda9f654` |
| Detailed results | `de0359f76659eef8e934afd7365691735536057bcc76d6c86cce86336f2b95a8` |
| Execution summary | `5b9cf7b8d60465d0e2c76da1d1c806d862a0a4b2967b5bd7560c0ffda6d0bfa3` |

## Matched-input case comparison

Scope is abbreviated as In, Out or Review. Classification fields are career-area ID, subcategory ID and Job Function. Dashes indicate unresolved fields. The provisional references are editorial hypotheses.

| Vacancy | Editorial reference | v1.1 | Effective model proposal |
|---|---|---|---|
| ACD-0019 · Private Equity Investment Associate (en) | In · private-markets / private-equity-growth / Investment (provisional) | In · — / — / — | In · private-markets / private-equity-growth / Investment |
| ACD-0214 · Structurer (en) | In · global-markets-structuring / structuring-financial-engineering / Structuring & Financial Engineering (provisional) | Review · — / — / — | In · global-markets-structuring / structuring-financial-engineering / Structuring & Financial Engineering |
| ACD-0244 · Portfolio Manager (OMAO) (en) | In · asset-management-research / portfolio-management / Portfolio & Asset Management (provisional) | Review · — / — / — | In · asset-management-research / portfolio-management / Portfolio & Asset Management |
| ACD-0310 · Chargé d'Affaires M&A H/F (en) | In · investment-banking-advisory / ma-corporate-finance / Research & Analysis (provisional) | Review · — / — / — | In · investment-banking-advisory / ma-corporate-finance / Investment Advisory |
| DRAFT-0126e362f348 · Distribution & Syndication Associate (en) | In · banking-structured-finance / trade-syndicated-finance / Financing & Origination (provisional) | Review · — / — / — | In · banking-structured-finance / trade-syndicated-finance / Financing & Origination |
| DRAFT-1087098186fa · Investment Banking Vice President, Debt Financing Solutions (en) | In · banking-structured-finance / project-structured-finance / Financing & Origination (provisional) | Out · — / — / — | In · banking-structured-finance / corporate-banking / Financing & Origination |
| ACD-0026 · Assistant Vice President, Origination and Structuring (en) | In · banking-structured-finance / project-structured-finance / Financing & Origination (provisional) | In · investment-banking-advisory / capital-markets / Financing & Origination | In · banking-structured-finance / project-structured-finance / Financing & Origination |
| ACD-0029 · Finance Business Partnering Manager - Kenya (en) | In · corporate-finance-strategy / fpa-finance-leadership / Finance Leadership (provisional) | In · corporate-finance-strategy / fpa-finance-leadership / FP&A & Business Partnering | In · corporate-finance-strategy / fpa-finance-leadership / Finance Leadership |
| ACD-0018 · Head of Finance (en) | In · private-markets / infrastructure-real-assets / Fund Finance & Operations (provisional) | In · — / — / — | invalid-output (citation-mismatch) |
| ACD-0146 · Sustainability Specialist (Loan Book) (en) | In · development-finance / investment-lending / Impact & ESG (provisional) | In · — / — / — | In · development-finance / investment-lending / Impact & ESG |
| ACD-0285 · Credit Research Head (en) | In · — / — / Risk & Underwriting (provisional) | In · — / — / — | Review · — / — / — |
| DRAFT-423529c4a0a4 · Structured Solutions Sales Specialist (en) | Review · global-markets-structuring / institutional-sales-trading / Institutional Sales (provisional) | Review · — / — / — | In · global-markets-structuring / institutional-sales-trading / Institutional Sales |
| ACD-0027 · Clean Energy Technical Analyst (en) | Review · — / — / — (provisional) | In · — / — / — | In · banking-structured-finance / project-structured-finance / Risk & Underwriting |
| ACD-0037 · Credit Manager (en) | Review · banking-structured-finance / project-structured-finance / Risk & Underwriting (provisional) | Review · — / — / — | invalid-output (citation-mismatch) |
| DRAFT-b43d108779d4 · Director, Business Development - Travel & Entertainment (en) | Review · — / — / — (provisional) | In · — / — / — | In · corporate-finance-strategy / strategic-finance-investments / Strategic Finance |
| ACD-0243 · Mergers & Acquisitions Integration Lead – Inorganic Growth Execution (en) | Review · — / — / — (provisional) | Review · — / — / — | In · corporate-finance-strategy / strategic-finance-investments / Strategic Finance |
| ACD-0093 · Senior Evaluation Officer, IDEV (en) | Out · — / — / — (provisional) | Review · — / — / — | Review · — / — / — |
| DRAFT-0ded2321a796 · Commercial Manager - Malawi (en) | Out · — / — / — (provisional) | Review · — / — / — | Out · — / — / — |
| DRAFT-64faaeb3a173 · Director Consulting (en) | Out · — / — / — (provisional) | Review · — / — / — | Review · — / — / — |
| ACD-0063 · Chargé.e de projets junior - I&P Ecosystèmes Dakar (en) | Out · — / — / — (provisional) | Out · — / — / — | Review · — / — / — |
| ACD-0089 · Associate Investment Officer (en) | Review · — / — / — (provisional) | Review · — / — / — | invalid-output (citation-mismatch) |
| DRAFT-472a9bebe060 · Senior Banker (fr) | In · banking-structured-finance / project-structured-finance / Financing & Origination (provisional) | Review · — / — / — | Review · banking-structured-finance / corporate-banking / Financing & Origination |
| DRAFT-51760136ae78 · VIA – DOUALA – CHARGE-E D’INVESTISSEMENT CORPORATE PROPARCO - H/F (fr) | In · development-finance / investment-lending / Financing & Origination (provisional) | Review · — / — / — | invalid-output (citation-mismatch) |
| DRAFT-e186e2df5fcd · Analyste Crédit TPME (fr) | In · banking-structured-finance / corporate-banking / Risk & Underwriting (provisional) | Review · — / — / — | In · banking-structured-finance / corporate-banking / Risk & Underwriting |
| DRAFT-f58827920969 · Gestor de Soluções de Dívida (pt) | In · banking-structured-finance / project-structured-finance / Financing & Origination (provisional) | Review · — / — / — | invalid-output (citation-mismatch) |
| DRAFT-e770d8631261 · IR Analyst (en) | In · corporate-finance-strategy / corporate-investor-relations / Corporate Investor Relations (confirmed) | In · corporate-finance-strategy / corporate-investor-relations / Corporate Investor Relations | invalid-output (citation-mismatch) |
| DRAFT-4142b13c28a8 · Senior Legal Counsel / Principal Counsel (en) | Review · private-markets / infrastructure-real-assets / Investment Legal (provisional) | Review · private-markets / infrastructure-real-assets / Investment Legal | Review · — / — / Investment Legal |
| ACD-0250 · Legal Officer — Fund of Funds & Structuration (en) | Review · private-markets / fund-investments-secondaries / Investment Legal (provisional) | Review · private-markets / fund-investments-secondaries / Investment Legal | Review · — / — / Investment Legal |
