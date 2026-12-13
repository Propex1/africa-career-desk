# ACD 2.0 operational integration

13 December 2026, Zurich. The integration starts from protected preview revision `e231237c0fb6764986b6405434af47d1c03398a6`, which already descends from `acd2/integration`. The hosted preview kept its selected 101-job catalogue. Its schema includes the shadow and recovery tables, with zero operational runs, discovery cases or SQLite archives at inspection. The integrated run below uses a separate loopback PostgreSQL 17 database. [Operating specification](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7292686758) · [Editorial autonomy](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7500996098) · [Candidate-facing classification invariant](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7500946324)

## Reused components and operating status

| Component | What is available on the integration base | Operating status |
| --- | --- | --- |
| ACD 1.0 discovery and review | Registered sources, collectors, research import and lineage, SQLite dedupe and freshness, batch/review dashboard and approved publication manifests. `main` includes the latest owner-approved publication at `e011b319`. | RESEARCH continues to operate it. The dashboard's counts require the actual database and its queries. |
| Agent D discovery | Collector adapters, replay/export, monitored source outcomes, employer identity crosswalk and bounded official checks. The preview revision's repository registry has 421 employers, 537 source entries and 12 flagged active. | Registry entries and active flags measure configuration. The archived replay verifies selected observations; it does not establish live coverage for the full registry. [PR #22](https://github.com/Propex1/africa-career-desk/pull/22) |
| Agent A editorial | Evidence-bound proposals, published taxonomy, routing rules, independent evaluation and feedback hooks. Routine evidence-backed cases can route automatically. Investment Legal requires specialist review. | Rules executed on archived observations using offline evidence review. Previous model pilot results remain historical. No inference provider ran in this milestone. [PR #14](https://github.com/Propex1/africa-career-desk/pull/14) · [PR #24](https://github.com/Propex1/africa-career-desk/pull/24) · [PR #26](https://github.com/Propex1/africa-career-desk/pull/26) |
| Agent B backend | Postgres discovery revisions, duplicate checks, authenticated proposals and decisions, inference claim/pause safeguards, morning receipts, classified catalogue and reconciliation-gated selection. | Integrated and running on the local persistent rehearsal ledger. Morning output is advisory. Hosted operator identity and unattended scheduling remain separate from candidate accounts. [PR #21](https://github.com/Propex1/africa-career-desk/pull/21) |
| Agent C and current preview UX | Candidate board and account work are integrated. The private editorial page can show evidence, proposals and revision-bound reviewer actions through the existing authenticated local service. | The local dashboard rendered a real archived case and denied anonymous access. The hosted `/editorial` operator bridge for discovery cases still requires a reviewed identity mapping. The hosted employer enquiry inbox is a separate, pre-existing route. [PR #15](https://github.com/Propex1/africa-career-desk/pull/15) · [PR #27](https://github.com/Propex1/africa-career-desk/pull/27) · [PR #28](https://github.com/Propex1/africa-career-desk/pull/28) |
| Lifecycle and publication | The existing ACD 1.0 workflow runs behind its `main` guard. It has separate scheduled deadline and availability checks, bounded plans and a guarded publisher. The ACD 2.0 daily ledger retains failures and requires exact official checks and a current classification for readiness. | The public workflow was left entirely to RESEARCH. No ACD 2.0 publisher or recurring job was enabled. [Lifecycle code](../../../tools/acd/lifecycle/README.md) |

The historical heads and PR stack were inspected as references. No older branch was merged. B owns integration, archive verification and the operator workflow. No work needs to be reassigned to A, C or D for this milestone. Targeted help is relevant only if a consequential taxonomy exception needs A, a specific official source lacks an approved usable route and needs D, or an approved hosted operator identity needs work on the editorial UI with C.

## Persistent isolated rehearsal

| Zurich observation day | Observations | Included | Excluded | Editorial review | Blocked | Historical morning proposal |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 30 Nov | 5 | 2 | 0 | 0 | 3 | 1, CrossBoundary Analyst with exact form and current mapping |
| 1 Dec | 12 | 1 | 0 | 2 | 9 | 0 with the original checks. 1 after the exact retained Scatec recheck |
| 2 Dec | 13 | 0 | 1 | 0 | 12 | 0 |

The ledger held 30 revisions for 28 discovery identities and three completed runs. Exact reruns reused records. Five offline evidence proposals produced the routed outcomes above, and a restricted rehearsal editor stored one request for more evidence via the existing authenticated interface. The editor was a test principal. CrossBoundary Plant Operator was excluded based on retained on-site electrical maintenance duties and the archived corroborating public posting check. The other twelve observations in that batch stayed blocked. The duplicate and Apply blockers remained private. Both projected morning entries required separate publication approval. A current-time report gives zero entries from those historical runs. The Scatec recheck established the exact role, retained forecasting excerpt and a public sign-in entry. The full application journey remains unverified. [30 Nov archived sources](../discovery/operating-milestone/SHADOW-HANDOFF.md) · [1 Dec official batch](../discovery/operating-milestone/SECOND-SHADOW-HANDOFF.md) · [2 Dec retained batch](../discovery/operating-milestone/PRIVATE-NEW-SHADOW.md) · [Timed Scatec recheck](https://github.com/Propex1/africa-career-desk/pull/22#issuecomment-7324662898)

The source observations and dated source checks were real retained records. The run made zero live model calls. Its proposals were hand-prepared from the retained duties and recorded as an offline evidence review. The regression suite uses separately labelled simulated replies for inference claims, failures, retries and scope cases.

The private evening report separates source verification, Investment Legal and routine editorial review. Those queues are for operations. Escalate consequential unresolved policy, legal or reputational decisions to the owner with one recommendation and the evidence. A missing Apply route or routine classification choice can remain with operations. The authenticated workspace records decisions against the exact evidence and proposal revisions.

The new `link-enquiry` operation attaches a vacancy receipt to an existing official discovery only after the registered source has independently supplied the exact posting URL. The rehearsed enquiry was synthetic. The official observation it linked to was retained real evidence. Concurrent retries reused the link, a different posting was refused, and promotion enquiries stayed in employer services. Contact details stay in the enquiry table. The link carries only the receipt and discovery revision, and follows enquiry retention. The canonical discovery survives retention of the enquiry. No website, publication pointer or email workflow is changed by a link.

```bash
npm run --silent acd:backend:editorial -- link-enquiry RECEIPT DISCOVERY_CASE
./node_modules/.bin/tsx tools/acd/backend/daily-shadow-cli.ts report YYYY-MM-DD
./node_modules/.bin/tsx tools/acd/backend/daily-shadow-cli.ts replay-report YYYY-MM-DD ISO_TIMESTAMP_WITH_OFFSET
```

The historical `replay` and `replay-report` commands run through the loopback guard. They keep historical times explicit in the output and use the existing policy, claim and publication boundaries. [Daily shadow runbook](../../../tools/acd/backend/DAILY-SHADOW.md)

The isolated changes are in the [SQLite importer](../../../tools/acd/backend/history.ts), [editorial operator CLI](../../../tools/acd/backend/editorial-cli.ts), [employer link service](../../../tools/acd/backend/employer-editorial.ts), [migration 016](../../../tools/acd/backend/migrations/016_employer_editorial_links.sql), [daily engine](../../../tools/acd/backend/daily-shadow.ts), [daily CLI](../../../tools/acd/backend/daily-shadow-cli.ts) and [editorial dashboard](../../../src/app/editorial/page.tsx). Coverage is in the [archive regression](../../../tools/acd/backend/phase3.test.ts), [employer workflow regression](../../../tools/acd/backend/phase7-operational.test.ts) and [restore comparison](../../../tools/acd/backend/recovery-check.ts). The rehearsal passed a logical backup and fresh PostgreSQL restore, including restricted-role checks and equality of the selection pointer. The work is in the local owner-review checkout with migration 016 applied only to the isolated rehearsal and test databases.

Validation passed for 210 application regressions, 68 PostgreSQL and backend tests, 15 editorial integration tests with simulated provider responses, 47 lifecycle tests, and 21 candidate and employer preview tests. The authenticated dashboard, restore, TypeScript, scoped lint and production build checks also passed.

## Handoff for RESEARCH

RESEARCH subsequently identified the authoritative live source as a versioned JSON owner store and immutable research packet. The SQLite instructions below describe the older workspace checkpoint only. Use the [recovered JSON migration handoff](hosted-operational-shadow.md#historical-data-in-parallel) for the live history.

The 13 December workspace contains a checkpoint with 209 employers, 201 sources, 10 batches, 206 batch memberships and 206 employer research records. It has zero vacancies, decisions, discovery runs and publication manifests. It cannot reconcile the dashboard's reported 8,854 vacancies, 390 saved decisions, 7,731 retained/excluded records, 902 investigation records and 273 coverage entries. The public repository, workbooks and private monitoring archive provide other provenance. They cannot substitute for unpublished decisions and notes in RESEARCH.

1. Identify the database actually opened by the running ACD 1.0 dashboard. Use SQLite's backup API to create a consistent, new private copy and record its source path privately, capture time, size and SHA-256. Keep the source open read-only for the copy and let the dashboard continue normally. The backup API can read committed WAL content. The handoff is the new standalone SQLite file.
2. Include a redacted reconciliation sheet with exact table and dashboard query counts for the five numbers above. Include the dashboard revision, batch and run scope, status filters, and how overlap between buckets is handled. If investigation or coverage uses separate SQLite tables, run manifests or research files, include their inventory and approved private copies. Keep original stable IDs, source timestamps, and relative references. Include any evidence that distinguishes an owner action from automated exclusion, inferred duplicate, or Codex-entered decision. SQLite's current decisions table contains an action, timestamp, edits and note, with no actor field. Cases lacking independent actor evidence remain unattributed.
3. Transfer the backup and any necessary evidence through an existing approved private channel. Keep raw vacancy evidence and editorial comments outside Git, issue comments and public artifact links. Reply in Issue #25 with the capture time, SHA-256, reconciled counts and the private handoff location for B. Omit credentials, applicant records and unrelated account data.

```bash
umask 077
export ACD1_SQLITE=/absolute/path/to/database-opened-by-the-research-dashboard
export ACD_HANDOFF_DIR=$(mktemp -d)
python3 - <<'PY'
import hashlib
import os
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

source = Path(os.environ["ACD1_SQLITE"]).resolve(strict=True)
copy = Path(os.environ["ACD_HANDOFF_DIR"]) / "acd-research-backup.sqlite"
with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True, timeout=5)) as reader:
    reader.execute("PRAGMA query_only=ON")
    with closing(sqlite3.connect(copy)) as target:
        reader.backup(target, pages=256, sleep=0.05)
        target.execute("PRAGMA journal_mode=DELETE")
        assert target.execute("PRAGMA integrity_check").fetchone() == ("ok",)
with copy.open("rb") as handle:
    sha = hashlib.file_digest(handle, "sha256").hexdigest()
print(datetime.now(timezone.utc).isoformat(), copy.stat().st_size, sha, copy.name)
PY
```

B runs `inspect-sqlite FILE` offline against the received copy and checks the counts, original action distributions, duplicate evidence and report overlaps before any data is written. The importer refuses unmapped tables until their keys can be reconciled. It archives raw rows by origin, digest, table and original key, including batch membership, research notes, source evidence, freshness and decisions. Repeating the same digest reuses the archive. Replaying an older import can add previously omitted tables without rewriting existing rows. Use `recover-sqlite FILE acd1-research` against the isolated rehearsal first and compare table digests, sample record lineage and active catalogue before and after. After verification, use the same archive importer through the authorised central ACD 2.0 preview migrator against `acd_preview` only. Existing archived decisions are evidence; editorial or publication authority requires the separate current workflow. [Recovery guide](../../../tools/acd/backend/EDITORIAL.md#recovery-and-rehearsal)
