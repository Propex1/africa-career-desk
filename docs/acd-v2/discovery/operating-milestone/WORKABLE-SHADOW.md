# Retained Workable shadow intake

This handoff for [issue #25](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7330894140) uses a read-only snapshot of [private run 46773264759](https://github.com/Propex1/acd-monitoring-private/actions/runs/46773264759), state `8362100be272108503dc02a829fde7dfe9b129ff`, observed on **2 December Europe/Zurich**. Afreximbank yielded 13 rows at `2026-12-01T23:49:12.807Z` and FinDev Canada yielded ten at `2026-12-01T23:49:14.572Z`. The original descriptions, titles, source keys, requisitions, publication dates and recorded Apply URLs are preserved. The intake carries 23 unverified application routes, no fresh source reviews and seven Investment Legal review flags. The recorded deadline remains in retained provenance for independent checking.

The Workable rows are all previously seen by the private ledger. Exact matching against all 425 catalogue records at [main 920650f](https://github.com/Propex1/africa-career-desk/commit/920650f25e2550747b547c74e5b066941f198af1) matched the Afreximbank relationship-manager posting to `ACD-0004`. The other 22 rows lack an exact URL match in that snapshot. That means the identities still require duplicate and scope review.

The [novelty summary](2026-12-02-novelty-summary.csv) is a distinct 13-row view of the same run. It records source and employer IDs, public requisitions, actual first sightings and catalogue comparison results. The 13 opaque vacancy keys are reproduced privately in `manifest.privateNewIdentities`. They match 13 persisted `discovered` events. Nine came from Standard Bank Group, two from EBRD, one from Acumen and one from CrossBoundary. The replay found zero exact or cautious catalogue matches for those 13 under its automated comparators. Catalogue novelty and editorial eligibility remain unconfirmed. The private replay also preserves all ten attempted source results, including Partech's failure and EBRD's partial result, and 22 separately skipped records.

## Reproduce for B and A

Use the existing authorised [read-only report](https://github.com/Propex1/acd-monitoring-private/blob/8362100be272108503dc02a829fde7dfe9b129ff/candidate-report.json) and a local catalogue projection from the pinned main commit. The projection should retain ID, employer ID, title, location display, source and application URLs and source description. The generated input records both SHA-256 digests and does not require cross-workspace transfer.

```bash
umask 077
git -C "$ACD_PRIVATE_MONITOR_CHECKOUT" show \
  8362100be272108503dc02a829fde7dfe9b129ff:candidate-report.json \
  > "$ACD_SHADOW_DIR/private-report.json"
npm run --silent acd:discover:shadow-batch -- --retained \
  "$ACD_SHADOW_DIR/private-report.json" "$ACD_CATALOGUE_CAPTURE" \
  docs/acd-v2/discovery/operating-milestone/2026-12-02-retained-selection.json \
  > "$ACD_SHADOW_DIR/workable-discovery.json"
```

The retained exporter uses the existing `{day, checks}` shape. Afreximbank's inactive intake alias pairs the private source with canonical employer `employer-061-afreximbank`. The original private source ID and the legacy live registry binding remain in their respective namespaces. FinDev has the same source ID in both. Use a disposable ledger with the existing daily-shadow interface, preserving the original observation day and any pre-existing sealed batch. No private monitor changes or external transfer are required.
