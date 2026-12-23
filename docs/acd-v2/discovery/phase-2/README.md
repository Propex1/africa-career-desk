# Phase 2 employer expansion

Workbook assessed on 29 November 2026. The input was ACD_Employer_Universe_Selection_Audit_v1.xlsx, SHA-256 `f8d146824b8e92ac5561787236ac2b22e35e00c3349c27ee5a1d0807308fa49f`. The comparison used the 213-record effective registry in phase 1 commit `67901f9` and the same checkout’s 416-record catalogue projection, including dated additions and historical records.

## Reconciliation and rollout

| Scope | Reconciliation |
|---|---|
| Existing Registry sheet | 204 of 206 name occurrences match the effective registry. GroFin and STANLIB carry forward their prior qualification holds. Nine effective registry records have no matching baseline name occurrence, including the second Globeleq and InfraCredit records. |
| Employer Prospects | 243 rows, including 42 original prospects and 201 directory-led additions. The workbook prioritised 87 P1, 130 P2 and 26 P3. |
| Priority Omissions | 10 separate rows, including two P1. Enko Capital and Corridor Asset Management enter the research roster. Eight remain in the related-entity or verification queue. |
| Combined decision | 61 registrations, three existing registry matches and 189 follow-ups across 253 candidate rows. Follow-ups include 149 source or evidence checks, 28 entity checks and 12 shared-route reviews. |
| New development roster | 274 records across 15 batches. The 61 registrations include MTN and Aruwa under catalogue IDs that predate this phase. All 213 existing records retain their IDs and batch membership. |

The workbook’s nominal 449 is 206 + 243, an inventory total before entity review and before the ten omission rows. Its 145 asset management prospects remain in the crosswalk. The Dashboard, Method and Sources, Selection Audit, Geography Audit and Improved Method informed the selection and coverage analysis. The [baseline crosswalk](baseline-crosswalk.csv), [effective-registry-only records](effective-registry-only.csv) and [candidate reconciliation](candidate-reconciliation.csv) cover all 459 employer data rows. The [research queue](research-queue.csv) places omissions first within their provisional priority and records the next check and any related entity.

Registration required an identifiable business with evidenced finance or investment activity, as supported by an employer source, recruitment route, catalogue record or corroborated regulator evidence. Directory participation alone generally leaves a prospect in the queue. Registration retains the workbook priorities as research ordering. No numeric scores were assigned. A careers page is optional for an official announcement watch. Shared routes guide research while the exact vacancy employer is established from its evidence. Citi South Africa, Ecobank Group and Mirova reuse existing research records. The 12 shared-route reviews retain separate entity leads.

| Development batches | Employers | Suggested manual coverage |
|---|---:|---|
| Batch 12 | 20 | Prioritise official boards across infrastructure, development finance, Francophone markets, investment and banking. |
| Batch 13 | 16 | Check specialist boards, including Camco and South African asset managers. |
| Batch 14 | 20 | Watch official announcements. Enko, Corridor, Sango, Aruwa, Injaro and several private-market firms lead this batch. |
| Batch 15 | 5 | Watch remaining specialist announcements. |

Of the 61 registrations, 36 have a manual recruitment route and 25 have a business-evidence watch. The [source inventory](source-inventory.csv) contains 112 entries. It records 62 official business routes, 46 reviewed manual recruitment routes, one historical JazzHR fallback and three failed API probes. Of the 46 manual routes, 36 were readable or verified as official destinations. Ten carry rendering, index-only or hiring-entity limitations. The inventory records source date, access status, hiring scope and recruiting evidence where available. The primary CIC website requires rendering. Its older JazzHR board exposed several notices past their deadlines.

### Enko group disposition

- Register **Enko Capital** once. Its group website and IFC disclosure substantiate Africa public debt, private credit and private equity activity. An official 2024 announcement documents staff appointments. The current investigation found no dedicated official vacancy index. Watch the parent and regional official announcements manually. [Company strategies](https://enkocapital.com/strategies/) · [IFC disclosure](https://disclosures.ifc.org/project-detail/SII/50305/dfp-eicf-enko) · [Historical appointments](https://enkocapital.com/wp-content/uploads/2024/04/Rachel-Siby-Public-Press-Release.pdf)
- **Enko Capital Central Africa S.A.** has a separate legal identity with the Yaoundé office and funds verified by Enko and COSUMAF. Keep it as a related hiring-entity lead under the parent research record pending a distinct official recruitment channel. [Group history](https://enkocapital.ci/enko-capital/) · [COSUMAF products](https://cosumaf.org/liste-de-produits?intermediary=enko-capital-central-africa-sa)
- **Enko Capital West Africa** is a regional channel. Review its announcements under the Enko research record and retain each posting's exact employer. Assess Enko Capital Management LLP and investment teams from the actual hiring notice. Fund names identify investment vehicles and are recorded as business evidence. [West Africa group page](https://enkocapital.ci/enko-capital/) · [Group disclosures](https://enkocapital.com/disclosure/)

The [coverage review](coverage-gaps.md) identifies material omissions across the existing seven career areas, including BDEAC in Central Africa, Gapi in Mozambique and BFA in Angola. Its [market matrix](prospect-coverage-by-market-and-area.csv) measures workbook sampling and research disposition.

## Controlled vacancy discovery

Eleven employers were checked across the manual and API controls. Individual details were sampled for nine. Counts reflect the official pages seen, including cached employer pages. Manual sample counts are independent of aggregate board counts.

| Measure | Result |
|---|---:|
| Individual official posting URLs sampled | 24 |
| Exact URL matches in the 416-record catalogue | 5 |
| Potentially new and visible, pending editorial review | 9 |
| Explicit closing date had passed | 6 |
| Out-of-Africa control posts | 2 |
| Indexed official detail requiring rendering | 2 |
| Live JSON collectors attempted / successful | 3 / 0 |

Acumen displayed eight postings and CrossBoundary displayed 21. CIC’s legacy board displayed 17 links including expired jobs. Scatec showed 65 global iCIMS links. The [posting sample](controlled-manual-postings.csv) records original URLs and exact catalogue IDs. The [source checks](controlled-source-checks.csv) record coverage at each board. Exact matching used both known source and application URLs after conservative normalization. A unique URL match is advisory and subject to Agent B’s identity rules.

Cloud direct requests to Acumen Greenhouse, M-KOPA Ashby and Standard Bank Kenya SmartRecruiters failed on connection. Direct proxy checks received a denial. The official browser-facing routes provided independent manual evidence. Treat cached, rendered and legacy sources as limited until individual dates and application routes are confirmed.

## Discovery implementation and handoff

- **Ashby** reads the documented public postings feed. It skips unlisted roles, keys each listing by posting ID, preserves separate job and apply URLs, and retains original-language evidence. Structural errors and conflicting rows surface as incomplete coverage. [Ashby public API](https://developers.ashbyhq.com/docs/public-job-posting-api)
- **SmartRecruiters** reads the documented country-filtered listing and detail routes. It checks the reported total, advances by actual offset, deduplicates posting IDs and retains earlier observations when a later page or detail fails. The pilot checks at most 100 listings with up to four concurrent detail requests. An access restriction stops additional batches of detail requests. [SmartRecruiters public Posting API](https://developers.smartrecruiters.com/docs/endpoints)
- **Greenhouse** remains available through the phase 1 opt-in pilot. Unsupported sources now return an explicit manual-review outcome.
- All three opt-in feed configurations remain inactive. The manual roster is available in the development research tools.

```bash
npm run --silent acd:research:prepare -- --batch batch-12 --dry-run
npm run --silent acd:backend:shadow -- capture > /tmp/acd-catalogue.json
npm run --silent acd:discover:pilot -- \
  --source acumen-greenhouse-pilot \
  --source m-kopa-ashby-pilot \
  --source standard-bank-ke-smartrecruiters-pilot \
  --catalogue-snapshot /tmp/acd-catalogue.json
```

The capture command reads the local catalogue projection. The pilot emits raw collection fields and a `monitoringResult` in JSON, with a nonzero exit for incomplete coverage. Each result shares the run ID and includes the source ID in the outer `source` object. The handoff uses the existing `acd-v2/1` `MonitoringSourceResult` with timestamps, source-scoped posting keys, original evidence text and SHA-256 evidence hashes. Application URLs and raw posting fields remain in the companion `vacancies` array. Save the envelope when both are needed. Generic job-board URLs and ambiguous matches produce no `existingOpportunityId`.

**Agent B** can consume the [JSON handoff fixtures](../../../../tools/acd/tests/fixtures/monitoring-source-results.json) without a database. The tests produce matching successful, failed and empty results and assert original text, hashes, URLs and advisory catalogue matches. Scope a vacancy lookup to canonical employer, source and posting key. Use run ID and source check identity for replay. Retain failed and partial checks independently of vacancy state. Source and apply URLs remain as received. Validate or sanitize raw HTML at rendering boundaries. Durable ingestion, canonical reconciliation and editorial workflow remain backend work.

**Agent A** owns vacancy eligibility and the existing taxonomy. Discovery preserves source evidence for classification. The existing proposal and editorial flow applies once source evidence and precise catalogue identity are available.

Run bounded manual checks using the existing research tools. For automation, compare two successful direct runs against the official human-facing board and record pagination, access and coverage parity before any activation. The 189 deferred rows remain in the research queue, including 41 P1 follow-ups.
