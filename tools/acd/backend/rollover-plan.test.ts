import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Pool } from "pg";
import { ACD_V2_CONTRACT_VERSION, ACD_V2_TAXONOMY_VERSION } from "../../../src/contracts/acd-v2.ts";
import { migrate } from "./database.ts";
import { planDailyShadowRollover, type RolloverPlanRequest } from "./daily-shadow.ts";
import { recordDiscovery, type DiscoveryInput } from "./discovery.ts";
import { editorialIntake } from "./editorial.ts";
import { localPool } from "./local.ts";
import { restrictedLogin } from "./test-db.ts";

test("rollover planning is read-only and limited to exact current discovery bindings", async t => {
  const storage = localPool();
  const readonly = new Pool({ connectionString: storage.options.connectionString, options: "-c default_transaction_read_only=on" });
  const logins: Awaited<ReturnType<typeof restrictedLogin>>[] = [];
  t.after(async () => {
    try { for (const login of logins.reverse()) await login.close(); }
    finally { await Promise.all([storage.end(), readonly.end()]); }
  });
  await migrate(storage);
  const day = "2026-11-17";
  const openedAt = new Date("2026-11-16T23:00:00Z");
  const duty = "Synthetic private duties for the rollover fixture.";
  const input = {
    sourceId: "synthetic-source", sourceKey: randomUUID(), captureKey: "first", previousRevisionId: null,
    title: "Synthetic position", company: "Synthetic employer", sourceUrl: "https://example.invalid/job",
    evidence: { summary: "", aboutRole: "", responsibilities: [duty], requirements: [] },
    availability: "unverified", investmentLegalReview: false,
    provenance: { employerId: "synthetic-employer", registrySourceUrl: "https://example.invalid/",
      discoveredAt: "2026-11-16T20:00:00Z", sourceType: "Official ATS", sourceEvidence: duty,
      description: duty, requisitionId: "SYNTHETIC-1" },
  } satisfies DiscoveryInput;
  const first = await recordDiscovery(storage, input);
  const secondKey = randomUUID();
  const second = await recordDiscovery(storage, { ...input, sourceKey: secondKey,
    provenance: { ...input.provenance, requisitionId: "SYNTHETIC-2" } });
  const producer = await restrictedLogin(storage, "acd_phase1_proposer", "rollover-fixture-" + randomUUID());
  logins.push(producer);
  const intake = editorialIntake(producer.pool);
  const packet = await intake.input(first.caseId);
  assert.ok(packet);
  const { proposalId } = await intake.submit({
    evidenceRevision: packet.evidenceRevision, investmentLegalReview: false,
    citations: { eligibility: [{ ref: "duty:1", quote: duty }], geography: [], classification: [], legal: [] },
    proposal: {
      contractVersion: ACD_V2_CONTRACT_VERSION, taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
      opportunityId: first.caseId, sourceRevision: packet.sourceRevision, evidence: packet.evidence,
      producer: { actorId: packet.producerActorId }, createdAt: new Date().toISOString(),
      scopeRecommendation: "needs-review", scopeReason: "Synthetic rollover fixture",
      result: { kind: "unresolved", reason: "The fixture intentionally leaves mapping unresolved" },
    },
  }, "initial");

  function expected(caseId: string, expectedRevisionId: string, expectedProposalSetRevision: string) {
    return { caseId, expectedRevisionId, expectedProposalSetRevision };
  }
  const state = async (caseId: string) => (await storage.query<{
    source_revision: string; evidence_revision: string; record_revision: string; set_revision: string;
  }>("SELECT source_revision,evidence_revision,record_revision,set_revision FROM acd.editorial_state WHERE id=$1", [caseId])).rows[0];
  const [firstState, secondState] = await Promise.all([state(first.caseId), state(second.caseId)]);
  const request: RolloverPlanRequest = {
    day, cases: [expected(second.caseId, second.revisionId, secondState.set_revision), expected(first.caseId, first.revisionId, firstState.set_revision)],
  };
  const preserved = async () => (await storage.query(`
    SELECT (SELECT count(*)::int FROM acd.daily_shadow_runs) AS runs,
      (SELECT count(*)::int FROM acd.daily_shadow_items) AS items,
      (SELECT count(*)::int FROM acd.daily_shadow_morning_checks) AS receipts,
      (SELECT count(*)::int FROM acd.editorial_discovery_revisions) AS revisions,
      (SELECT count(*)::int FROM acd.editorial_proposals) AS proposals,
      (SELECT count(*)::int FROM acd.editorial_inference_claims) AS claims,
      (SELECT snapshot_id FROM acd.active_snapshot) AS active,
      (SELECT snapshot_id FROM acd.reconciled_selection) AS selected
  `)).rows[0];
  const before = await preserved();
  const plan = await planDailyShadowRollover(readonly, request, openedAt);
  assert.deepEqual(plan, await planDailyShadowRollover(storage, request, openedAt));
  assert.equal(plan.action, "start");
  assert.equal(plan.day, day);
  assert.deepEqual(plan.cases.map(c => c.caseId), [second.caseId, first.caseId]);
  assert.deepEqual(plan.cases[1], {
    caseId: first.caseId, sourceId: input.sourceId, sourceVacancyKey: input.sourceKey, requisitionId: "SYNTHETIC-1",
    previousRevisionId: first.revisionId, sourceRevision: firstState.source_revision,
    evidenceRevision: firstState.evidence_revision, recordRevision: firstState.record_revision,
    proposalSetRevision: firstState.set_revision, proposalIds: [proposalId], editorialDecisionId: null,
  });
  assert.equal(plan.cases[0].sourceVacancyKey, secondKey);
  assert.equal(plan.cases[0].requisitionId, "SYNTHETIC-2");
  assert.deepEqual(plan.cases[0].proposalIds, []);
  assert.ok(!JSON.stringify(plan).includes(duty));
  assert.deepEqual(await preserved(), before);

  assert.throws(() => planDailyShadowRollover(storage, request, new Date(openedAt.getTime() - 1)), /current Zurich/);
  assert.throws(() => planDailyShadowRollover(storage, { day, cases: [request.cases[0], request.cases[0]] }, openedAt), /distinct/);
  assert.throws(() => planDailyShadowRollover(storage, { day, cases: [] }, openedAt), /Supply exact/);
  assert.throws(() => planDailyShadowRollover(storage, { day, cases: [{ ...request.cases[0], caseId: "ACD-0001" }] }, openedAt), /Supply exact/);
  for (const changed of [
    { ...request.cases[0], caseId: "discovery:" + randomUUID() },
    { ...request.cases[0], expectedRevisionId: randomUUID() },
    { ...request.cases[0], expectedProposalSetRevision: "0".repeat(64) },
  ]) {
    await assert.rejects(planDailyShadowRollover(storage, { day, cases: [request.cases[1], changed] }, openedAt), /missing or its predecessor or proposal set changed/);
  }

  for (const role of ["acd_phase1_reader", "acd_phase3_editor"] as const) {
    const login = await restrictedLogin(storage, role, role === "acd_phase3_editor" ? "rollover-editor-" + randomUUID() : undefined);
    logins.push(login);
    await assert.rejects(planDailyShadowRollover(login.pool, request, openedAt), { code: "42501" });
  }
  await assert.rejects(planDailyShadowRollover(producer.pool, request, openedAt), { code: "42501" });
  assert.deepEqual(await preserved(), before);

  const revision = await recordDiscovery(storage, {
    ...input, captureKey: "next", previousRevisionId: first.revisionId, availability: "available",
  });
  const revisedState = await state(first.caseId);
  assert.equal(revisedState.set_revision, firstState.set_revision);
  await assert.rejects(planDailyShadowRollover(storage, request, openedAt), /predecessor or proposal set changed/);
  const refreshed = { day, cases: [request.cases[0], expected(first.caseId, revision.revisionId, revisedState.set_revision)] };
  const refreshedPlan = await planDailyShadowRollover(storage, refreshed, openedAt);
  assert.deepEqual(refreshedPlan.cases[1].proposalIds, [proposalId]);

  await storage.query("INSERT INTO acd.daily_shadow_runs(day,input_hash,source_checks) VALUES ($1,$2,'[]')", [day, "test-pinned-input"]);
  const resume = await planDailyShadowRollover(storage, refreshed, openedAt);
  assert.deepEqual(resume, { ...refreshedPlan, action: "resume", inputHash: "test-pinned-input" });
  await storage.query("UPDATE acd.daily_shadow_runs SET state='complete',finished_at=clock_timestamp() WHERE day=$1", [day]);
  await assert.rejects(planDailyShadowRollover(storage, refreshed, openedAt), /already sealed/);
  await storage.query("UPDATE acd.daily_shadow_runs SET state='aborted',abort_reason='fixture' WHERE day=$1", [day]);
  await assert.rejects(planDailyShadowRollover(storage, refreshed, openedAt), /already sealed/);
  assert.deepEqual(await preserved(), { ...before, runs: before.runs + 1, revisions: before.revisions + 1 });
});
