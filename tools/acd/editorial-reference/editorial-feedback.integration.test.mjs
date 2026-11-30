import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { EDITORIAL_ROUTING_POLICY, recommendEditorialRoute } from "./editorial-routing.ts";
import { collectOwnerFeedback } from "./editorial-feedback.ts";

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

const dailyAvailable = available && existsSync(new URL("../backend/daily-shadow.ts", import.meta.url))
  && existsSync(new URL("../monitoring-result.ts", import.meta.url));
if (process.env.ACD_REQUIRE_OWNER_DAILY_INTEGRATION === "1") assert.ok(dailyAvailable, "Agent B and D combined checkout required");

test("daily shadow keeps eligibility inclusion separate from a mapped morning proposal and joins correction feedback",
  { skip: !dailyAvailable }, async t => {
    const [{ localPool }, { migrate }, { restrictedLogin }, { ingestCollectedVacancy }, { editorialIntake, editorialWorkflow },
      { runDailyShadow, dailyShadowReport }, { monitoringResult }, registry] = await Promise.all([
      ...["local", "database", "test-db", "discovery-handoff", "editorial", "daily-shadow"].map(backend),
      import(new URL("../monitoring-result.ts", import.meta.url).href), import(new URL("../registry.ts", import.meta.url).href),
    ]);
    const storage = localPool();
    const connections = [];
    t.after(async () => {
      try { for (const connection of connections.reverse()) await connection.close(); }
      finally { await storage.end(); }
    });
    await migrate(storage);
    const producerActor = "routing-check-producer-" + randomUUID();
    const ownerActor = "routing-check-owner-" + randomUUID();
    const producer = await restrictedLogin(storage, "acd_phase1_proposer", producerActor);
    connections.push(producer);
    const owner = await restrictedLogin(storage, "acd_phase3_editor", ownerActor);
    connections.push(owner);
    const intake = editorialIntake(producer.pool);
    const editor = editorialWorkflow(owner.pool);

    // Fixed private rehearsal date, separate from the backend's current-day fixtures.
    const day = "2026-10-19";
    const checkedAt = day + "T16:00:00Z";
    const evening = new Date(day + "T18:10:00Z");
    const morning = new Date("2026-10-20T07:10:00Z");
    const source = registry.sources.find(item => item.id === "afreximbank-workable");
    assert.ok(source);
    const prefix = "routing-" + randomUUID();
    const hands = new Map();
    const routes = new Map();
    const duty = "Build financing models and analyse borrower cash flows for credit and execution teams in Kenya.";
    const country = { ref: "country", quote: "Kenya" };
    for (const kind of ["mapped", "unresolved"]) {
      const key = prefix + "-" + kind;
      const sourceUrl = "https://example.invalid/jobs/" + key;
      const applyUrl = sourceUrl + "/apply";
      const handoff = {
        vacancy: { sourceId: source.id, employerId: source.employerId, sourceKey: key, title: "Financing analyst " + kind,
          sourceUrl, applyUrl, sourceType: source.type, requisitionId: key, location: "Kenya", discoveredAt: checkedAt,
          description: duty, evidence: duty, applicationRouteStatus: "available" },
        captureKey: "first", previousRevisionId: null, investmentLegalReview: false, country: "Kenya",
        evidence: { summary: "", aboutRole: "", responsibilities: [duty], requirements: [] },
      };
      const { caseId } = await ingestCollectedVacancy(storage, handoff, registry);
      const packet = await intake.input(caseId);
      const eligibility = [{ ref: "duty:1", quote: duty }];
      const result = kind === "unresolved" ? { kind, reason: "Multiple supported finance activities." } : {
        kind, classification: { areaId: "banking-structured-finance", subcategoryId: "project-structured-finance",
          jobFunction: "Risk & Underwriting", sourceUrl, proposedAt: checkedAt, proposedBy: producerActor, status: "proposed",
          method: "ai-assisted", interestTags: [], rationale: "The duties include borrower analysis." },
      };
      const envelope = { evidenceRevision: packet.evidenceRevision, investmentLegalReview: false,
        citations: { eligibility, geography: [country], legal: [], classification: kind === "mapped" ? eligibility : [] },
        proposal: { opportunityId: caseId, sourceRevision: packet.sourceRevision, evidence: packet.evidence, result,
          contractVersion: "acd-v2/1", taxonomyVersion: "2026-11-28", scopeRecommendation: "in-scope",
          scopeReason: "Substantive specialist finance in Kenya.", createdAt: checkedAt,
          producer: { actorId: producerActor, model: "mock-model", promptVersion: "mock-prompt" } } };
      const { proposalId } = await intake.submit(envelope, key);
      const { current } = await editor.inspect(caseId);
      const route = recommendEditorialRoute({
        caseId, sourceRevision: packet.sourceRevision, evidenceRevision: packet.evidenceRevision,
        recordRevision: current.record_revision, sourceUrl, applyUrl, boardSection: "Jobs", identity: "confirmed",
        excerpts: packet.excerpts, investmentLegalReview: false, conflictingEvidence: false, conflictingProposals: false,
        verification: { sourceUrl, sourceRevision: packet.sourceRevision, recordRevision: current.record_revision,
          authority: "official_ats", availability: "active", checkedAt, verifiedApplyUrl: applyUrl },
        storedProposal: { id: proposalId, envelope }, africa: { basis: "african-location", citation: country }, now: evening.toISOString(),
      });
      assert.equal(route.outcome, "include");
      assert.equal(route.publicationReadiness, kind === "mapped" ? "requires-separate-approval" : "held");
      hands.set(kind, handoff);
      routes.set(caseId, { route, envelope });
    }
    const vacancies = [...hands.values()];
    const checks = [{ sourceId: source.id, vacancies, result: monitoringResult(prefix, source, checkedAt, {
      result: "successful", vacancies: vacancies.map(row => row.vacancy),
    }) }];
    const policy = {
      version: EDITORIAL_ROUTING_POLICY,
      recommend(envelope) {
        // The existing callback only gets an envelope. Bind this rehearsal's precomputed
        // routes to the exact packet. Operational wiring needs the trusted record context.
        const snapshot = routes.get(envelope.proposal.opportunityId);
        if (!snapshot) return { decision: "review", reason: "missing routing snapshot" };
        assert.deepEqual(envelope, snapshot.envelope);
        const { outcome, reason } = snapshot.route;
        return { decision: outcome, reason };
      },
    };
    assert.equal(await runDailyShadow(storage, { day, checks, policy, registry, now: evening }), "complete");
    const report = await dailyShadowReport(storage, day, morning);
    assert.equal(report.policyVersion, EDITORIAL_ROUTING_POLICY);
    assert.deepEqual(report.routing, { accepted: 2, excluded: 0, review: 0, blocked: 0 });
    assert.deepEqual(report.inference, { "not-requested": 2 });
    const [mapped, unresolved] = [...routes.values()];
    assert.equal(report.proposedMorningBatch.length, 1);
    assert.equal(report.proposedMorningBatch[0].caseId, mapped.route.caseId);
    assert.equal(report.proposedMorningBatch[0].state, "requires-separate-publication-approval");

    const caseId = unresolved.route.caseId;
    const { current } = await editor.inspect(caseId);
    const { decisionId } = await editor.review({
      caseId, proposalId: unresolved.route.proposalId, sourceRevision: current.source_revision,
      evidenceRevision: current.evidence_revision, recordRevision: current.record_revision,
      proposalSetRevision: current.set_revision, previousDecisionId: current.decision_id,
      action: "accept", eligibility: "in-scope", reason: "Verified duties qualify while the precise mapping remains uncertain.",
      legalReviewAcknowledged: false,
    }, "sample-unresolved");
    const sampled = await dailyShadowReport(storage, day, morning);
    assert.equal(sampled.sample.reviewed, 1);
    const audit = sampled.feedback.find(item => item.id === decisionId);
    assert.equal(audit.route, "accepted");
    assert.equal(audit.originalPrediction.proposal.result.kind, "unresolved");
    assert.ok(sampled.proposedMorningBatch.every(item => item.caseId !== caseId));

    const [feedback] = await collectOwnerFeedback({
      caseId, ownerActorId: ownerActor, inspect: editor.inspect, routes: [unresolved.route],
    });
    assert.equal(feedback.decisionId, audit.id);
    assert.equal(feedback.original.routing.policyVersion, sampled.policyVersion);
    assert.equal(feedback.original.routing.outcome, "include");
    assert.deepEqual(feedback.final.classification, { kind: "unresolved" });
  });
