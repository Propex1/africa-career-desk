# ACD 2.0 PostgreSQL proof of concept

This local implementation follows [draft PR #13](https://github.com/Propex1/africa-career-desk/pull/13) and implements the Jobs portion of `OpportunityReader` and `ClassificationProposalStore` from `acd-v2/1`. The importer reads the existing TypeScript projection and board exports from a checkout with committed `src` files. The current website and publishing code have no dependency on this tooling.

## Run against disposable PostgreSQL

Use Node.js 22 or newer. Start a fresh PostgreSQL cluster dedicated to this exercise. These migration roles are cluster-scoped and require a local schema operator with role-creation privileges.

```bash
npm ci
docker run --rm -d --name acd-phase1-pg \
  -e POSTGRES_PASSWORD=acd-local-test -e POSTGRES_DB=acd_phase1 \
  -p 127.0.0.1::5432 postgres:17
docker exec acd-phase1-pg pg_isready -h localhost -d acd_phase1
docker port acd-phase1-pg 5432
```

Once PostgreSQL accepts connections, substitute the reported host port. Start with a fresh database for each test run. The suite first exercises the Phase 1 schema, then upgrades that same database and tests Phase 2 with temporary restricted logins and synthetic snapshots.

```bash
ACD_PHASE1_PORT=32768 # Replace with the reported port.
export ACD_PHASE1_DATABASE_URL="postgresql://postgres:acd-local-test@127.0.0.1:${ACD_PHASE1_PORT}/acd_phase1"
npm run acd:backend:test
docker stop acd-phase1-pg
```

The import prints the snapshot ID, full-record snapshot version, Git commit, UTC projection date and record counts. Capture from the desired code checkout on the intended date. The existing projection reads the clock for lifecycle rules, so a capture on a different date can legitimately produce a different snapshot for the same commit. Identical captures converge on the same snapshot. PostgreSQL retains the JSON values, array order and optional-key presence. Git is the provenance reference for original source bytes.

## Verified baseline

For the source at `dc6e5f3a47ffcfe36a363924985046f87b4db17c`, captured on 2026-11-28, PostgreSQL matched 416 Opportunity payloads, ordered memberships for 114 Jobs, 7 Programmes and 19 Open Applications, and 36 slug redirects. The tests compare full JSON records in source order and cover failed import rollback, scoped source identities, concurrent proposal retries, changed evidence, cursor validation, and denied publication and raw-data access. No parity mismatches were observed in this capture.

## Activate a snapshot and assign local access

Stage a snapshot and reconcile it using the Phase 2 commands below. After reviewing its passing report, select that exact snapshot with the local operator connection.

```bash
npm run acd:backend:import -- --select-public-snapshot "$ACD_PHASE1_SNAPSHOT_ID"
```

Migration 005 clears any selection without a passing reconciliation. Imported rows and proposals are preserved. On an upgrade with a legacy selection, stage its exact original capture with predecessor `none` to retain the snapshot ID, reconcile it, then select it explicitly. A plain Phase 1 import remains available for history and cannot be selected without staging. Until there is a passing current selection, public reads and new proposal writes fail closed. An import retry never changes selection. Within a request, the Jobs reader gets the selected ID and rows in the same SQL statement. A cursor for a different selection fails. The public views require PostgreSQL's default `READ COMMITTED` isolation so public sessions cannot pin an older snapshot across statements. A read already in progress can finish under PostgreSQL's statement snapshot.

Grant `acd_phase1_reader` to a dedicated read login. Grant `acd_phase1_history_reader` separately to a login authorised to query preserved history. The history role can read source and catalogue history, while the public role can read the selected Jobs projection and taxonomy registry. Neither has table writes. The current backend exposes no editorial-history HTTP endpoint.

For a proposal login, grant `acd_phase1_proposer` and have the local operator bind the login to its ACD actor ID. For example, after creating a password-protected `acd_dev_classifier` login:

```sql
GRANT acd_phase1_proposer TO acd_dev_classifier;
INSERT INTO acd.proposal_principals (login_oid, actor_id)
SELECT oid, 'local-classifier' FROM pg_catalog.pg_roles WHERE rolname = 'acd_dev_classifier';
```

Use that login for `postgresProposalStore` and submit its bound actor ID in `producer.actorId`. Remove its binding when retiring the login. PostgreSQL derives the actor from the authenticated session and validates the proposal against the versioned taxonomy and exact current evidence. The proposal login can execute that function and has no direct proposal-table grants. Only the narrow, non-login function owner can perform the insert. Exact retries return the previously stored ID and differing payloads under the same actor/key conflict. Snapshot changes serialize with new proposal writes. Legacy proposals retain their original IDs and payloads. Their null `validated_login` records that the old write path did not verify a database principal, even if an exact replay returns the existing ID.

## Boundaries and follow-up

- Snapshot revisions preserve each full record separately from its classification-input hash. The public adapter uses the selected Jobs snapshot and existing JavaScript eligibility, filter and search rules. Detail lookup follows existing Jobs membership. Indexed query performance, authenticated preview, incremental record edits, and section/facet contracts remain later work.
- The PostgreSQL registry is seeded from the versioned ACD registry and tested for exact parity. A future version needs a reviewed migration and selection policy. Database validation establishes that evidence matches the stored input and IDs are valid; editorial review still decides whether the classification is substantively supported.
- This local proof has no review or publication write path. Historical SQLite recovery, provenance artifacts, a production credential and authentication design, backup/restore rehearsal, and shadow reconciliation remain later phases.

## Phase 2 shadow cycles

Start with a disposable database as above, using a container name like `acd-phase2-source` for the recovery commands. Use the schema operator connection for the following commands.

```bash
# Capture from a checkout with committed src files. Preserve this file to replay
# the same UTC projection date and publishing content later.
npm run --silent acd:backend:shadow -- capture > /tmp/acd-source-snapshot.json

# Use none for the first cycle, or the exact selected predecessor ID thereafter.
npm run --silent acd:backend:shadow -- stage none --snapshot /tmp/acd-source-snapshot.json
npm run --silent acd:backend:shadow -- reconcile "$ACD_PHASE1_SNAPSHOT_ID" \
  --snapshot /tmp/acd-source-snapshot.json > /tmp/acd-reconciliation.json

# After reviewing the passing report, select the staged ID on the local database.
npm run acd:backend:import -- --select-public-snapshot "$ACD_PHASE1_SNAPSHOT_ID"
```

Set `ACD_PHASE1_SNAPSHOT_ID` to the ID printed by staging. Omitting `--snapshot` captures the running checkout; a different UTC date can change its projection. Retain the trusted capture with its Git commit and source digest for reproducible comparisons. Staging a successor through the CLI requires its Git commit to descend from the predecessor's commit, and its projection date cannot predate the predecessor. Apply/source URL corrections follow the source and preserve the original values in history. Stable slugs and known original publication and first-seen dates cannot be changed by the incremental importer. A source-scoped vacancy key enforces discovery uniqueness; shared title or Apply URLs do not by themselves establish duplicates.

A source record absent from its predecessor requires a `withdrawMissing` decision if it was present in the predecessor. A record returning to public eligibility after withdrawal, or returning to a board after previous listing, requires a `reopen` decision. For explicitly reviewed cases pass `--decisions /path/to/decisions.json` when staging. Include both maps and use the exact opportunity IDs.

```json
{
  "withdrawMissing": {},
  "reopen": {
    "EXAMPLE-ID": "Employer reopened the listing and an editor approved its return."
  }
}
```

Imports are transactional and idempotent for the same capture, predecessor and decisions. Staged rows become immutable through normal SQL writes once the ledger entry is committed. The ledger retains the predecessor, operator, decisions, per-record change hashes, classification-input changes and board changes. Unchanged payloads are copied inside PostgreSQL; full snapshot rows are materialized to preserve Phase 1 readers and historical lookups. Reports contain machine-readable check counts, mismatched IDs or fields, and likely causes. Material discrepancies return a nonzero exit status. Database selection, including raw pointer writes, requires a matching passing report and the expected currently selected predecessor. The active pointer cannot be deleted or truncated to reset lineage. Reconciliation and import do not select a snapshot.

The reconciler checks exact projected records, presence and values of optional fields, classification input, ordinals for all three board exports, redirects, Jobs detail visibility and representative Jobs search, filter and sort probes. These use existing board semantics. An expired display date can hide a Jobs list item while the source still includes its detail page; a verified closure or withdrawal excludes it from both. Programmes and Open Applications have exact storage and ordering comparison; the Phase 1 Jobs reader has no separate public adapter for those boards.

## Restore rehearsal

Use two disposable PostgreSQL 17 instances with different container names starting with `acd-phase2-`, different loopback ports and databases named `acd_phase1`. Run from the repository root. Complete the integration suite against the source to populate several cycles, then pause writes while comparing source and destination.

```bash
tools/acd/backend/recovery.sh backup acd-phase2-source /tmp/acd-phase2.dump
tools/acd/backend/recovery.sh restore acd-phase2-restore /tmp/acd-phase2.dump
ACD_PHASE2_RESTORED_URL="$ACD_RESTORE_LOCAL_URL" npm run acd:backend:recovery-check
```

The restore target must be a fresh cluster with no ACD schema or ACD group roles. The script uses a custom-format `pg_dump` archive, bootstraps the four non-login roles, then restores the schema and data in a single transaction with owners and grants. Use only a trusted archive. Apply current migrations before provisioning logins when recovering an older archive. The check compares table digests, sequence state, historical revisions, proposals, publication states and selection/audit records. It also connects with distinct restricted logins to check effective grants and verify an authorised idempotent proposal retry after rebinding.

Login accounts and proposal-principal bindings are provisioned separately. Bindings are deliberately omitted because PostgreSQL role OIDs are cluster-local. Historical proposal attribution is preserved as stored. A restored proposer stays unbound until a local operator verifies its identity and registers a new binding. The rehearsal covers a logical restore on PostgreSQL 17. Point-in-time recovery, backup retention, production credentials, monitoring and measured recovery objectives require separate operational review.

## Phase 3 editorial workflow

See the [private editorial workflow guide](EDITORIAL.md) for editor and producer logins, CLI commands, the Agent A and frontend handoff, shadow-cycle monitoring and historical SQLite recovery. Phase 3 backup tests also verify that editor bindings stay out of the archive.

## Local candidate credential rehearsal

From a clean checkout with dependencies and the pinned PostgreSQL image already installed, start the disposable review in a private directory.

```bash
acd_review_dir=$(mktemp -d)
bash tools/acd/backend/local-release.sh serve "$acd_review_dir/session.json"
```

The launcher prints the loopback origin and writes the owner-only session file. Use synthetic `.invalid` email addresses. Verification, address-change and password-reset links are written to `session.json.outbox.jsonl` beside that file. Open them in the same browser profile as the account under test. The links carry account tokens, so keep both files private. No message leaves the machine. To exercise the credential and employer API flows from a second shell, run:

```bash
node tools/acd/backend/local-candidate-auth-check.mjs /absolute/private/session.json
```

Stopping the launcher removes the session, outbox and disposable database. The production build denies the local routes. The retained replay `check` command uses its original fixture identity contract.
