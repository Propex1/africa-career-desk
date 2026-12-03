# Bounded real discovery handoff for Agent B

This implements Agent D’s [coordinator handoff](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7293445881) and the requested [real-source input](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7292910239) for the isolated daily-shadow rehearsal. The stored detail checks pair five official vacancies with the 30 November retained monitoring report, matching duty evidence and explicit application-route status.

| Registered source ID | Handoff | Application and coverage notes |
|---|---:|---|
| `crossboundary-jazzhr` | 2 of 21 | The Senegal Analyst and The Gambia Associate pages displayed role-specific application forms. No deadline was independently corroborated. |
| `acumen-greenhouse-pilot` | 1 of 9 | The investment-readiness posting displayed its application form. Its official URL matches catalogue record `DRAFT-c425f1e0ee28`. The alias to the collector’s source ID keeps the same employer, exact feed URL and upstream vacancy key. |
| `ebrd-successfactors` | 2 of 45 | Official details supplied duties and closing dates of 7 and 11 December. Both Apply links redirected to the generic careers page in the public check. Their application status stays unknown. |
| `partech-workable` | 0 | The retained parser failure has no vacancy or withdrawal observations. |

Official forms were observed in the public page view. No forms were submitted. See the [dated detail checks](2026-11-30-detail-checks.json) for official links, exact duty citations and verification times. The three successful listing sources are marked partial because the export intentionally selects a subset. EBRD also retains the collector’s detail budget limitation. The 22 skipped sources stay outside this batch.

## Generate the private input

Use the pinned [private report](https://github.com/Propex1/acd-monitoring-private/blob/0ae9ac6c820d1b3c2bf10d781f41aaca28733d14/candidate-report.json) from the 30 November scan. It is accessible to authorised collaborators. The exporter validates the report digest and checks that the selector’s registered employer, exact board URL and vacancy key match the archived source. Use the current-main catalogue capture at `920650f` with 425 records for the same exact URL comparison.

```bash
umask 077
git -C "$ACD_PRIVATE_MONITOR_CHECKOUT" show \
  0ae9ac6c820d1b3c2bf10d781f41aaca28733d14:candidate-report.json \
  > "$ACD_SHADOW_DIR/private-report.json"

npm run --silent acd:discover:shadow-batch -- \
  "$ACD_SHADOW_DIR/private-report.json" "$ACD_CATALOGUE_CAPTURE" \
  docs/acd-v2/discovery/operating-milestone/2026-11-30-detail-checks.json \
  > "$ACD_SHADOW_DIR/discovery.json"
```

The export uses the `{day, checks}` input from [Agent B’s runbook at 72e7a4f](https://github.com/Propex1/africa-career-desk/blob/72e7a4f10caafbdeb9311813248ccbf2a015ce7c/tools/acd/backend/DAILY-SHADOW.md). Each check includes `sourceId`, the existing `MonitoringSourceResult`, and matching `CollectionHandoff` objects. The retained listing metadata preserves the upstream clock and uncorroborated raw dates. Backend-facing deadlines use independently checked detail evidence. Retain the generated file privately. Use it on a disposable ledger with offline inference and the observed date, with no publication action. Hooks, new schedules and source activation are outside this handoff.

Two exports from the pinned inputs produced identical files. All 197 ACD tests and TypeScript checks passed. Agent B’s runner at `72e7a4f` accepted the four source checks and five vacancy records at its input boundary and rejected a tampered evidence record before storage. The PostgreSQL rehearsal remains with Agent B.
