# Retained private-new shadow intake

This handoff for [issue #25](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7332045995) reproduces 13 private-ledger discoveries from the same [authorised retained report](https://github.com/Propex1/acd-monitoring-private/blob/8362100be272108503dc02a829fde7dfe9b129ff/candidate-report.json) used for Workable. The original observation day is **2 December Europe/Zurich**. All 13 match the prior private-key manifest and the original observation hashes. The 425-record catalogue comparison found zero exact or cautious matches for this cohort. Catalogue novelty and editorial eligibility remain open.

| Upstream source | Source listing denominator | Selected | Intake outcome |
|---|---:|---:|---|
| `standard-bank-smartrecruiters` | 98 | 9 | Partial cohort. The original group-wide endpoint and employer are bound to an inactive intake source. |
| `ebrd-successfactors` | 33 | 2 | Partial cohort. Both selected records are title-only, with their exact URLs. |
| `acumen-greenhouse` | 10 | 1 | Partial cohort. The existing Acumen intake alias retains the same employer and endpoint. |
| `crossboundary-jazzhr` | 22 | 1 | Partial cohort. The retained current observation is included. |
| `partech-workable` | 0 | 0 | Existing parser failure. The empty table lacked an explicit zero-opening marker. |

The four cohort checks all retain the original upstream outcomes in the manifest. Skipped routes remain separate. Omitted rows are outside the intake and provide no closure evidence. Eleven selected records retain a source description, two retain neither a description nor an Apply URL, and no recorded application URL is treated as a verified form. Actual source timestamps, available deadlines and recorded URLs stay in source provenance. Exact duty citations and revision binding remain separate from the preserved source text.

## Reproduce for B and A

Use the authorised [read-only report](https://github.com/Propex1/acd-monitoring-private/blob/8362100be272108503dc02a829fde7dfe9b129ff/candidate-report.json) and the catalogue projection at `920650f25e2550747b547c74e5b066941f198af1` prepared as in the [Workable handoff](WORKABLE-SHADOW.md#reproduce-for-b-and-a). Use the existing retained exporter with the [pinned cohort selection](2026-12-02-private-new-selection.json).

```bash
umask 077
npm run --silent acd:discover:shadow-batch -- --retained \
  "$ACD_SHADOW_DIR/private-report.json" "$ACD_CATALOGUE_CAPTURE" \
  docs/acd-v2/discovery/operating-milestone/2026-12-02-private-new-selection.json \
  > "$ACD_SHADOW_DIR/private-new-discovery.json"
```

The private file uses the same `{day, checks}` shape as the Workable input. Its five checks include four partial source cohorts and one failure control. Use a disposable ledger or isolated copy through the existing intake and retain the existing sealed runs. `manifest.privateNewIdentities` contains the opaque keys locally, while [the public summary](2026-12-02-novelty-summary.csv) contains requisition IDs and source times.

## Official evidence and recall checks

Reader observation windows describe when the results were received on 2 December UTC. Crawl labels describe stored renders. The private reader capture has SHA-256 `a5890bcc3d565e2a287445bc2d8a5fde831b1fddba1407f1c4b672f6dd2b17e8`.

| Requisition | Dated finding | Handoff |
|---|---|---|
| Afreximbank treasury analyst `4F8E4C90B0` | The Workable provider index at 02:01:06–08 UTC carried a last-week crawl label and described liquidity, cash and foreign-exchange duties in the PAPSS settlement team. Opening the exact titled mirror at 02:05:38–40 hit a redirect loop. The earlier tenant detail and recorded Apply URL rendered no duty or form lines. | Retain A's recall concern. The indexed duties provide an additional reason to review the role, with the prior official requisition and content still preserved. Current duty and exact Apply verification remain open. [Indexed provider listing](https://jobs.workable.com/view/uV4MsSxLkyjYvRi5vR3YR9/senior-analyst%2C-treasury-%26-markets-%28operations-%26-back-office%29-in-cairo-at-afreximbank) · [Official detail](https://apply.workable.com/afreximbank/j/4F8E4C90B0) |
| Standard Bank private banker `744000164535506` | Exact detail was inaccessible at 02:03:48–50 and the recorded requisition Apply URL was inaccessible at 02:05:38–39. A today-labelled official result with the same title was visible, but carries requisition `744000164242239`. | The retained exact description supports private-banking lending and client finance work for review. Preserve the source hold and keep the separately numbered posting distinct. [Exact detail](https://jobs.smartrecruiters.com/StandardBankGroup/744000164535506-relationship-banker-private-banking) · [Same-title separate requisition](https://jobs.smartrecruiters.com/StandardBankGroup/744000164242239) |
| EBRD Donor Finance Analyst `1461961433` | A today-labelled exact detail inspected at 02:05:38–42 showed donor-fund accounting and controls. It had no matched Africa text. The earlier Apply action redirected to the generic jobs home. The retained cohort still contains the original title-only row. | The official detail is a separate duty observation. Country remit and role-specific Apply remain unresolved. [Official detail](https://jobs.ebrd.com/job/London-Analyst%2C-Donor-Finance-Management/1461961433) |
| Standard Bank Jersey `744000164528129` and FinDev mobilization | A first-party search at 02:05:38–42 found no new role-level Africa evidence. The Jersey role's retained text mentions group focus on Africa, and the FinDev role descriptions establish global mobilization from Montréal. | Keep both geographic holds until the role's client, programme or investment remit is substantiated. [Jersey detail](https://jobs.smartrecruiters.com/StandardBankGroup/744000164528129-relationship-manager-international-wealth-investment) · [FinDev French detail](https://apply.workable.com/findevcanada/j/7C6782BD1E) |

**Zero of two priority exact Apply forms verified.** Neither access result establishes closure. A owns eligibility and evidence-bound mappings. The 3 December morning window was still closed, so the four Fed55 and Scatec checks remain due only after 2 December 06:05 UTC.

## Campaign and language identity

| Possible grouping | Evidence | Disposition |
|---|---|---|
| FinDev `7C6782BD1E` and `F1FE1B371F` | Both retained cards were posted 25 November for Montréal hybrid with a text deadline of 18 December. The descriptions are in different languages and truncated. The French tenant returned title metadata without detail lines at 02:03:48–51, labelled today. The earlier English detail was inaccessible. [French detail](https://apply.workable.com/findevcanada/j/7C6782BD1E) · [English detail](https://apply.workable.com/findevcanada/j/F1FE1B371F) | Possible bilingual campaign. Require employer cross-link, shared campaign identity or auditable same-application confirmation. Keep distinct keys. |
| FinDev `4A9C910AA4` and `3F0380039D` | Both retained cards were posted 20 November for Montréal hybrid with a text deadline of 11 December. The French and English headings describe strategic communications. The title-only views at 02:03:48–51 were labelled three weeks and four days old. [French detail](https://apply.workable.com/findevcanada/j/4A9C910AA4) · [English detail](https://apply.workable.com/findevcanada/j/3F0380039D) | Possible bilingual campaign. Current official linkage is unconfirmed. Keep distinct keys. |
| Standard Bank `744000164540459` and `744000164535875` | The retained descriptions are byte-identical. Both posted on 1 December, with Aba overlap. One advert lists multiple Nigerian cities and the other lists Aba. Both exact official details were inaccessible at 02:03:48–50. [Nationwide detail](https://jobs.smartrecruiters.com/StandardBankGroup/744000164540459-business-banker-enterprise-banking-nationwide-) · [Aba detail](https://jobs.smartrecruiters.com/StandardBankGroup/744000164535875-banker-business) | Possible shared hiring campaign. Different requisitions and scope remain meaningful. Keep both rows in the 13 until affirmative employer or ATS evidence resolves identity. |

The [BambooHR approval packet](BAMBOOHR-APPROVAL.md) covers two separately proposed sources. The 30 existing prospect holds had no new attributable employer evidence in this bounded task.
