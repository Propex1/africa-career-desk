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
