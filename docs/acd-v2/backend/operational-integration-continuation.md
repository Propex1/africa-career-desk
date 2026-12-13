# Protected operations follow-up, 13 December 2026

## Editorial workspace

Vercel marked `46c4ae37df9cea5d25459a7d9cc7ba9713d1c3ad` READY as `dpl_Bj9oKQpfkV28ydZ3ht6dfTLTs3UJ` on the protected `acd2/owner-review` alias. Signed-out visitors now get a login entry. After successful login, the account menu and the editorial login return path use the server-verified reviewer capability. The route and the Neon function both check the reviewer subject. The binding stays with that subject through verified email changes. A signed-in candidate without that binding still receives a 404. [Editorial workspace](https://africa-career-desk-git-acd2-owner-review-propex.vercel.app/editorial/)

The owner designated a dedicated, email-verified account after the automatic legacy binding cutoff. A one-time, guarded update on isolated Neon assigned its permanent identity to the empty reviewer binding. The existing automatic cutoff remains in place. The live application database role returned six operational cases and two pending employer vacancy submissions for the assigned subject. It denied an unbound subject, and the candidate database role has no dashboard grant. The owner can test the signed-in page on the existing deployment. The protected catalogue snapshot `544381ac-8760-49a6-89cc-f15679fee9ec` retains its 101 Jobs.

## Monitoring and verification

Keep the existing private monitoring repository as the source of raw collection and source-run evidence. Neon holds the ACD 2.0 workflow state, editorial decisions and publication gates. The hosted shadow import now recognises all ten approved pilot routes using exact registered URLs and employer IDs. The three newly registered routes are disabled for separate collection. Partech's parser failure remains a failed source check with no inferred closure. Existing schedules are active. The 12 December scan persisted its transaction and marked the overall run failed after reporting the Partech problem. The watchdog also marked that day unhealthy. [Monitoring run](https://github.com/Propex1/acd-monitoring-private/actions/runs/49023765506) · [Watchdog run](https://github.com/Propex1/acd-monitoring-private/actions/runs/49036142681)

| Result | Persisted in preview Neon | Expanded replay in disposable PostgreSQL |
| --- | ---: | ---: |
| Source checks | 3 | 10 |
| Real observations retrieved by the existing monitor | 6 | 27 |
| Exact or canonical catalogue duplicates | 0 | 2 |
| Passed deadline | 1 | 1 |
| Insufficient source evidence, primary hold | 0 | 3 |
| Unverified official application, primary hold | 5 | 21 |
| Live inference requests | 0 | 0 |
| Publication-ready vacancies | 0 | 0 |

The expanded replay completed and returned the same ledger results on retry. Its 27 observations came from nine sources in the 12 December report. A listing success or observed Apply URL alone still requires a role-matched application form. For Workable, a canonical title-matched page proves posting identity but does not establish form availability. For Greenhouse, the existing bounded verifier checks the exact requisition and public form schema. The archived monitor normalises vacancy text and often omits an Apply URL, so the archive cannot supply the same proof. Existing adapter tests use controlled fixtures. Live verification of those routes remains pending in an approved execution environment.

The read-only probe checks up to three Acumen records from a fresh monitor export against the registered Greenhouse job-detail API. It can check the canonical job when the archived Apply link is absent. It requires the same requisition, title, location, complete source description and required form fields. It reports only grouped outcomes and leaves the export and database untouched.

```sh
node --import tsx tools/acd/backend/hosted-shadow-cli.ts verify-monitor MONITOR_EXPORT.json
```

Keep the registered existing monitor schedule and its watchdog. The first hosted workflow remains manual-only. Registration and the least-privilege `acd_preview_shadow_login` credential depend on a runner that can read the private transaction and reach the preview Neon database. Keep its direct TLS connection in the existing protected secret store when that route is authorised. The workflow on the review branch cannot register itself from the protected default branch. The next expanded hosted cycle needs a fresh monitor report for a new Zurich day. The completed 12 December preview run remains intact. [Manual workflow](../../../.github/workflows/acd-preview-operations.yml)

Website vacancy submissions already enter the same durable queue. The worker links an exact registered official posting once independently verified. The two pending submissions remain in that queue. Commercial promotion and email delivery keep their existing paths. A later inbound email adapter should preserve message provenance and skip notifications that already reference a website receipt.

## Catalogue rehearsal

Export the exact current production repository checkout and the selected preview snapshot using the existing `SourceSnapshot` shape. Run the comparison before staging any change. The utility performs no database writes and reports stable IDs, shared ordering, changed metadata fields and redirects.

```sh
node --import tsx tools/acd/backend/catalogue-review.ts LIVE_EXPORT.json PREVIEW_EXPORT.json
```

Production `e011b319b0e329ba07a4d026721b545d13ac5612` has 118 Jobs. The selected preview snapshot has 101 Jobs. Shared order matches for 83 shared IDs. Of the 35 live-only Jobs, 21 were first published after the selected snapshot date. All 18 preview-only Jobs are retained production records with removal status. Sixteen passed their deadlines and two are manually removed pending verification. Two shared Jobs have a later deadline on production. There are 25 redirect differences to reconcile. The selected Neon Jobs snapshot excludes Programmes and Open Applications. The separate application routes and their exports must be checked during catalogue acceptance.

Use the live publication lifecycle and current source evidence to reconcile the differences before staging. Preserve stable IDs and candidate saved-job relationships. Use the existing snapshot importer, reconciliation and separate selection actions after the candidate-facing classification checks. A historical approval has no current publication authority.

## Private historical handoff

Start with RESEARCH's `DATA-INVENTORY.md` and the migration-authority manifest from the `ACD1-PRESERVATION-2026-12-13` package on the owner's Windows computer. Use a private attachment for a path-redacted inventory or do the full recovery and export locally through RESEARCH. Keep raw pages, descriptions, notes, database files and credentials out of GitHub. Verify the archive manifest against SHA-256 `6c2c94c2e187f731fa000b7b0889a5cff6ca3c4492ae1508a1b3f3340879a85e`. The authoritative files are the versioned owner store selected by `CURRENT` and the selected immutable research packet. [Preserved source contract](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7664036724) · [Windows handoff](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7664128469)

Use RESEARCH's portable recovery utility against the verified copy, then supply the private inventory and a schema sample with fabricated values. Include JSON root and field names, primary and revision keys, file and row counts, the mapping of owner overlays to the selected packet, and estimated export sizes. The isolated import must reconcile 8,854 vacancy IDs, 273 employers, 390 current decisions, 392 decision versions, 54 notes and 13,692 assessment versions. It must retain the incomplete evidence flags for 37 truncated descriptions and 147 older decision fingerprints. Treat the archive's source captures and raw material as separately retrievable private evidence. Store only necessary indexed records and evidence references in the operational database after a dry run reconciles the exact projected size. The hosted preview database reports 12.2 MB and the project reports a 1 GiB branch logical size limit. These figures do not establish the allowance for a complete historical import. No historical data has been imported.

The prior inference estimate remains USD 0.0612 for six bounded GPT‑5.4 mini proposals and USD 0.1224 with one retry per case. Provider credits and an effective spending cap have not been verified. Separate historical calibration and evaluation by vacancy or employer groups before estimating quality, and keep autonomous decisions and research assessments out of the owner-labelled set. [Inference requirements](hosted-operational-shadow.md#live-inference-requirements-and-budget)
