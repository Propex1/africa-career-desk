# Daily backend shadow operation

This workflow implements the Agent B milestone in [Issue #25](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7292686758). It runs against disposable PostgreSQL using the existing editorial identity, claim and audit tables. The production publishing pipeline is outside this workflow.

## Run a cycle

1. Apply migrations on a fresh disposable database using the [backend runbook](README.md). The combined order is Agent A's inference safeguards `009`, then the daily ledger `010`, then route provenance `011`. Use the combined checkout for a durable shadow rehearsal. Recreating a backend-only test database avoids inserting `009` into already-applied migration history.
2. Collect a bounded source batch with Agent D's `monitoringResult` from [PR #22](https://github.com/Propex1/africa-career-desk/pull/22) at `1149dac`. Save a private JSON file with the Zurich `day` and `checks`. Each check has a registered `sourceId`, the `MonitoringSourceResult` as `result`, and matching `CollectionHandoff` records as `vacancies`. Supply source keys, offset timestamps, raw excerpts and predecessor revisions. An optional `sourceReviews` entry must match the exact source vacancy key, raw content hash, posting URL and verified Apply destination. Record the check time, availability and identity, and supply affirmative evidence for an Africa or exclusion finding. Missing or conflicting facts stay unknown. Resume with the same batch.
3. Use `npx tsx tools/acd/backend/daily-shadow-cli.ts collect FILE` for manual routing. Add `--policy` in the combined checkout to evaluate existing authenticated proposals with [Agent A's versioned rules](https://github.com/Propex1/africa-career-desk/pull/26) at `d1632c1`. For a rehearsal that submits proposals, call `runDailyShadow` with a local bound producer, `agentAAdapter` and hand-prepared or fixture replies. The router receives current case, proposal, record, source and evidence identifiers and database-validated excerpts. Only the trusted review input can establish official-source and exact application verification.
4. Read the private report with `npx tsx tools/acd/backend/daily-shadow-cli.ts report YYYY-MM-DD`. In the rehearsal, the exception queue runs from 18:00 to 07:00 Zurich time. Use the existing authenticated editorial interface to inspect evidence, accept, reject, correct, or request more evidence. The audit report links each decision to its original proposal, including evidence, model, prompt, policy version and reasons.
5. From 07:00 until 18:00 Zurich time the following day, the report proposes a batch for a separate publication approval. It checks the latest revision and proposal set, source and route evidence, a less-than-24-hour observation, the deadline and the latest human decision. Mandatory Investment Legal review, conflicting evidence and unsupported taxonomy cannot enter through automatic acceptance. An in-scope unresolved vacancy can be accepted for eligibility while awaiting a supported mapping. A new independent check may still be needed before actual publication. Reports contain revision tokens for an eventual approver to revalidate.

The private report supplies `samplingPacket` with current-case denominators and up to three candidates per outcome. Pass its `policyRoutes` array to Agent A's feedback exporter after the owner has reviewed cases with an authenticated editorial login. The exporter joins by case, proposal and all three revisions. Earlier daily rows without an exact policy receipt remain in history and require an editorial decision to enter a proposed morning batch.

The command has no deployment, network-collection, provider, publication or scheduling interface. It uses the existing loopback disposable database guard. The two check windows are rehearsal defaults. Failed or partial sources are visible in the report. A missing listing or a failed source does not cause a withdrawal. The dashboard counts observed, accepted, excluded, routed to review, blocked, stale, inference outcomes and measured disagreements among explicitly reviewed automatic decisions. The sample is suitable for inspecting corrections, with no population accuracy inference.

## Pause, retry and rollback

- A quota, transport, decoder or unknown claim outcome stops further inference and records a durable pause. `report` exposes the pause and the run remains unfinished with prior items intact. A differing input manifest or policy version cannot replace it.
- After inspecting the claim ledger, use `npx tsx tools/acd/backend/daily-shadow-cli.ts resume "reason"` to record the operator decision. Held or in-progress claims remain protected. Replay the same input with no classifier for manual handling, or resume ordinary unfinished work after resolving the incident. Do not delete an ambiguous claim to obtain a new inference attempt.
- Use `npx tsx tools/acd/backend/daily-shadow-cli.ts abort YYYY-MM-DD "reason"` to close and invalidate that day's proposed batch while retaining discovery and editorial history. The public board selection is untouched. The [restore runbook](README.md#restore-rehearsal) covers the database archive and requires deliberate re-binding of editor and producer logins.
- Operational entry points use the trusted disposable storage pool. The producer, editor and public-reader roles have no direct privileges on daily shadow storage. The report is private and may contain source evidence and editorial notes. A single job gets deduplicated by source identity or held for duplicate posting URL, shared employer requisition or a known catalogue match.

## 30 November integration rehearsal

An isolated checkout combined A #26 at `d1632c1`, D #22 at `c31fa98`, the backend branch and `main` at `920650f`. Preflight and catalogue reconciliation passed there with 425 records, 123 Jobs, seven Programmes, 19 Open Applications and 36 redirects. The release branch still needs an approved sync from `main`.

The bounded sample used five real postings from two partial public source checks. CrossBoundary's official board and same-requisition forms were visible in the public web view. The development environment's direct ATS request returned 403. Proposals were hand-prepared from retained duties. The versioned policy produced the following owner sampling packet.

| Outcome | Sample | Reason |
| --- | --- | --- |
| Include, mapped | [Analyst, Senegal](https://crossboundary.applytojob.com/apply/H5AR9vjMfA/Analyst-Senegal) | Modelling and valuation support transaction advisory. One proposed morning candidate requires separate approval. |
| Include, unresolved | [Associate, The Gambia](https://crossboundary.applytojob.com/apply/XwOeUO2FLt/Associate-The-Gambia) | The duties support financing. The retained excerpt leaves the precise mapping open. |
| Exclude | [Monitoring and Evaluations Specialist, The Gambia](https://crossboundary.applytojob.com/apply/iZ0k5DHakz/Monitoring-And-Evaluations-Specialist-The-Gambia) | The primary work is programme evaluation and donor reporting. |
| Review | [Finance & Operations Manager](https://crossboundary.applytojob.com/apply/DmVLnkIGXq/Finance-Operations-Manager) | Review the balance of platform funding and operational duties. |
| Blocked | [Project Cost Controller](https://careers-scatec.icims.com/jobs/2578/project-cost-controller---12-month-contract/job) | The official detail was readable. The exact Apply destination remains unverified. |

The public sample contains two inclusions, one exclusion, one review and one blocker. Use these cases for targeted feedback, with separate denominators for inclusion and exclusion.

### Retained monitoring sample

Agent D's [bounded exporter](https://github.com/Propex1/africa-career-desk/blob/1149dac436ca3d1932c47b7fca1be736cde33d5b/docs/acd-v2/discovery/operating-milestone/SHADOW-HANDOFF.md) at `1149dac` reproduced the same private input twice from the pinned archived report and current catalogue. Its output covered five observations from four source checks. Three checks were partial and Partech retained a parsing failure with zero observations.

- The two CrossBoundary observations qualified for eligibility using hand-prepared proposals and the versioned rules. The mapped Senegal Analyst reached the proposed morning batch. The Gambia Associate retained unresolved classification.
- The Acumen opening matched existing catalogue entry `DRAFT-c425f1e0ee28`. Both EBRD cases retained their independently corroborated closing dates and stayed blocked because their Apply routes led to a generic page. The failed parser produced no withdrawal.
- The run finished idempotently in disposable PostgreSQL and kept the catalogue selection unchanged. The report records the exact route receipts and source-check outcomes. The hand-prepared proposals and five observations provide no estimate of full-feed coverage or model accuracy.

Owner reviews are pending. Protected operational identity, recurring schedules and any production publication boundary each require separate approval.
