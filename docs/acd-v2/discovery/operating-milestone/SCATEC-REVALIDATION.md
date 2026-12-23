# Revalidate Scatec listings and Apply routes

The [1 December coordinator assignment](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7297512598) called for repeatable public-source verification and a recent source and Apply check for Agent B. The development CLI is an offline parser for official public-page captures. An operator captures the employer index, numbered ATS pages and selected detail/Apply actions in the public reader. Keep raw captures private. The [acquisition follow-up](SOURCE-ACQUISITION.md) records current network access and the stricter duty-evidence comparison.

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

1. Save the public reader text for the Scatec index and the exact ATS numbered pages as `index` and `listingPages`. Each object has the observed `url`, `text` and actual `checkedAt`. Preserve the reader's crawl label, original line breaks, numbered headings, link labels and job IDs. Include `index.visiblePostingUrls` only when every visible vacancy link destination was observed. The parser can then compare IDs as well as counts.
2. For each sampled role in `postings`, keep its numeric `sourceKey` and `detail: {url, text, checkedAt}`. A followed public Apply uses `apply: {requestedUrl, url, text, checkedAt}`, where `requestedUrl` is the observed Apply link and `url` is the final observed destination. Use actual offset timestamps. When a link is unchecked, omit `apply`. No forms need to be submitted or accounts opened.
3. Supply the retained JSON from the [second shadow handoff](SECOND-SHADOW-HANDOFF.md#reproduce-the-private-batch) and an earlier public capture when available. The parser reports whether the prior excerpt is present and whether the entire named visible duty section matches the earlier capture. An exact binding requires equality with the complete retained duty section and its content hash, as well as the exact title, location, requisition, source and Apply URLs. The parser holds new, changed, incomplete and conflicting evidence for review. This verifier supports cases with no captured or displayed deadline.

```bash
umask 077
npm run --silent acd:discover:shadow-batch -- --scatec-icims \
  "$ACD_SHADOW_DIR/public-page-capture.json" "$ACD_SHADOW_DIR/day-two.json" \
  "$ACD_SHADOW_DIR/earlier-public-page-capture.json" \
  > "$ACD_SHADOW_DIR/scatec-verification.json"
```

The original capture SHA-256 was `f85089665c75032d3a679ecf6f9dcbdb94b5b70053fa8a564b418ede07db2a6a`. Its historical output at `c8ffc8f` had SHA-256 `ff8a7a3de3ff97acf725af6320d1a1191c84275f903ba073f480adf9b01b4b01`. That output verified the previously retained excerpt and application route. The current parser emits a verification object only for evidence that meets the stricter binding requirement. Agent B uses the original observation day, actual verification timestamps and existing morning age gate. [Agent B morning check runbook](https://github.com/Propex1/africa-career-desk/blob/9942715db072c98b3955051c9675eec76f59b329/tools/acd/backend/DAILY-SHADOW.md#refresh-a-sealed-run)

The 1 December sample exporter still regenerates the original bytes. Future official discovery manifests require an explicit boolean `investmentLegalReview` for every posting. Resolve an unknown value with editorial review before exporting a vacancy.

## Employer verification

Group disclosures corroborated Attijari Capital Management as a separate Moroccan private-market fund manager. It joins Batch 21 for manual announcement watch. A dedicated hiring route remains unverified. The Sanlam group careers portal is accessible, and hiring attribution to the exact South African fund-management entity remains open. The registry now contains 376 employers and the verification queue contains 74. [Attijari fund announcement](https://www.attijariwafabank.com/en/media-space/news/attijariwafa-bank-launches-moroccos-first-investment-fund-dedicated-energy) · [Sanlam careers](https://careers.sanlamcloud.co.za/?locale=en_GB)
