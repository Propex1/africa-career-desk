# Employer expansion and discovery

See the [discovery operating milestone](operating-milestone/README.md) for the 189-candidate decisions, current monitoring evidence and replay instructions.

See the [Phase 2 audit and implementation](phase-2/README.md) for the later selection workbook and expanded development roster.

Assessment and source checks completed on 29 November 2026 against `acd-v2` at `688e81e7191cb26fecfcb813323fb8453f9a2a26`. The tracked employer research workbook is `data/imports/Africa_Finance_Investment_Source_List_v2_researched.xlsx`.

## Workbook reconciliation

| Main sheet disposition | Rows |
|---|---:|
| Matched to an existing registry identity by workbook ID | 142 |
| Matched to an existing registry identity by name or aliases | 5 |
| Configured in the new manual research batch | 7 |
| Held for source or employer attribution | 2 |
| Duplicate workbook row | 1 |
| **Total** | **157** |

The main sheet has 142 Include, 12 Include – selective, one Monitor and two rows without a decision. The 55 High-Conviction Adds rows repeat workbook IDs 101–155 from the main sheet. The Dashboard, Dropdown Lists and Research Summary provide workflow metadata. The 20 Logo Map Triage entries are tracked in their own audit because they mix legacy leads, existing employers and suggestions. The two trailing workbook rows resolve to the existing TLG Capital and a repeat of Phatisa.

The effective roster grows from **206 to 213 research registry records** across 11 batches, with three separate legacy collector employer IDs. Absa and Nedbank already had employer IDs in published records. The expansion registers those same IDs for research. The roster retains the two historical duplicate pairs for Globeleq and InfraCredit. Use workbook IDs 123 and 124 for new checks and retain the original records under IDs 156 and 157 for history. Group hiring channels also overlap across Afreximbank/FEDA, CrossBoundary Group/Energy, PIDG/InfraCo/GuarantCo and World Bank Group entities. Keep source and hiring-entity evidence for these cases. Impact Fund Denmark is added as an alias of the existing IFU identity. [Employer rename announcement](https://impactfund.dk/news/new-name-greater-ambitions-ifu-becomes-impact-fund-denmark/)

The [row-level reconciliation](employer-reconciliation.csv) records each workbook disposition and its source gap. The [logo-map review](logo-map-triage.csv) records which of those leads already have coverage. The main sheet contains 37 populated career URLs. After the expansion, 111 main-sheet rows still lack a dedicated careers URL in the research registry. This count measures the registry field. Some of those employers have official homepages, legacy collector coverage or other leads.

## Rollout

| Priority | Employer coverage | Method |
|---|---|---|
| 1 | Nedbank, Ecobank, Absa, Citi | Weekly manual review of the group boards, professional and early-careers boards, and country results. Check vacancy details and pagination. |
| 1 | Investec, Société Générale CIB, Coronation Merchant Bank | Weekly manual review starting from verified official routes. Record Investec access failures and Société Générale country/entity ambiguity. |
| 2 | Acumen, CrossBoundary, Globeleq, M-KOPA, Chapel Hill Denham, EFG Holding, Standard Chartered, Norfund and Impact Fund Denmark | Use the refreshed official routes on the existing batches. Pilot the Acumen feed before considering unattended coverage. |
| Hold | GroFin, STANLIB, PIC vacancy mechanism, TLG Capital vacancy channel | Confirm GroFin employer linkage and current hiring, STANLIB attribution through Standard Bank, and any dedicated PIC and TLG vacancy channels. |
| Defer | Legacy logo-map names and low-frequency leads | Prioritise sustained evidence of finance recruitment before adding a recurring check. |

[Recruitment source inventory](recruitment-sources.csv) records 37 source entries, including checked official routes, older routes retained for history, and access limitations. Broad employer boards are appropriate discovery inputs. Use country and hiring-entity filters where available and retain ambiguous finance roles for Agent A to assess from the duties. Low relevance applies to parts of a board, including retail sales, general support and non-African hiring, and to low-frequency logo-map leads. Capture official recruitment announcements as evidence where a board is missing. LinkedIn is an optional manual lead through permitted public access. The indexed EFG Jobs page yielded no verified employer post during this pass.

The existing SQLite discovery run has unattended Workable and BambooHR adapters, a manual Cornerstone fallback and manual LinkedIn coverage. The research registry feeds immutable batch tasks and structured v1.1 results with source coverage. A validated results file can be previewed against existing evidence before explicit local review import. The lifecycle workflow separately checks known public records. This change composes the expansion in the effective research registry and leaves the original roster file intact for the existing ACD 2.0 preflight. Existing task snapshots, batch memberships, source identifiers and SQLite history are preserved. The new sources are inactive for unattended discovery.

```bash
npm run acd:research:prepare -- --batch batch-11 --dry-run
npm run acd:discover:pilot -- --source acumen-greenhouse-pilot
```

The first command previews the seven-employer task. The second checks only the opt-in Acumen JSON source and emits raw observations or coverage failure as JSON. It does not open SQLite. For the manual research cycle, use the existing [discovery runbook](../../africa-career-desk-discovery.md) and [research instructions](../../../tools/acd/research-instructions.md).

## Observed discovery results

Official-page counts below come from the web verification surface and represent listings visible there at check time. They are not total unique vacancies or an editorial shortlist.

| Source | Observed | Limitation |
|---|---|---|
| Acumen Greenhouse | 8 global postings, including 2 explicitly located in Africa | Both Africa postings already appear in ACD under the same official URLs. [Acumen board](https://job-boards.greenhouse.io/acumen) |
| CrossBoundary JazzHR | 21 posting links including Africa-based and multi-country roles | The board covered Advisory and Energy together. One checked Côte d’Ivoire posting matched the ACD URL. [CrossBoundary board](https://crossboundary.applytojob.com/) |
| Nedbank Financial Advisory and Markets | 0 category matches plus 25 fallback group listings | The fallback included one exact sampled ACD match, Senior Quantitative Analyst. [Nedbank category](https://jobs.nedbank.co.za/go/Financial-Advisory-and-Markets-Jobs/715001/) |
| Citi South Africa | 2 listings | Snapshot from the preceding week. The Nigeria page result was too old for a current count. [Citi South Africa](https://jobs.citi.com/location/south-africa/5441/953987/2) |
| Ecobank | Indexed professional and graduate detail pages, including a Ghana treasury-risk example | The unfiltered Oracle board required rendering, so the full count remains unknown. [Professional board](https://fa-emqf-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1004/jobs) |
| Coronation Merchant Bank | 0 on the official page, with an explicit empty state | Coverage is limited to this page. [Careers](https://www.coronationmb.com/careers/) |
| Chapel Hill Denham | 1 official programme detail verified | Board root required rendering, so full count remains unknown. [Programme](https://recruitment.chapelhilldenham.com/job/view/11051?application_source=Direct) |
| Globeleq, Absa, EFG Holding, Société Générale | Official recruitment routes found | No reliable full count through the text view. Globeleq's careers widget showed a loading message. |
| Investec ATS, Acumen JSON feed | Official Investec route returned 403. Acumen pilot returned `inaccessible` and 0 retrieved postings. | Both are access failures. Direct environment probes encountered a proxy denial across the representative source hosts. |

The four exact duplicate examples were checked against the approved catalogue files using the Acumen IDs `8960114002` and `8960167002`, CrossBoundary key `Afj3GbbrJC`, and Nedbank key `1460609833`. These are a sampled lower bound. The legacy preview comparator reads base opportunity literals and recognises only three legacy employer IDs. Full duplicate reconciliation against dated catalogue additions and historic/alias IDs remains a shared integration requirement.

## Agent A and Agent B interfaces

- **Agent A** owns eligibility and classification using the seven-area, 23-subcategory taxonomy. The research batch and adapter retain titles, source keys, location as published, official links, evidence and timestamps. Board membership or employer priority does not determine classification. For proposal creation, use the current catalogue revision and exact evidence via the existing proposal contract. Retain the original source text and any translation as distinct evidence.
- **Agent B** owns durable ingestion and canonical employer routing. Use `MonitoringSourceResult` in `acd-v2/1` for the shared boundary. Scope source vacancy keys by source and employer, preserve source outcome and check time, hash the captured evidence, and distinguish empty success from partial, blocked and failed checks. Dedupe ATS posting IDs and canonical vacancy URLs against all selected catalogue records and observed historic aliases. Keep cautious matches available to reviewers. Separate discovery observations from the PostgreSQL shadow catalogue selection and proposal store. The collector emits local evidence and has no write into the shared backend.
- **Before unattended rollout**, compare two successful representative feed runs with public board listings and record live parity and pagination. Keep account-protected or browser-rendered sources manual until a permitted supported route is verified. Reconcile subgroup routing with Agent B and review sampled finance relevance with Agent A. An inaccessible or empty source never establishes that a previously recorded vacancy closed.
