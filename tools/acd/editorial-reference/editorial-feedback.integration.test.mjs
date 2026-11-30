import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { recommendEditorialRoute } from "./editorial-routing.ts";

const backend = file => import(new URL(`../backend/${file}.ts`, import.meta.url).href);
const available = existsSync(new URL("../backend/editorial.ts", import.meta.url)) && Boolean(process.env.ACD_PHASE1_DATABASE_URL);
if (process.env.ACD_REQUIRE_OWNER_FEEDBACK_INTEGRATION === "1") assert.ok(available, "Combined checkout and disposable database required");

test("authenticated owner correction is exported and explicitly selected for regression", { skip: !available }, async t => {
  const [{ localPool }, { migrate }, { restrictedLogin }, { recordDiscovery }, { editorialIntake, editorialWorkflow }] =
    await Promise.all(["local", "database", "test-db", "discovery", "editorial"].map(backend));
  const admin = localPool();
  const directory = await mkdtemp(join(tmpdir(), "acd-owner-feedback-"));
  const connections = [];
  t.after(async () => {
    try { for (const connection of connections.reverse()) await connection.close(); }
    finally { await admin.end(); await rm(directory, { recursive: true, force: true }); }
  });
  await migrate(admin);
  async function login(role, actor) {
    const entry = await restrictedLogin(admin, role, actor);
    connections.push(entry);
    return entry.pool;
  }
  const ownerActor = "local-test-owner-" + randomUUID();
  const producerActor = "local-test-producer-" + randomUUID();
  const ownerPool = await login("acd_phase3_editor", ownerActor);
  const producer = await login("acd_phase1_proposer", producerActor);
  const otherEditor = await login("acd_phase3_editor", "local-test-editor-" + randomUUID());
  const editor = editorialWorkflow(ownerPool);
  const intake = editorialIntake(producer);
  const duty = "Build financing scenarios and prepare borrower diligence for transaction execution.";
  const sourceUrl = "https://example.invalid/job";
  const applyUrl = sourceUrl + "/apply";
  const marker = await recordDiscovery(admin, {
    sourceId: "feedback-test", sourceKey: randomUUID(), captureKey: "initial", previousRevisionId: null,
    title: "Financing analyst", company: "Test employer", sourceUrl, applyUrl, country: "Kenya", locationDisplay: "Nairobi, Kenya",
    availability: "available", investmentLegalReview: false,
    evidence: { summary: "Specialist finance role", aboutRole: "", responsibilities: [duty], requirements: [] },
  });
  const { caseId } = marker;
  const packet = await intake.input(caseId);
  const now = new Date().toISOString();
  const dutyCitation = { ref: "duty:1", quote: duty };
  const country = { ref: "country", quote: "Kenya" };
  const proposal = {
    contractVersion: "acd-v2/1", taxonomyVersion: "2026-11-28", opportunityId: caseId,
    sourceRevision: packet.sourceRevision, evidence: packet.evidence, createdAt: now,
    scopeRecommendation: "in-scope", scopeReason: "Substantive evidence",
    producer: { actorId: producerActor, model: "mock-model", promptVersion: "mock-prompt" },
    result: { kind: "mapped", classification: {
      areaId: "banking-structured-finance", subcategoryId: "project-structured-finance", jobFunction: "Risk & Underwriting",
      rationale: "Borrower diligence", sourceUrl, proposedAt: now, proposedBy: producerActor, status: "proposed",
      method: "ai-assisted", interestTags: [],
    } },
  };
  const envelope = { proposal, evidenceRevision: packet.evidenceRevision, investmentLegalReview: false,
    citations: { eligibility: [dutyCitation], geography: [country], legal: [], classification: [dutyCitation] } };
  const { proposalId } = await intake.submit(envelope, "feedback-fixture");
  const { current } = await editor.inspect(caseId);
  const route = recommendEditorialRoute({
    caseId, sourceRevision: packet.sourceRevision, evidenceRevision: packet.evidenceRevision,
    recordRevision: current.record_revision, sourceUrl, applyUrl, boardSection: "Jobs", identity: "confirmed",
    excerpts: packet.excerpts, investmentLegalReview: false, conflictingEvidence: false, conflictingProposals: false,
    verification: { sourceUrl, sourceRevision: packet.sourceRevision, recordRevision: current.record_revision,
      authority: "official_ats", availability: "active", checkedAt: now, verifiedApplyUrl: applyUrl },
    storedProposal: { id: proposalId, envelope }, africa: { basis: "african-location", citation: country }, now,
  });
  assert.equal(route.outcome, "include");
  const { decisionId } = await editor.review({
    caseId, proposalId, sourceRevision: current.source_revision, evidenceRevision: current.evidence_revision,
    recordRevision: current.record_revision, proposalSetRevision: current.set_revision, previousDecisionId: current.decision_id,
    action: "correct", eligibility: "in-scope", reason: "Execution support is the primary function.",
    correction: { ...proposal.result, classification: { ...proposal.result.classification, jobFunction: "Financing & Origination" } },
    legalReviewAcknowledged: false,
  }, "owner-correction");

  const cli = fileURLToPath(new URL("./export-editorial-feedback.mjs", import.meta.url));
  const feedback = join(directory, "feedback.json");
  const routes = join(directory, "routes.json");
  await writeFile(routes, JSON.stringify([route]), { mode: 0o600 });
  const args = [cli, "--case", caseId, "--routes", routes, "--output", feedback];
  const env = pool => ({ ...process.env, ACD_PHASE1_DATABASE_URL: pool.options.connectionString,
    ACD_EDITORIAL_OWNER_ACTOR_ID: ownerActor, NODE_NO_WARNINGS: "1" });
  for (const unauthorized of [producer, otherEditor]) {
    assert.equal(spawnSync(process.execPath, args, { env: env(unauthorized) }).status, 1);
    assert.equal(existsSync(feedback), false);
  }
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, args, { env: env(ownerPool) })), { records: 1 });
  assert.equal((await stat(feedback)).mode & 0o777, 0o600);
  const [entry] = JSON.parse(await readFile(feedback));
  assert.equal(entry.decisionId, decisionId);
  assert.equal(entry.original.routing.policyVersion, route.policyVersion);
  assert.equal(entry.original.classification.jobFunction, "Risk & Underwriting");
  assert.equal(entry.final.classification.jobFunction, "Financing & Origination");
  assert.equal(entry.status, "candidate");
  const regression = join(directory, "regression.json");
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [
    cli, "--feedback", feedback, "--decision", decisionId, "--output", regression,
  ])), { records: 1 });
  const [expected] = JSON.parse(await readFile(regression));
  assert.equal(expected.expected.classification.jobFunction, "Financing & Origination");
  assert.equal(expected.evidenceRevision, packet.evidenceRevision);
});
