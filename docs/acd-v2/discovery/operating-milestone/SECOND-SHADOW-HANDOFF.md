# Official discovery checks for 1 December 2026

This is the second Zurich observation day requested in [issue #25](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7295421964). The [dated evidence manifest](2026-12-01-official-checks.json) records the official posting URLs, short duty excerpts and application results. Checks used the public web reader or a read-only request. Application forms were not submitted and no sign-in was attempted.

| Source | Listings visible / reported | Official details retained / attempted | Apply followed / details (verified) | Outcome and monitoring route |
| --- | --- | --- | --- | --- |
| [Scatec](https://www.scatec.com/en/career/vacant-positions/) | 63 / unknown | 4 / 4 | 4 / 4 (3) | Partial. Three Cape Town roles reached role-specific iCIMS sign-in. One site-operations listing had a readable framed detail and a conflicting standalone HTTP 410. Use the official index with pagination verification and preserve iCIMS IDs. |
| [British International Investment](https://isw.changeworknow.co.uk/bii/vms/e/careers/search/new) | 6 / 6 external | 3 / 3 | 1 / 3 (0) | Partial. The public ChangeWorkNow list supplied three role details and dates. The checked Apply flow did not expose a verifiable role form. Use the public list and detail URLs, with Apply checked separately and transient application destinations omitted. |
| [African Development Bank](https://afdb.jobs2web.com/go/Regular-Staff/3626201/) | 6 / 6 category | 3 / 3 | 3 / 3 (0) | Partial. Use the official Regular Staff view and cross-check the corporate vacancy list. The broad ATS search showed a conflicting empty result and the corporate list returned an access error when opened. Three Apply links led to the generic careers page in the public reader. |
| [EBRD](https://jobs.ebrd.com/search/?q=) | 25 / 39 on page one | 2 / 2 | 2 / 2 (0) | Partial. Page two separately reported 44 total. Both sampled roles appeared on page one. Both Apply links again redirected to the generic home page. Retain the exact prior keys and content hashes. |
| [Partech Workable](https://apply.workable.com/partechpartners/) | Unknown | 0 / 0 | 0 / 0 (0) | Failed. The markdown could not be read and its public Workable shell supplied no verifiable listing or empty marker. The separate portfolio job board is for investee companies. Monitor employer announcements manually until the first-party recruitment route can be verified. |
| [M-KOPA Ashby](https://jobs.ashbyhq.com/M-KOPA) | Unknown | 0 / 0 | 0 / 0 (0) | Failed. Cloud denied the JSON request and the public web reader could not establish list coverage. Retain the existing Ashby adapter and recheck board/API parity in an authorised environment before relying on it. |

The batch contains **12 observations across six source checks**. Ten are outside the original ten-feed pilot and two are EBRD rechecks. Three checks produced observations outside the pilot. The pinned 425-record main catalogue contains one exact URL match, live Job `DRAFT-ee872619d52d` (PSF Treasury Risk Analyst). The indexed corporate page and ATS share position number 50115030. AfDB advertised the role on behalf of PSF, the named employer. The other eleven observations lack an exact catalogue URL match. This is evidence for deduplication and editorial review. Ten application destinations were followed and three role-specific sign-in routes were confirmed. Two BII details have an Apply control whose destination was not followed. Scope and eligibility remain with Agent A. Partial and failed checks provide no evidence of withdrawals.

The EBRD Funds Analyst listing describes a cross-regional mandate for the Funds Team. EBRD’s official Equity Funds project disclosures include African Development Partners IV and Amethis MENA Fund III. They corroborate Africa exposure at team level. The role description gives no individual Africa allocation, and Apply remains unverified. [Role detail](https://jobs.ebrd.com/job/London-Analyst%2C-Fund-Investments/1461506033) · [African Development Partners IV](https://www.ebrd.com/home/work-with-us/projects/psd/56161.html) · [Amethis MENA Fund III](https://www.ebrd.com/home/work-with-us/projects/psd/56921.html)

## Resolve the priority employer queue

All seven remaining P1 workbook rows were rechecked. Three additional employers qualified for development announcement watch and now have separate identities in Batch 21. Their business and specialist relevance are supported. Dedicated recruiting routes and current vacancies remain unverified. The registry now contains **375 employers** and the [verification queue](remaining-verification.csv) has **75 unresolved rows**. The dated changes are below.

| Workbook row ID | Decision | Evidence and next monitoring method |
| --- | --- | --- |
| 4 · Al Ahly Financial Investments Management | Keep entity verification open | The branded AFIM team page and NBE materials confirm the asset manager. Confirm hiring ownership relative to Al Ahly Capital Holding before registering another route. [Company team](https://www.afim.com.eg/team) |
| 7 · Algebra Capital Management Ghana | Register `employer-436-algebra-capital-management-ghana` | SEC and the firm confirm the Ghanaian fund manager. Review official announcements fortnightly and distinguish it from sister company Algebra Securities when attributing roles. [Employer](https://www.algebracapital.com.gh/about-us) · [SEC](https://licensees.sec.gov.gh/licensees/FundManager.php) |
| 31 · Attijari Asset Management Senegal | Keep entity verification open | A group report identifies the Senegal operation. Use employer follow-ups to determine if CBAO or the group career route covers the asset manager. [CBAO group relationships](https://www.cbaobank.com/fr/nos-partenaires-votre-service) · [Group recruitment](https://recrutement.attijariwafa.com/) |
| 48 · Mergence Investment Managers | Register `employer-437-mergence-investment-managers` | Official pages document public and private markets in Southern Africa. Review employer news and announcements fortnightly and keep country-level hiring attribution. [Employer](https://mergence.co.za/) |
| 52 · Sanlam Investment Management | Keep entity verification open | Company records name the South African legal entity. A recruiting route scoped to that entity and distinct from Sanlam Allianz still needs corroboration. [Sanlam company records](https://documents.sanlam.co.za/Promotion%20of%20Access%20to%20Information%20manual%202015.pdf) |
| 83 · Sterling Capital Kenya | Register `employer-438-sterling-capital-kenya` | Official site and Kenya CMA verify the broker/adviser. Watch official announcements fortnightly. Its client sign-up portal provides no recruitment coverage. [Employer](https://sterlingib.com/about-us/) · [Kenya CMA](https://licensees.cma.or.ke/licenses/2/) |
| 87 · Attijari Capital Management | Keep entity verification open | Group material identifies Attijari Invest as its private-equity arm. Resolve the workbook entity name and its recruiting relationship to the registered corporate finance affiliate. [Group capital markets](https://emarkets.attijariwafa.com/) · [Group recruitment](https://recrutement.attijariwafa.com/) |

## Heartbeat diagnosis

Both 29 November runs were scheduled. The monitor started at 14:11 UTC and the watchdog at 15:52 UTC, later than their configured times. The available logs show the actual trigger and start times. They give no reason for the delay.

The scan collected lists from nine sources. Partech’s Workable parser found an empty table without explicit zero-opening evidence. The scan’s final failure-reporting step marked the monitor job failed. The independent persistence job succeeded, and the watchdog passed its durable-state check. It failed the separate same-day health gate because it requires a successful scheduled scan. The correct operational follow-up is to resolve Partech’s first-party route and retain the two health signals for diagnosis. [Private monitor run](https://github.com/Propex1/acd-monitoring-private/actions/runs/46271494623) · [Private watchdog run](https://github.com/Propex1/acd-monitoring-private/actions/runs/46280865977)

## Reproduce the private batch

Pins are main [`920650f`](https://github.com/Propex1/africa-career-desk/commit/920650f25e2550747b547c74e5b066941f198af1), the original [private report at `0ae9ac6`](https://github.com/Propex1/acd-monitoring-private/blob/0ae9ac6c820d1b3c2bf10d781f41aaca28733d14/candidate-report.json), and Agent B’s [daily runner at `680f8bd`](https://github.com/Propex1/africa-career-desk/blob/680f8bdbd091dbf442aceaaba8191bb27961b77b/tools/acd/backend/DAILY-SHADOW.md). Set `ACD_MAIN_CHECKOUT` to a detached main checkout at that commit, `ACD_D_CHECKOUT` to this Agent D checkout, and `ACD_SHADOW_DIR` to a private output directory. Generate the URL-only catalogue capture, then use the [first handoff recipe](SHADOW-HANDOFF.md#generate-the-private-input) with that catalogue to produce `day-one.json`. Its digest matches the original first-day batch.

```bash
umask 077
(
  cd "$ACD_MAIN_CHECKOUT"
  "$ACD_D_CHECKOUT/node_modules/.bin/tsx" -e '
    import { OPPORTUNITIES } from "./src/data/opportunities.ts";
    const records = OPPORTUNITIES.map(({ id, sourceUrl, applyUrl }) => ({ id, sourceUrl, applyUrl }));
    process.stdout.write(JSON.stringify({ records }));
  '
) > "$ACD_SHADOW_DIR/catalogue.json"

cd "$ACD_D_CHECKOUT"
npm run --silent acd:discover:shadow-batch -- --official \
  "$ACD_SHADOW_DIR/catalogue.json" \
  docs/acd-v2/discovery/operating-milestone/2026-12-01-official-checks.json \
  "$ACD_SHADOW_DIR/day-one.json" > "$ACD_SHADOW_DIR/day-two.json"
```

Both historical batches and the generated output stay private. The exporter validates the catalogue and first-day hashes, checks the registered source identity and Zurich date, and retains the two EBRD vacancy keys and raw description bytes. It feeds the existing `{day, checks}` handoff with a `MonitoringSourceResult` and matching vacancy evidence. New roles retain the displayed duties and source context, with no inferred closing dates. Use the original captured timestamps with the isolated runner. Durable day-two replay and owner sampling remain with Agents B and A.

Two exports produced identical bytes. Day-two SHA-256 is `c76d12264544d406daaf719e2e4069188aa554850cb9bc542ddf03de3f988d1a`. Both EBRD observation hashes match day one. Agent B’s runner at `5c26d44` and `680f8bd` accepted all six checks and 12 vacancy records at its input boundary and rejected altered evidence before storage. All 198 ACD tests, TypeScript, scoped lint, the content check and the Batch 21 dry run passed.
