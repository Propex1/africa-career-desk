# Discovery operating milestone

The [bounded shadow handoff](SHADOW-HANDOFF.md) supplies five checked official observations and explicit coverage evidence for the next isolated rehearsal.

The 30 November direction in [issue #25](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7292686758) calls for real source evidence, practical monitoring cadences and an integrated shadow cycle. The [editorial clarification](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7292765619) favours recall within ACD’s finance and Africa scope. Discovery retains potentially relevant and uncertain source facts for Agents A and B. Existing approval and publication controls apply.

## Employer decisions

| Decision | Rows |
|---|---:|
| Registered in development with corroborated business or recruitment evidence | 98 |
| Assigned to an existing group route with explicit hiring-entity checks | 13 |
| Recruitment or business-source verification remains open | 67 |
| Legal identity or hiring-entity verification remains open | 11 |
| Total | 189 |

The roster grows from **274 to 372 development records** while preserving the original IDs, source IDs and batches. The 98 additions comprise 26 P1, 54 P2 and 18 P3 prospects. Targeted public searches were submitted for all 189 rows. The crosswalk records when a search group returned no usable result. An official company, approved group or issuer source supported each registration. A generic directory or unresolved name match remained a lead. The current public catalogue check used 425 records, of which 123 were public Jobs, at main commit 920650f. The previous 416-record development projection was also checked for identity conflicts.

Among the 98 additions, 29 had a recruitment, group, notice or public employer post lead. Twenty-five of those URLs returned readable pages in the public web checks. Two failed, one could only be confirmed through indexing, and one employer social post was indexed for permitted human review. Twenty employers have an official careers or group board configured for weekly manual check. The remaining 78 use announcement watch, human review of public employer posts, or periodic route verification. A readable URL is an access result. Scope, current jobs and pagination are tracked independently.

- [Candidate decisions](candidate-decisions.csv) retain every workbook row, decision reason, linked group ID and primary route. NSIA Finance is registered under its evidenced NSIA Capital name with the old alias. Enko Central Africa, CFG Gestion, SBG Securities and APM Capital Morocco route through existing group research records with exact employer attribution.
- [Employer monitoring plan](employer-monitoring-plan.csv) covers 372 research records plus the legacy Pula identity. It recommends daily checks for the existing validated feeds, weekly official board checks, and lower-frequency announcement watch or source qualification for sparse firms. These are planning cadences. No job schedule was added.
- [New source checks](new-source-checks.csv) show the business and recruitment routes and their observed access states. The [remaining verification queue](remaining-verification.csv) contains the 78 unresolved rows.

## Discovery routes and operational evidence

| Route | Observed operation | Practical weakness |
|---|---|---|
| Private monitoring | Dedicated monitoring repository has 13 adapter types, persisted history, per-host controls, resumable scan checkpoints and an approved ten-source pilot. The last ten dated snapshots through 30 November span consecutive calendar days. The configured schedule is 05:17 UTC, with a 06:47 UTC watchdog and explicit gates. The latest persisted snapshot completed at 16:52 UTC. | The saved state proves a completed run, but the trigger and reason for the time difference were unavailable. Twenty-two configured rows were skipped and retain October checks. Registry coverage and complete feed retrieval have different denominators. |
| Website production lifecycle | Scheduled deadline pass daily at 01:17 UTC and availability pass Tuesday and Friday at 03:17 UTC, subject to repository gates. It evaluates known public vacancies. | Its schedule gives no new-vacancy coverage. Actions run history could not be verified through the permitted interface. |
| Website development collectors | SQLite discovery has older direct Workable/BambooHR and recorded manual checks. PR #22 adds inactive JSON probes and local research handoffs. | Legacy direct adapters offered a narrower source set and could report an invalid empty body or missing details as complete. The older local duplicate preview does not replace comparison with the full catalogue projection. |
| Manual research and announcements | Immutable research batches support group and sparse sources, employer notices, and permitted human review of public employer posts. | Indexed results can be cached. Client-rendered boards can hide listings, and group URLs can obscure the recruiting entity. Coverage requires dated official role evidence and explicit outcomes. |

The existing private monitor is the practical starting point for a unified daily collection path. It already supports reusable Workable, BambooHR, JazzHR, Recruitee, SuccessFactors, Greenhouse, SmartRecruiters, Workday, RSS and other adapters. Reuse its source contracts and existing pilot before adding another network collector or runner. Keep LinkedIn as manual context where public employer posts can be viewed through permitted methods.

## Measured collection and parity

The permitted private run of **30 November 2026** attempted 10 sources. Nine returned lists, one failed to parse and 22 configured source rows were skipped. The run reported **205 postings**, 200 requests and ten new candidate identities relative to the private ledger. Its older catalogue reference covers 224 records and matched only three of the 205 observations by exact URL.

The new read-only replay recovered **205 of 205** source observations into the ACD 2.0 handoff and compared the exact original detail/apply URLs with current main. **Thirteen** matched live catalogue Jobs. The 192 without exact URL matches include out-of-scope roles, linked equivalents, potential candidates and cases that require freshness checks. The handoff classified eight source checks as successful, EBRD as partial because details were capped at 20 of 45, and Partech as failed because the empty listing had no explicit empty marker. No stale observations from the 22 skipped sources entered the handoff. [Per-source replay counts](controlled-replay.csv)

Official browser-facing cross-checks reproduced totals for Acumen (9), CrossBoundary (21), Meridiam (5, including two spontaneous applications) and Open Capital (1). An independently opened Acumen vacancy URL redirected to a cached error board with 8 jobs. The difference is a source-health observation that requires confirmation. Counts based on visible pages do not establish employer-wide coverage. [Acumen](https://job-boards.greenhouse.io/acumen) · [CrossBoundary](https://crossboundary.applytojob.com/) · [Meridiam](https://careers.meridiam.com/) · [Open Capital](https://opencapitaladvisors.applytojob.com/apply/)

- **Scatec**’s Cape Town Project Cost Controller was visible on the official iCIMS detail and falls outside the ten-feed pilot. Its exact URL was absent from the public catalogue comparison. Capture it through the manual route for scope and freshness checks. [Scatec posting](https://careers-scatec.icims.com/jobs/2578/project-cost-controller---12-month-contract/job)
- **EBRD**’s Sustainable Infrastructure Middle East & Africa and Fund Investments analyst postings were collected as listings with missing deadlines. The official details supplied 7 and 11 December 2026. Use scoped, budgeted enrichment for roles on the first page and subsequent pages, prioritising Africa evidence while retaining the original broad list. [Sustainable Infrastructure](https://jobs.ebrd.com/job/London-Analyst-Sustainable-Infrastructure-Middle-East-&-Africa/1459601433) · [Fund Investments](https://jobs.ebrd.com/job/London-Analyst%2C-Fund-Investments/1461506033)
- **CrossBoundary**’s Senegal Analyst and Gambia Associate were retrieved and independently visible. Neither has an exact current catalogue match. Check duties and identity before treating them as new. [Senegal Analyst](https://crossboundary.applytojob.com/apply/H5AR9vjMfA/Analyst-Senegal) · [Gambia Associate](https://crossboundary.applytojob.com/apply/XwOeUO2FLt/Associate-The-Gambia)
- **AfDB**’s indexed Treasury Risk Analyst was outside the current scan and its official detail was inaccessible through the tool. Verify an official list or RSS path and the actual application route before treating it as open. **Bridge Asset Management** still served an official advert with a closing date of 20 October. The source confirms historic recruiting and expiry. [AfDB lead](https://www.afdb.org/en/vacancy/senior-treasury-risk-analyst-psf-98646) · [Bridge advert](https://www.bridge-am.com/carrieres/offres-demplois/379-stagiaire-conseiller-clientele)

The [official source checks](public-source-controls.csv) preserve the source boundaries for these examples. Direct Cloud probes returned destination-policy denials across the tested ATS and employer domains. The scoped host change did not complete confirmation. The observed private scan and public web checks therefore supply separate operational evidence. Network parity from this development environment remains unverified.

## Implementation and operational priorities

1. **Bring existing successful retrieval into the shadow flow.** The new replay command reads an operator-provided report and emits existing `MonitoringSourceResult` envelopes, raw posting/apply URLs, descriptions, timestamps and advisory exact catalogue links. It retains the private source and job identifiers and uses a stable run ID for the same input bytes. It omits editorial metadata and stale or skipped listings. If multiple sources have shared a job and the report retains only another source’s latest facts, the recovered source is marked partial. The output is local shadow evidence for Agent B. Durable ingestion and routing remain with B, and Agent A owns eligibility and classification.
2. **Measure listing and detail coverage separately.** Keep the 10-source pilot and align the private monitor’s duplicate reference with the latest authorised catalogue capture before judging new-vacancy rate. Add list/board count parity, source-specific timestamp, recoverable detail fraction, direct application verification and prior-run deltas. The legacy development adapters now report malformed Workable empties and missing BambooHR details explicitly.
3. **Expand reliable coverage by source health.** First revalidate the existing outside-pilot employer links for BambooHR, Workday, Ashby and SmartRecruiters using bounded read-only checks. Then check African Development Bank and BII listings and Scatec’s official jobs index. For Partech preserve the parse failure, locate a verified official alternative and compare the result with the human-facing board. Reuse the existing adapters or keep the source manual until access, presentation and scope are verified. Preserve multilingual postings for review and identify paired language versions in source-aware deduplication.
4. **Handle expiry and duplication conservatively.** An exact match is advisory evidence. Verify official deadlines and apply links before lifecycle decisions. For the Open Capital match ACD-0035, the monitor stored a date that the manually opened detail did not independently corroborate. Preserve the discrepancy. A restricted, empty-unproven, partial or skipped source provides no closure evidence.
5. **Use representative measurements in the integrated cycle.** Test one guarded run from real observations into deduplication and editorial routing using Agent B’s isolated shadow pipeline. Compare measured reviewer workload, false exclusions, false inclusions and uncertain cases. Test rollback, correction capture and source failures before owner approval of any schedule or automated publication.

```bash
npm run --silent acd:discover:replay -- /path/to/candidate-report.json /path/to/catalogue-snapshot.json > /tmp/acd-shadow-discovery.json
```

Validation passed 195 tests, TypeScript, content checks and all five new batch dry runs. The release preflight remains blocked because acd-v2 lacks recent main commits. The replay used a separate read-only main checkout for the catalogue comparison.

A nonzero exit reports failed or partial source coverage and retains the JSON output for review. The input report must be a trusted local export. The raw private report and full discovery replay stay in the operator’s private workspace. This development change does not dispatch or alter the private monitoring or public lifecycle workflows.
