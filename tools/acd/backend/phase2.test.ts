import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  ACD_V2_CONTRACT_VERSION, ACD_V2_TAXONOMY_VERSION, type ClassificationProposal,
} from "../../../src/contracts/acd-v2.ts";
import { JOB_FUNCTIONS } from "../../../src/data/job-functions.ts";
import { EMPTY_JOB_BOARD_FILTERS } from "../../../src/lib/job-board-state.ts";
import type { Opportunity } from "../../../src/types/index.ts";
import { migrate } from "./database.ts";
import { captureRepositorySnapshot, localPool } from "./local.ts";
import { reconcileSnapshot } from "./reconcile.ts";
import { classificationInput, classificationRevision } from "./revisions.ts";
import { importSnapshot, selectActiveSnapshot, type SourceSnapshot } from "./snapshot.ts";
import { postgresOpportunityReader, postgresProposalStore } from "./storage.ts";
import { syncSnapshot } from "./sync.ts";
import { restrictedLogin, type RestrictedRole } from "./test-db.ts";

test("Phase 2 shadow syncing across successive publishing cycles", async t => {
  const admin = localPool();
  const logins: Awaited<ReturnType<typeof restrictedLogin>>[] = [];
  t.after(async () => {
    try {
      for (const login of logins) await login.close();
    } finally {
      await admin.end();
    }
  });
  const login = async (role: RestrictedRole, actor?: string) => {
    const connection = await restrictedLogin(admin, role, actor);
    logins.push(connection);
    return connection.pool;
  };
  const actor = randomUUID();
  const readerPool = await login("acd_phase1_reader");
  const historyPool = await login("acd_phase1_history_reader");
  const proposalPool = await login("acd_phase1_proposer", actor);
  const reader = postgresOpportunityReader(readerPool, randomBytes(32));
  const proposalStore = postgresProposalStore(proposalPool);
  const context = { audience: "public" } as const;
  const commit = () => randomBytes(20).toString("hex");
  const source = await captureRepositorySnapshot();
  const beforeUpgrade = await importSnapshot(admin, source);
  await selectActiveSnapshot(admin, beforeUpgrade.id);
  const proposalCount = async () =>
    (await admin.query<{ count: string }>("SELECT count(*) FROM acd.classification_proposals")).rows[0].count;
  const savedCount = await proposalCount();
  assert.equal((await readerPool.query("SELECT snapshot_id FROM acd.public_snapshot")).rows[0].snapshot_id, beforeUpgrade.id);
  await migrate(admin, "004_shadow_sync.sql");
  await migrate(admin, "005_require_reconciliation.sql");
  assert.equal(await proposalCount(), savedCount);
  assert.equal((await admin.query("SELECT count(*)::int AS count FROM acd.schema_migrations")).rows[0].count, 5);
  const filters = EMPTY_JOB_BOARD_FILTERS;
  const query = { asOfDate: source.projectionDate, filters, search: "", sort: "curated", limit: 12 } as const;
  const byId = new Map(source.records.map(job => [job.id, job]));
  const [edit, lifecycle, expired, missing, dated] = source.boards.Jobs.map(id => byId.get(id)!);
  const makeProposal = (job: Opportunity): ClassificationProposal => ({
    contractVersion: ACD_V2_CONTRACT_VERSION, taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
    opportunityId: job.id, sourceRevision: classificationRevision(job), evidence: classificationInput(job).evidence,
    result: { kind: "unresolved", reason: "Test proposal" }, scopeRecommendation: "needs-review",
    scopeReason: "Test only", createdAt: `${source.projectionDate}T12:00:00Z`, producer: { actorId: actor },
  });

  const expectGate = { code: /^(23503|55000)$/ };
  await t.test("upgrading clears a legacy selection and rejects raw and Phase 1 activation attempts", async () => {
    await assert.rejects(reader.list(query, context), /No active snapshot/);
    assert.equal((await admin.query("SELECT * FROM acd.active_snapshot")).rowCount, 0);
    await assert.rejects(selectActiveSnapshot(admin, beforeUpgrade.id), expectGate);
    await assert.rejects(admin.query("INSERT INTO acd.active_snapshot (snapshot_id) VALUES ($1)", [beforeUpgrade.id]), expectGate);
    const legacyReport = await reconcileSnapshot(admin, beforeUpgrade.id, source);
    assert.equal(legacyReport.ok, false);
    assert.deepEqual(legacyReport.discrepancies.map(x => x.scope), ["staging"]);
    assert.equal((await historyPool.query("SELECT count(*)::int AS count FROM acd.opportunity_revisions WHERE snapshot_id = $1",
      [beforeUpgrade.id])).rows[0].count, source.records.length);
  });

  const unstaged = await importSnapshot(admin, { ...source, sourceCommit: commit() });
  const root = await syncSnapshot(admin, source, null);
  assert.deepEqual(root, beforeUpgrade, "Staging the trusted legacy capture preserves its snapshot ID");
  await t.test("a staged catalogue is invisible until an explicitly selected passing report", async () => {
    await assert.rejects(reader.list(query, context), /No active snapshot/);
    await assert.rejects(selectActiveSnapshot(admin, root.id), { code: "55000" });
    await assert.rejects(readerPool.query("SELECT * FROM acd.shadow_public_jobs"), { code: "42501" });
    await assert.rejects(proposalPool.query("SELECT * FROM acd.snapshot_syncs"), { code: "42501" });
    const report = await reconcileSnapshot(admin, root.id, source);
    assert.equal(report.ok, true, JSON.stringify(report.discrepancies));
    assert.equal(report.checks.records.matched, source.records.length);
    assert.equal(report.checks.boards.matched, 3);
    assert.equal(report.checks.redirects.matched, Object.keys(source.redirects).length);
    assert.ok(report.checks.queries.matched >= 6);
    await selectActiveSnapshot(admin, root.id);
    assert.equal((await reader.list(query, context)).snapshotRevision, root.id);
    await assert.rejects(selectActiveSnapshot(admin, unstaged.id), expectGate);
    await assert.rejects(admin.query("UPDATE acd.active_snapshot SET snapshot_id = $1", [unstaged.id]), expectGate);
    await assert.rejects(admin.query("DELETE FROM acd.active_snapshot"), { code: "55000" });
    await assert.rejects(admin.query("TRUNCATE acd.active_snapshot"), { code: "55000" });
    await assert.rejects(readerPool.query("SELECT * FROM acd.reconciled_snapshots"), { code: "42501" });
    assert.equal((await reader.list(query, context)).snapshotRevision, root.id);
  });

  await t.test("a failed current report closes public reads, new proposals and reselection", async () => {
    await admin.query(`
      UPDATE acd.snapshot_syncs SET reconciliation = jsonb_set(reconciliation, '{ok}', 'false')
      WHERE snapshot_id = $1
    `, [root.id]);
    await assert.rejects(reader.list(query, context), /No active snapshot/);
    await assert.rejects(proposalStore.saveProposal(makeProposal(edit), "no-passing-report"), { code: "55000" });
    await assert.rejects(selectActiveSnapshot(admin, root.id), { code: "55000" });
    assert.equal((await reconcileSnapshot(admin, root.id, source)).ok, true);
    await selectActiveSnapshot(admin, root.id);
    assert.equal((await reader.list(query, context)).snapshotRevision, root.id);
  });

  const changed = { ...edit, applyUrl: "https://example.invalid/revised-apply", responsibilities: [...(edit.responsibilities ?? []), "A new approved duty"] };
  const lifecycleOnly = { ...lifecycle, lastChecked: "Checked in cycle 2", deadlineDate: "2099-01-02" };
  const closed: Opportunity = {
    ...expired, deadlineDate: "2026-01-01", publicationStatus: "removed", lifecycleStatus: "closed",
    lifecycleReason: "deadline_passed",
  };
  const added: Opportunity = { ...edit, id: `PHASE2-${randomUUID()}`, slug: `new-${randomUUID()}`, niceToHave: [] };
  const boards = {
    Jobs: [added.id, ...source.boards.Jobs.filter(id => id !== expired.id && id !== missing.id).toReversed()],
    Programmes: source.boards.Programmes.toReversed(),
    "Open Applications": source.boards["Open Applications"].toReversed(),
  };
  const cycle2: SourceSnapshot = {
    ...source, sourceCommit: commit(), boards,
    records: [
      ...source.records.filter(job => job.id !== missing.id).map(job => {
        if (job.id === edit.id) return changed;
        if (job.id === lifecycle.id) return lifecycleOnly;
        if (job.id === expired.id) return closed;
        return job;
      }), added,
    ],
    redirects: { ...source.redirects, "fixture-old-job": added.slug },
  };
  const decisions = { withdrawMissing: { [missing.id]: "Approved removal in fixture" }, reopen: {} };
  const originalProposal = makeProposal(edit);
  const lifecycleProposal = makeProposal(lifecycle);
  const saved = await proposalStore.saveProposal(originalProposal, "baseline");
  const before = await reader.list(query, context);

  let second: Awaited<ReturnType<typeof syncSnapshot>>;
  await t.test("successive imports reuse unchanged revisions and retain identity, with safe retry and rollback", async () => {
    await assert.rejects(syncSnapshot(admin, cycle2, root.id), /Explicit withdrawal/);
    const changedIdentity = { ...cycle2, sourceCommit: commit(), records: cycle2.records.map(job =>
      job.id === dated.id ? { ...job, slug: "replacement-slug" } : job) };
    await assert.rejects(syncSnapshot(admin, changedIdentity, root.id, decisions), /Stable slug or original dates/);
    const wrongDate = { ...cycle2, sourceCommit: commit(), records: cycle2.records.map(job =>
      job.id === dated.id ? { ...job, publishedAt: "1999-01-01" } : job) };
    assert.ok(dated.publishedAt);
    await assert.rejects(syncSnapshot(admin, wrongDate, root.id, decisions), /Stable slug or original dates/);
    const duplicate = { ...cycle2, sourceCommit: commit(), records: [...cycle2.records, added] };
    await assert.rejects(syncSnapshot(admin, duplicate, root.id, decisions), /Duplicate opportunity ID/);
    await admin.query("INSERT INTO acd.source_vacancies VALUES ($1, $2, '{}')", [actor, added.slug]);
    await assert.rejects(admin.query("INSERT INTO acd.source_vacancies VALUES ($1, $2, '{}')", [actor, added.slug]), { code: "23505" });

    const counts = async () => (await admin.query(`
      SELECT (SELECT count(*) FROM acd.board_snapshots) AS snapshots,
             (SELECT count(*) FROM acd.opportunities) AS opportunities,
             (SELECT count(*) FROM acd.snapshot_syncs) AS syncs
    `)).rows[0];
    const countBefore = await counts();
    const broken: SourceSnapshot = { ...cycle2, boards: { ...boards, Jobs: [...boards.Jobs, added.id] } };
    await assert.rejects(syncSnapshot(admin, broken, root.id, decisions), { code: "23505" });
    assert.deepEqual(await counts(), countBefore);
    assert.deepEqual(await reader.list(query, context), before);

    const staged = await Promise.all([syncSnapshot(admin, cycle2, root.id, decisions), syncSnapshot(admin, cycle2, root.id, decisions)]);
    assert.deepEqual(staged[0], staged[1]);
    second = staged[0];
    await assert.rejects(syncSnapshot(admin, cycle2, root.id, {
      ...decisions, withdrawMissing: { [missing.id]: "Different decisions" },
    }), /different lineage or decisions/);
    const { rows: [delta] } = await admin.query("SELECT changes FROM acd.snapshot_syncs WHERE snapshot_id = $1", [second.id]);
    assert.equal(delta.changes.reused, source.records.length - 4);
    assert.deepEqual(delta.changes.boardChanges, ["Jobs", "Programmes", "Open Applications"]);
    const changes = delta.changes.records as { id: string; classificationInputChanged: boolean }[];
    assert.equal(changes.find(row => row.id === edit.id)?.classificationInputChanged, true);
    assert.equal(changes.find(row => row.id === lifecycle.id)?.classificationInputChanged, false);
    assert.deepEqual(await reader.list(query, context), before);
  });

  await t.test("material discrepancies prevent selection, and a reconciled candidate must have the current predecessor", async () => {
    await assert.rejects(admin.query(
      "UPDATE acd.url_aliases SET destination_slug = 'wrong' WHERE snapshot_id = $1 AND original_slug = 'fixture-old-job'",
      [second.id],
    ), { code: "55000" });
    const malformed = {
      status: "approved", areaId: "private-markets", subcategoryId: "private-credit",
      jobFunction: JOB_FUNCTIONS[0], interestTags: [], rationale: "Fixture approval", sourceUrl: changed.sourceUrl,
      proposedBy: "Fixture", proposedAt: source.projectionDate, approvedBy: "Fixture", approvedAt: source.projectionDate,
      method: "human", privateField: "Should be redacted",
    } as const;
    const noisySource = {
      ...cycle2, sourceCommit: commit(),
      records: cycle2.records.map(job => job.id === changed.id ? { ...job, careerClassification: malformed } : job),
    };
    const invalid = await syncSnapshot(admin, noisySource, root.id, decisions);
    const mismatch = await reconcileSnapshot(admin, invalid.id, noisySource);
    assert.equal(mismatch.ok, false);
    assert.ok(mismatch.discrepancies.some(row => row.scope === "visibility" && row.key === changed.id));
    await assert.rejects(selectActiveSnapshot(admin, invalid.id), { code: "55000" });
    const passing = await reconcileSnapshot(admin, second.id, cycle2);
    assert.equal(passing.ok, true, JSON.stringify(passing.discrepancies));
    assert.deepEqual(await reconcileSnapshot(admin, second.id, cycle2), passing);
    const wrongSource = await reconcileSnapshot(admin, second.id, source);
    assert.equal(wrongSource.ok, false);
    assert.ok(wrongSource.discrepancies.some(row => row.scope === "records" && row.fields?.includes("responsibilities")));
    const alternative = { ...cycle2, sourceCommit: commit() };
    const competitor = await syncSnapshot(admin, alternative, root.id, decisions);
    assert.equal((await reconcileSnapshot(admin, competitor.id, alternative)).ok, true);
    await selectActiveSnapshot(admin, second.id);
    await assert.rejects(selectActiveSnapshot(admin, competitor.id), { code: "55000" });
    await assert.rejects(admin.query(
      "UPDATE acd.snapshot_syncs SET parent_snapshot_id = $1 WHERE snapshot_id = $2", [second.id, competitor.id],
    ), { code: "55000" });
    await assert.rejects(admin.query("DELETE FROM acd.snapshot_syncs WHERE snapshot_id = $1", [competitor.id]), { code: "55000" });
    await assert.rejects(selectActiveSnapshot(admin, root.id), { code: "55000" });
    await assert.rejects(reader.list({ ...query, cursor: before.nextCursor! }, context), /stale cursor/);
  });

  await t.test("restricted roles see current data while history and evidence remain recoverable", async () => {
    assert.equal(await reader.getById(missing.id, context), null);
    assert.equal(await reader.getById(expired.id, context), null);
    assert.equal((await reader.getById(added.id, context))?.opportunity.id, added.id);
    assert.equal((await readerPool.query("SELECT * FROM acd.public_jobs WHERE snapshot_id = $1", [root.id])).rowCount, 0);
    const { rows: [old] } = await historyPool.query(
      "SELECT payload FROM acd.opportunity_revisions WHERE snapshot_id = $1 AND opportunity_id = $2", [root.id, missing.id],
    );
    assert.deepEqual(old.payload, JSON.parse(JSON.stringify(missing)));
    const previousEdit = await historyPool.query(
      "SELECT payload->>'applyUrl' AS apply_url FROM acd.opportunity_revisions WHERE snapshot_id = $1 AND opportunity_id = $2",
      [root.id, edit.id],
    );
    assert.equal(previousEdit.rows[0].apply_url, edit.applyUrl);
    assert.equal((await reader.getById(edit.id, context))?.opportunity.applyUrl, changed.applyUrl);
    await assert.rejects(proposalStore.saveProposal(originalProposal, "stale"), /revision or evidence conflict/);
    assert.deepEqual(await proposalStore.saveProposal(originalProposal, "baseline"), {
      proposalId: saved.proposalId, disposition: "already-exists",
    });
    assert.equal((await proposalStore.saveProposal(lifecycleProposal, "lifecycle")).disposition, "created");
    const publicJob = await reader.getById(edit.id, context);
    assert.equal(publicJob?.classification?.kind, edit.careerClassification?.status === "approved" ? "mapped" : undefined);
  });

  await t.test("reopening requires explicit approval and preserves original identity and dates", async () => {
    const cycle3: SourceSnapshot = {
      ...cycle2, sourceCommit: commit(),
      records: [...cycle2.records.map(job => job.id === expired.id ? expired : job), missing],
      boards: { ...boards, Jobs: [...boards.Jobs, expired.id, missing.id] },
    };
    await assert.rejects(syncSnapshot(admin, cycle3, second.id), /Explicit reopening/);
    const reopened = await syncSnapshot(admin, cycle3, second.id, {
      withdrawMissing: {}, reopen: { [expired.id]: "Employer reopened the application", [missing.id]: "Withdrawal reversed by editor" },
    });
    assert.equal(await reader.getById(expired.id, context), null);
    assert.equal((await reconcileSnapshot(admin, reopened.id, cycle3)).ok, true);
    await selectActiveSnapshot(admin, reopened.id);
    const { rows: [delta] } = await admin.query("SELECT changes FROM acd.snapshot_syncs WHERE snapshot_id = $1", [reopened.id]);
    assert.equal(delta.changes.records.find((row: { id: string }) => row.id === missing.id).classificationInputChanged, false);
    for (const job of [expired, missing]) {
      const row = (await reader.getById(job.id, context))?.opportunity;
      assert.deepEqual([row?.slug, row?.publishedAt, row?.applyUrl], [job.slug, job.publishedAt, job.applyUrl]);
    }
  });
});
