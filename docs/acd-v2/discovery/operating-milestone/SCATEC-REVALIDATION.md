# Revalidate Scatec listings and Apply routes

The [1 December coordinator assignment](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7297512598) called for repeatable public-source verification and a recent source and Apply check for Agent B. The development CLI parses bounded official public-page captures. The Cloud shell received CONNECT 403 for both Scatec domains, so the verified transport was the public web reader. The collector sends no network requests. An operator captures the employer index, numbered ATS pages and selected detail/Apply actions. Keep those raw captures private.

## Measured source coverage

- The employer index showed 63 iCIMS vacancy links and a Load more control. The ATS advertised four pages. Following its numbered links yielded 20, 20, 20 and 3 requisitions, or **63 unique requisitions**. Count parity does not establish identity parity across the two rendered views or prove that the employer index has no further pages. The ATS listing render was crawled the previous day. The employer index and selected detail and Apply renders were crawled on 1 December. [Employer index](https://www.scatec.com/en/career/vacant-positions/) · [Public ATS board](https://careers-scatec.icims.com/jobs/search?hashed=-625944646&in_iframe=1&ss=1)
- **Four of four details** were readable and **four of four Apply actions** reached a role-specific email-entry page. Three joined to the paginated ATS listing by exact requisition and matched the retained revision evidence. The Site Document Controller (`2026-2612`) was missing from the ATS list despite the readable detail and entry page, so the collector leaves it unresolved. This check is partial. It provides no evidence of withdrawals. [Site Document Controller](https://careers-scatec.icims.com/jobs/2612/site-document-controller-(noko-project-12-month-contract)/job)
- The controller check captured the official detail at **21:25:00 Europe/Zurich** and its exact requisition Apply route at **21:25:01** on 1 December. It confirmed the retained Cape Town location and cost-forecast duty for `2026-2578`. No closing date was displayed. The public Apply entry was viewed without entering information. The [timed handoff](https://github.com/Propex1/africa-career-desk/pull/22#issuecomment-7324662898) gives the exact URLs, UTC timestamps and content hash. The operator measured the check times when reading the sources.

## Other Apply blockers

| Case | Result in the current check |
| --- | --- |
| EBRD Sustainable Infrastructure (`1459601433`) and Fund Investments (`1461506033`) | 2/2 details and 2/2 Apply actions checked. Each action again redirected to the generic careers homepage. Application status stays unknown. [Sustainable Infrastructure](https://jobs.ebrd.com/job/London-Analyst-Sustainable-Infrastructure-Middle-East-%26-Africa/1459601433/) · [Fund Investments](https://jobs.ebrd.com/job/London-Analyst%2C-Fund-Investments/1461506033) |
| AfDB PSF Principal Risk (`1457791233`) and Corporate and Finance Audit (`1456369133`) | 2/2 details and 2/2 Apply actions checked. Both led to the generic careers homepage. The Treasury Risk catalogue duplicate (`1457790633`) behaved the same way on its separate recheck. [Principal Risk](https://afdb.jobs2web.com/job/Abidjan-PRINCIPAL-RISK-MANAGEMENT-OFFICER%2C-PSF/1457791233/) · [Finance Audit](https://afdb.jobs2web.com/job/Abidjan-Division-Manager-Corporate-and-Finance-Audit-%28PAGL_1%29/1456369133/) |
| BII Financial Services Debt Executive and Associate, and Manufacturing, Agriculture and Food Africa Intern | 3/3 role details reread. The Apply flow previously entered a transient application stage. No further Apply actions performed during this read-only check. The three destinations remain unverified. [Executive](https://isw.changeworknow.co.uk/bii/vms/e/careers/positions/bHTgXIRArmiyxfkf5cE2Dc) · [Associate](https://isw.changeworknow.co.uk/bii/vms/e/careers/positions/dB0ZFMzKHapRCwIiy78-2J) · [Intern](https://isw.changeworknow.co.uk/bii/vms/e/careers/positions/bSaWOR66HfZQo_HLozsRzX) |

The eight earlier nonduplicate blockers still need corroboration. A live detail and a generic redirect, applicant stage or conflicting listing each support different findings. None establishes closure.

## Run the collector on a private capture

1. Save the public reader text for the Scatec index and the exact ATS numbered pages as `index` and `listingPages`. Each object has the observed `url` and `text`. Keep the original line breaks, numbered headings, link labels and job IDs. The CLI accepts the reader's optional `L123:` line prefixes.
2. For each sampled role in `postings`, keep its numeric `sourceKey` and `detail: {url, text, checkedAt}`. A followed public Apply uses `apply: {requestedUrl, url, text, checkedAt}`, where `requestedUrl` is the observed Apply link and `url` is the final observed destination. Use actual offset timestamps. When a link is unchecked, omit `apply`. No forms need to be submitted or accounts opened.
3. Use the same retained JSON as the [second shadow handoff](SECOND-SHADOW-HANDOFF.md#reproduce-the-private-batch) to produce verification objects for unchanged cases. Without it, the collector reports listings and route results. Matching proofs must preserve exact source URL, Apply URL, requisition, retained title, location, duty excerpt and content hash. This particular recheck supports postings with no captured or displayed deadline. New, changed and conflicting cases require current review. The collector emits no editorial or Investment Legal status.

```bash
umask 077
npm run --silent acd:discover:shadow-batch -- --scatec-icims \
  "$ACD_SHADOW_DIR/public-page-capture.json" "$ACD_SHADOW_DIR/day-two.json" \
  > "$ACD_SHADOW_DIR/scatec-verification.json"
```

The observed capture SHA-256 was `f85089665c75032d3a679ecf6f9dcbdb94b5b70053fa8a564b418ede07db2a6a`. Verification output SHA-256 was `ff8a7a3de3ff97acf725af6320d1a1191c84275f903ba073f480adf9b01b4b01`. Agent B attaches the verification object to the exact `morningCheckTargets` binding of the sealed case. Use the original observation day, the actual verification timestamps and B's existing morning age gate. [Agent B morning check runbook](https://github.com/Propex1/africa-career-desk/blob/9942715db072c98b3955051c9675eec76f59b329/tools/acd/backend/DAILY-SHADOW.md#refresh-a-sealed-run)

The 1 December sample exporter still regenerates the original bytes. Future official discovery manifests require an explicit boolean `investmentLegalReview` for every posting. Resolve an unknown value with editorial review before exporting a vacancy.

## Employer verification

Group disclosures corroborated Attijari Capital Management as a separate Moroccan private-market fund manager. It joins Batch 21 for manual announcement watch. A dedicated hiring route remains unverified. The Sanlam group careers portal is accessible, and hiring attribution to the exact South African fund-management entity remains open. The registry now contains 376 employers and the verification queue contains 74. [Attijari fund announcement](https://www.attijariwafabank.com/en/media-space/news/attijariwafa-bank-launches-moroccos-first-investment-fund-dedicated-energy) · [Sanlam careers](https://careers.sanlamcloud.co.za/?locale=en_GB)
