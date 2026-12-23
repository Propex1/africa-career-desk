import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { ACD_V2_CONTRACT_VERSION, ACD_V2_TAXONOMY_VERSION, type ProposedClassificationResult } from "../../../src/contracts/acd-v2.ts";
import type { Opportunity } from "../../../src/types/index.ts";
import { migrate } from "./database.ts";
import { recordDiscovery, type DiscoveryInput } from "./discovery.ts";
import { editorialIntake, editorialWorkflow, type EditorialCase, type EditorialEnvelope, type EditorialInput, type EditorialReviewCommand } from "./editorial.ts";
import { importLegacySqlite, inspectLegacySqlite } from "./history.ts";
import { localPool } from "./local.ts";
import { runShadowCycle, shadowStatus } from "./shadow-cycle.ts";
import { selectActiveSnapshot, type SourceSnapshot } from "./snapshot.ts";
import { restrictedLogin, type RestrictedRole } from "./test-db.ts";

function mapped(input: EditorialInput, legal = false): ProposedClassificationResult {
  return { kind: "mapped", classification: {
    areaId: "private-markets", subcategoryId: "private-credit", jobFunction: legal ? "Investment Legal" : "Investment",
    sourceUrl: input.sourceUrl, interestTags: [], rationale: "Primary work evidenced in the source",
    proposedBy: input.producerActorId, proposedAt: "2026-11-29", method: "ai-assisted", status: "proposed",
  } };
}

function mockEnvelope(input: EditorialInput, result = mapped(input), legal = false): EditorialEnvelope {
  const quote = input.excerpts["duty:1"]?.slice(0, 40).trim();
  const sourced = quote ? [{ ref: "duty:1", quote }] : [];
  return {
    evidenceRevision: input.evidenceRevision, citations: { eligibility: sourced, geography: [], classification: sourced, legal: [] },
    investmentLegalReview: legal, proposal: {
      contractVersion: ACD_V2_CONTRACT_VERSION, taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
      opportunityId: input.opportunityId, sourceRevision: input.sourceRevision, evidence: input.evidence,
      result, scopeRecommendation: "needs-review", scopeReason: "Check the retained source evidence",
      createdAt: "2026-11-29T12:00:00Z", producer: { actorId: input.producerActorId, model: "mock" },
    },
  };
}

function command(current: NonNullable<EditorialCase["current"]>, proposalId: string): EditorialReviewCommand {
  return {
    caseId: current.id, proposalId, sourceRevision: current.source_revision, evidenceRevision: current.evidence_revision,
    recordRevision: current.record_revision, proposalSetRevision: current.set_revision, previousDecisionId: current.decision_id,
    action: "accept", eligibility: "in-scope", reason: "Editorial evidence reviewed", legalReviewAcknowledged: false,
  };
}

test("Phase 3 authenticated editorial lifecycle", async t => {
  const admin = localPool();
  await migrate(admin, "007_shadow_operations.sql");
  const logins: Awaited<ReturnType<typeof restrictedLogin>>[] = [];
  t.after(async () => {
    try { for (const login of logins) await login.close(); } finally { await admin.end(); }
  });
  const login = async (role: RestrictedRole, actor?: string) => {
    const connection = await restrictedLogin(admin, role, actor);
    logins.push(connection);
    return connection.pool;
  };
  const editorPool = await login("acd_phase3_editor", "phase3-editor-" + randomUUID());
  const editor2Pool = await login("acd_phase3_editor", "phase3-second-editor-" + randomUUID());
  const producerPool = await login("acd_phase1_proposer", "phase3-producer-" + randomUUID());
  const publicPool = await login("acd_phase1_reader");
  const unbound = editorialWorkflow(await login("acd_phase3_editor"));
  const editor = editorialWorkflow(editorPool);
  const editor2 = editorialWorkflow(editor2Pool);
  const intake = editorialIntake(producerPool);
  const fixture: DiscoveryInput = {
    sourceId: "official-ats", sourceKey: randomUUID(), captureKey: "initial", previousRevisionId: null, title: "Private credit analyst", company: "Fixture employer",
    sourceUrl: "https://example.invalid/ats/job", applyUrl: "https://example.invalid/ats/apply",
    country: "Kenya", locationDisplay: "Nairobi", availability: "available", investmentLegalReview: false,
    evidence: { summary: "Financing new borrowers", aboutRole: "East Africa", responsibilities: ["Underwrite private credit for East African borrowers"], requirements: ["Credit experience"] },
  };
  const one = await recordDiscovery(admin, fixture);

  await t.test("discovery is idempotent and methods require appropriately bound logins", async () => {
    const repetition = await Promise.all([recordDiscovery(admin, fixture), recordDiscovery(admin, fixture)]);
    assert.ok(repetition.every(item => item.caseId === one.caseId && item.revisionId === one.revisionId && item.disposition === "already-exists"));
    await assert.rejects(unbound.queue(null), { code: "42501" });
    await assert.rejects(editorialWorkflow(publicPool).inspect(one.caseId), { code: "42501" });
    await assert.rejects(editorialWorkflow(producerPool).queue(null), { code: "42501" });
    await assert.rejects(editorialIntake(editorPool).input(one.caseId), { code: "42501" });
    await assert.rejects(editorPool.query("SELECT * FROM acd.editorial_proposals"), { code: "42501" });
    await assert.rejects(producerPool.query("INSERT INTO acd.editorial_proposals DEFAULT VALUES"), { code: "42501" });
    await assert.rejects(editorPool.query("INSERT INTO acd.editorial_decisions DEFAULT VALUES"), { code: "42501" });
    assert.equal((await publicPool.query("SELECT * FROM acd.public_jobs WHERE opportunity_id = $1", [one.caseId])).rowCount, 0);
    assert.ok((await editor.queue("discovery:")).some(item => item.id === one.caseId && item.review_status === "awaiting-review"));
  });

  const packet = (await intake.input(one.caseId))!;
  const proposal = mockEnvelope(packet);
  await t.test("exact cited evidence, taxonomy and principal are validated", async () => {
    const forged: EditorialEnvelope = { ...proposal, citations: { ...proposal.citations, classification: [{ ref: "duty:1", quote: "Invented assignment" }] } };
    await assert.rejects(intake.submit(forged, "forged"), /Citation does not match/);
    await assert.rejects(intake.submit({
      ...proposal, proposal: { ...proposal.proposal, scopeRecommendation: "in-scope" },
      citations: { ...proposal.citations, eligibility: [] },
    }, "no-eligibility-evidence"), /definite eligibility recommendation requires duty evidence/);
    await assert.rejects(intake.submit({ ...proposal, evidenceRevision: "stale" }, "stale-evidence"), /Stale editorial/);
    await assert.rejects(intake.submit({
      ...proposal, proposal: { ...proposal.proposal, producer: { actorId: "someone-else" } },
    }, "other-actor"), /Invalid editorial proposal/);
    const badPair = { ...proposal.proposal.result, classification: { ...((proposal.proposal.result as Extract<ProposedClassificationResult, { kind: "mapped" }>).classification), subcategoryId: "corporate-ma" } } as ProposedClassificationResult;
    await assert.rejects(intake.submit({ ...proposal, proposal: { ...proposal.proposal, result: badPair } }, "bad-pair"), /Invalid editorial proposal/);
  });
  const retries = await Promise.all([intake.submit(proposal, "duplicate"), intake.submit(proposal, "duplicate")]);
  assert.equal(retries[0].proposalId, retries[1].proposalId);
  assert.deepEqual(retries.map(reply => reply.disposition).sort(), ["already-exists", "created"]);
  const conflicting = await intake.submit(mockEnvelope(packet, { kind: "unresolved", reason: "No confirmed subcategory" }), "ambiguous");

  await t.test("concurrent editors can resolve ambiguity, attest availability and leave publication separate", async () => {
    const detail = (await editor.inspect(one.caseId))!;
    assert.equal(detail.current?.conflicting, true);
    assert.equal(detail.current?.publication_readiness, "requires-editorial-review");
    const reject = { ...command(detail.current!, conflicting.proposalId), action: "reject" as const, eligibility: "needs-review" as const };
    const request = { ...command(detail.current!, retries[0].proposalId), verifiedApplyUrl: fixture.applyUrl };
    const results = await Promise.allSettled([editor.review(request, "racing-a"), editor2.review(reject, "racing-b")]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(results.find(result => result.status === "rejected")?.reason.code, "40001");
    const current = (await editor.inspect(one.caseId))!.current!;
    const accepted = { ...command(current, retries[0].proposalId), verifiedApplyUrl: fixture.applyUrl };
    const done = await editor.review(accepted, "approved-case");
    assert.deepEqual(await editor.review(accepted, "approved-case"), { decisionId: done.decisionId, disposition: "already-exists" });
    const after = (await editor.inspect(one.caseId))!;
    assert.equal(after.current?.review_status, "reviewed");
    assert.equal(after.current?.publication_readiness, "requires-separate-publication-approval");
    assert.ok(after.decisions.every(decision => decision.recorded_at && decision.actor_id));
    assert.equal((await publicPool.query("SELECT * FROM acd.public_jobs WHERE opportunity_id = $1", [one.caseId])).rowCount, 0);
  });

  await t.test("lifecycle updates preserve evidence revisions and duty edits reopen editorial review", async () => {
    const closure = await recordDiscovery(admin, {
      ...fixture, captureKey: "expired", previousRevisionId: one.revisionId, deadlineDate: "2020-01-01",
    });
    await assert.rejects(recordDiscovery(admin, { ...fixture, captureKey: "new-stale-capture" }), /predecessor changed/);
    assert.equal((await recordDiscovery(admin, fixture)).disposition, "already-exists");
    const expired = (await editor.inspect(one.caseId))!.current!;
    assert.equal(expired.source_revision, packet.sourceRevision);
    assert.equal(expired.publication_readiness, "expired");
    await assert.rejects(editor.review({ ...command(expired, retries[0].proposalId), verifiedApplyUrl: fixture.applyUrl }, "expired"), /Source verification/);
    assert.equal((await editor.inspect(one.caseId))!.current?.decision_id, expired.decision_id);
    const edit = await recordDiscovery(admin, { ...fixture, captureKey: "changed-duties", previousRevisionId: closure.revisionId, evidence: { ...fixture.evidence, responsibilities: ["New duties for institutional underwriting in Kenya"] } });
    assert.equal(edit.caseId, one.caseId);
    const reopened = (await editor.inspect(one.caseId))!;
    assert.equal(reopened.current?.review_status, "source-changed");
    assert.equal(reopened.current?.publication_readiness, "requires-editorial-review");
    await assert.rejects(intake.submit(proposal, "new-stale-key"), /Stale editorial/);
    assert.equal((await intake.submit(proposal, "duplicate")).disposition, "already-exists");
    assert.ok(reopened.decisions.length > 0);
  });

  await t.test("Investment Legal requires affirmative human review and supports correction and hold", async () => {
    const vacancy = await recordDiscovery(admin, { ...fixture, sourceKey: randomUUID(), investmentLegalReview: true });
    const legal = (await intake.input(vacancy.caseId))!;
    const submitted = await intake.submit(mockEnvelope(legal, mapped(legal, true)), "legal");
    const state = (await editor.inspect(vacancy.caseId))!.current!;
    assert.equal(state.legal_required, true);
    await assert.rejects(editor.review(command(state, submitted.proposalId), "legal-bypass"), /Mandatory Investment Legal review/);
    await editor.review({
      ...command(state, submitted.proposalId), action: "correct", eligibility: "needs-review",
      correction: { kind: "unresolved", reason: "Legal remit is supported but the underlying activity needs confirmation" },
      legalReviewAcknowledged: true,
    }, "legal-corrected");
    assert.equal((await editor.inspect(vacancy.caseId))!.current?.publication_readiness, "on-hold");
    const state2 = (await editor.inspect(vacancy.caseId))!.current!;
    await editor.review({ ...command(state2, submitted.proposalId), action: "request-evidence", eligibility: "needs-review" }, "legal-request");
    assert.equal((await editor.inspect(vacancy.caseId))!.decisions.length, 2);
  });

  await t.test("catalogue proposals reuse Phase 1 persistence and repeated shadow cycles retain audit history", async () => {
    const active = await admin.query<{ id: string; projection_date: string }>(`
      SELECT b.id, to_char(b.projection_date, 'YYYY-MM-DD') AS projection_date
      FROM acd.reconciled_selection s JOIN acd.board_snapshots b ON b.id = s.snapshot_id
    `);
    const parent = active.rows[0];
    const records = (await admin.query<{ payload: Opportunity }>(
      "SELECT payload FROM acd.opportunity_revisions WHERE snapshot_id = $1 ORDER BY ordinal", [parent.id],
    )).rows.map(row => row.payload);
    const rows = (await admin.query<{ section: keyof SourceSnapshot["boards"]; opportunity_id: string }>(
      "SELECT section, opportunity_id FROM acd.board_memberships WHERE snapshot_id = $1 ORDER BY ordinal", [parent.id],
    )).rows;
    const boards = {
      Jobs: rows.filter(row => row.section === "Jobs").map(row => row.opportunity_id),
      Programmes: rows.filter(row => row.section === "Programmes").map(row => row.opportunity_id),
      "Open Applications": rows.filter(row => row.section === "Open Applications").map(row => row.opportunity_id),
    };
    const job = records.find(record => boards.Jobs.includes(record.id) && record.responsibilities?.length)!;
    const current = (await intake.input(job.id))!;
    const accepted = await intake.submit(mockEnvelope(current), "catalogue");
    assert.equal((await admin.query("SELECT id FROM acd.classification_proposals WHERE id = $1", [accepted.proposalId])).rowCount, 1);
    const detail = (await editor.inspect(job.id))!;
    await editor.review(command(detail.current!, accepted.proposalId), "catalogue-decision");
    const redirects = Object.fromEntries((await admin.query<{ original_slug: string; destination_slug: string }>(
      "SELECT original_slug, destination_slug FROM acd.url_aliases WHERE snapshot_id = $1", [parent.id],
    )).rows.map(row => [row.original_slug, row.destination_slug]));
    const added = { ...job, id: "PHASE3-TEST-" + randomUUID(), slug: "phase3-test-" + randomUUID() };
    const changed = { ...job, responsibilities: [...job.responsibilities!, "An additional changed duty"] };
    const update: SourceSnapshot = {
      sourceCommit: randomBytes(20).toString("hex"), projectionDate: parent.projection_date, redirects,
      records: [...records.map(record => record.id === job.id ? changed : record), added], boards: { ...boards, Jobs: [added.id, ...boards.Jobs] },
    };
    const failed = await runShadowCycle(admin, { ...update, boards: { ...boards, Jobs: [...boards.Jobs, added.id, added.id] } });
    assert.equal(failed.outcome, "failed");
    const staged = await runShadowCycle(admin, update);
    assert.equal(staged.outcome, "staged");
    assert.equal((await runShadowCycle(admin, update)).snapshotId, staged.snapshotId);
    assert.equal((await editor.inspect(job.id))!.current?.review_status, "reviewed");
    await selectActiveSnapshot(admin, staged.snapshotId!);
    const after = (await editor.inspect(job.id))!;
    assert.equal(after.current?.review_status, "source-changed");
    assert.equal(after.decisions.length, 1);
    assert.equal((await runShadowCycle(admin, update)).outcome, "already-selected");
    assert.ok((await shadowStatus(admin)).some(row => row.outcome === "failed" && row.issue_code));
  });

  await t.test("SQLite recovery preserves original provenance without granting approval", async () => {
    const directory = await mkdtemp(join(tmpdir(), "acd-legacy-test-"));
    const path = join(directory, "fixtures.sqlite");
    try {
      const sqlite = new DatabaseSync(path);
      try {
        sqlite.exec(`
          CREATE TABLE vacancies (id INTEGER PRIMARY KEY, source_id TEXT, source_key TEXT, evidence TEXT);
          CREATE TABLE decisions (vacancy_id INTEGER PRIMARY KEY, action TEXT, decided_at TEXT, reviewer_note TEXT);
          CREATE TABLE duplicate_matches (id INTEGER PRIMARY KEY, vacancy_id INTEGER, kind TEXT);
          CREATE TABLE batches (id TEXT PRIMARY KEY, sequence INTEGER);
          CREATE TABLE batch_employers (batch_id TEXT, employer_id TEXT, PRIMARY KEY(batch_id,employer_id));
          CREATE TABLE employer_research (batch_id TEXT, employer_id TEXT, status TEXT, acknowledgement_note TEXT,
            PRIMARY KEY(batch_id,employer_id));
          INSERT INTO vacancies VALUES (42, 'official', 'old-key', 'Original excerpt');
          INSERT INTO vacancies VALUES (43, 'official', 'duplicate-key', 'Retained duplicate observation');
          INSERT INTO duplicate_matches VALUES (7, 43, 'existing_duplicate');
          INSERT INTO decisions VALUES (42, 'rejected', '2025-10-01T00:00:00Z', 'Original review note');
          INSERT INTO batches VALUES ('batch-1', 1);
          INSERT INTO batch_employers VALUES ('batch-1', 'employer-1');
          INSERT INTO employer_research VALUES ('batch-1', 'employer-1', 'Completed with limitations', 'Source was blocked');
        `);
      } finally { sqlite.close(); }
      const before = await readFile(path);
      const origin = "legacy-fixture-" + randomUUID();
      const audit = await inspectLegacySqlite(path);
      assert.deepEqual(audit.savedDecisionActions, { rejected: 1 });
      assert.equal(audit.vacanciesWithoutSavedDecision, 1);
      assert.equal(audit.vacanciesWithDuplicateEvidence, 1);
      assert.equal(audit.counts.employer_research, 1);
      const boardBefore = (await admin.query("SELECT * FROM acd.active_snapshot")).rows;
      const first = await importLegacySqlite(admin, path, origin);
      const replay = await importLegacySqlite(admin, path, origin);
      assert.equal(first.archiveId, replay.archiveId);
      assert.equal(replay.disposition, "already-exists");
      assert.deepEqual(await readFile(path), before);
      const { rows: [original] } = await admin.query("SELECT payload FROM acd.sqlite_recovery_rows WHERE archive_id = $1 AND table_name = 'decisions'", [first.archiveId]);
      assert.deepEqual(original.payload, { vacancy_id: 42, action: "rejected", decided_at: "2025-10-01T00:00:00Z", reviewer_note: "Original review note" });
      const olderOrigin = origin + "-previous-importer";
      const { rows: [older] } = await admin.query(`INSERT INTO acd.sqlite_recovery_archives(origin,sha256,counts,missing_tables)
        VALUES($1,$2,$3,'[]') RETURNING id`, [olderOrigin, audit.sha256,
          JSON.stringify({ vacancies: 2, decisions: 1, duplicate_matches: 1 })]);
      const supplemental = await importLegacySqlite(admin, path, olderOrigin);
      assert.equal(supplemental.archiveId, older.id);
      assert.equal(supplemental.disposition, "supplemented");
      const { rows: [research] } = await admin.query(`SELECT row_key,payload FROM acd.sqlite_recovery_rows
        WHERE archive_id=$1 AND table_name='employer_research'`, [older.id]);
      assert.equal(research.row_key, '["batch-1","employer-1"]');
      assert.equal(research.payload.acknowledgement_note, "Source was blocked");
      assert.deepEqual((await admin.query("SELECT * FROM acd.active_snapshot")).rows, boardBefore);
      await assert.rejects(publicPool.query("SELECT * FROM acd.sqlite_recovery_rows"), { code: "42501" });
      await writeFile(path + "-wal", "fixture");
      await assert.rejects(importLegacySqlite(admin, path, origin), /checkpointed/);
      await rm(path + "-wal");
      const extended = new DatabaseSync(path);
      try { extended.exec("CREATE TABLE dashboard_investigations (id INTEGER PRIMARY KEY)"); }
      finally { extended.close(); }
      assert.deepEqual((await inspectLegacySqlite(path)).unmappedTables, ["dashboard_investigations"]);
      await assert.rejects(importLegacySqlite(admin, path, origin), /Reconcile SQLite archive tables/);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
