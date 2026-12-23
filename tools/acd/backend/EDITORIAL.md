# ACD 2.0 private editorial workflow

Phase 3 runs on a disposable PostgreSQL 17 database. The live publisher continues to read the TypeScript catalogue. Editorial submissions and decisions are private, append-only records under their own tables and database roles. Publication readiness is an advisory status. There is no publication write command.

## Run locally

Follow the [backend launch and recovery instructions](README.md). As the local database operator, run a shadow cycle to initialize the schema, stage the current catalogue and reconcile it. Review the report before choosing the snapshot.

```bash
npm run --silent acd:backend:shadow -- cycle
npm run --silent acd:backend:shadow -- status
npm run acd:backend:import -- --select-public-snapshot "$ACD_PHASE1_SNAPSHOT_ID"
```

Set the snapshot ID to the staged ID printed by `cycle`. Repeat `cycle` for subsequent source captures or retain the exact capture with `--snapshot FILE`. The Git-backed CLI checks ancestry. Failed or mismatched runs return nonzero and expose an attempt ID when the database connection is available. The ledger records the parent and candidate IDs, result, SQLSTATE where present, discrepancy count and timing. A killed process may leave a `running` attempt without a finish timestamp. Inspect the timestamp and rerun the same capture. Staging and reconciliation are safe to retry and selection remains explicit. The last approved selection stays in place on staging failure; a failed reconciliation of that exact selected capture closes its public read and proposal write paths.

An operator can record a never-published discovery using `npm run --silent acd:backend:editorial -- discover FILE`. Pass a JSON file with this shape.

```json
{
  "sourceId": "official-ats",
  "sourceKey": "ATS-requisition-001",
  "captureKey": "observation-001",
  "previousRevisionId": null,
  "title": "Credit Analyst",
  "company": "Example employer",
  "sourceUrl": "https://example.invalid/careers/001",
  "applyUrl": "https://example.invalid/careers/001/apply",
  "country": "Kenya",
  "locationDisplay": "Nairobi",
  "availability": "unverified",
  "investmentLegalReview": false,
  "evidence": {
    "summary": "Private credit underwriting",
    "aboutRole": "",
    "responsibilities": ["Underwrite private credit for East African borrowers."],
    "requirements": []
  }
}
```

Use the exact source identity and a stable key for each capture. Submit a new capture with the last returned revision ID as `previousRevisionId`. An old key with matching data returns its original revision without changing the current one. Stale predecessors and reused keys with different data fail. A collector may mark a known duplicate or withdrawn vacancy in `availability`. A discovery never creates a published Opportunity or changes the serving catalogue. Source-key-to-catalogue linking still requires an explicitly reviewed identity match.

## Authentication

Use a different password-protected PostgreSQL login for each operator, producer and editor. Use the local operator only for migrations, shadow commands, discovery capture and archival recovery. Reuse the Phase 1 producer role and its `acd.proposal_principals` binding. An editor login must be granted `acd_phase3_editor` and explicitly bound by the operator.

```sql
GRANT acd_phase3_editor TO local_editor;
INSERT INTO acd.editor_principals (login_oid, actor_id)
SELECT oid, 'named-editor' FROM pg_catalog.pg_roles WHERE rolname = 'local_editor';
```

Use each login's own server-side `ACD_PHASE1_DATABASE_URL` with the local CLI. PostgreSQL checks the authenticated session, role and binding. A caller cannot set editor attribution through JSON. Unbound, producer and public logins cannot read or modify reviews. Remove actor bindings when retiring logins. There is no app sign-in integration in this branch.

## Producer handoff for Agent A

[Draft PR #20](https://github.com/Propex1/africa-career-desk/pull/20) uses the shared `ClassificationProposal`, returns grouped `{ref, quote}` citations, and separates eligibility from the proposed mapping and publication readiness. The Phase 3 adapter uses the existing shared type unchanged. Its additive private envelope accepts `proposal`, `evidenceRevision`, grouped `citations` and `investmentLegalReview`. It does not require any model provider.

1. Authenticate as the bound producer. Call `editorialIntake(pool).input(caseId)` or `editorial input CASE` to obtain the subject, exact evidence and excerpt references, source and excerpt revision tokens, and bound producer ID.
2. Use this exact packet for the evaluation and preserve it when assembling the nested proposal. The model can work from a subset while the transport assembles the full, unchanged evidence object for the same packet. Echo the current tokens, use its producer ID and submit exact retained quotes. The database validates source linkage, quote fragments, registry pairs and scope structure. Editorial review evaluates what those citations actually support.
3. Send the envelope with an immutable per-submission idempotency key using `editorialIntake(pool).submit(envelope, key)` or `editorial submit FILE KEY`. A new key can attach a conflicting proposal to the same current revision. Exact retries return the original proposal. Existing Phase 1 catalogue proposal storage is reused transactionally for catalogue cases.
4. Offline PR #20 artifacts can contain a pilot-specific evidence revision, a derived or trimmed duty view and empty requirements. Re-run a proposal against the current packet when these do not match. Preserve offline outputs as evaluation evidence. Do not rewrite tokens or copy citations between revisions to make an old result fit. The shared contract, taxonomy and Agent A's implementation require no edits for this branch. Review the adapter wiring on GitHub before connecting a live producer.

## Editor and frontend handoff

Use `editorialWorkflow(pool)` from a private server adapter with the authenticated editor's database login. For local operation use `editorial queue [after] [limit]`, `editorial inspect CASE`, and `editorial review FILE KEY`. Keep connections and passwords server-side. Do not add these operations to public clients or accept a browser-selected principal. A future web sign-in integration needs a reviewed principal-to-database identity bridge.

Inspect exposes the current evidence and revisions, all submitted and conflicting proposals and the decision chain, even for a previous catalogue case whose current row has disappeared. Phase 1 proposals lacking Phase 3 evidence references are shown as prior proposals. Resubmit them against a current packet for operational review. In the review form separately capture the editor's eligibility decision and action to accept, reject, correct or request evidence for a specific proposal. Include the source, evidence, record and proposal-set revisions and the last decision ID from inspect. Send a reason for every decision. SQLSTATE `40001` means reload before submitting again. An idempotency conflict has SQLSTATE `23505`.

All conclusions about Investment Legal require explicit acknowledgement when the source or any current proposal flags review or the chosen outcome includes that function. Unresolved and rejected mappings can remain on hold. Changed evidence or a new proposal reopens review without removing earlier decisions. Lifecycle-only changes retain the classification evidence revision. Availability and Apply URL verification are assessed independently. An editor can optionally attest the current Apply URL after checking the source, with a local 24-hour verification window. Even the strongest readiness result is `requires-separate-publication-approval`.

## Recovery and rehearsal

Run `npm run acd:backend:test` on a fresh database. The Phase 3 integration test covers discovery through decision and readiness with mocked proposals, conflicting edits, stale evidence, withdrawal/expiry, Investment Legal, and role-level denials. It also advances the shadow catalogue and verifies the previous decision remains inspectable. No network or AI inference is involved.

A local SQLite check on 29 November 2026 found 201 configured sources and no vacancy, decision or expiration records in `data/acd-runtime/acd.sqlite`. SQLite recovery can archive the original keys and raw rows from an explicitly supplied closed, checkpointed backup. Run `editorial recover-sqlite FILE ORIGIN` as the operator. The importer works on a private read-only copy, verifies SQLite integrity, preserves original values and records file digest, table counts and missing tables. It preserves decisions as archival evidence and does not interpret them as current editorial approval. Recovering actual vacancy or decision rows requires an original populated export.

Run the [logical backup/restore check](README.md#restore-rehearsal) with a fresh target. The Phase 3 backup excludes both producer and editor login bindings and preserves discoveries, revisions, decisions, archive data and the shadow ledger. Recreate only reviewed logins, then rebind them to the restored cluster. The active pointer remains lineage-gated; rollback is a verified restore to a separate disposable database. Live cutover, ongoing monitored shadow operation and any production recovery or rollback procedure require separate review.
