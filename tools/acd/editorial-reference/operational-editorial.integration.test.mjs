import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { operationalEditorial } from "./operational-editorial.ts";

const backend = process.env.ACD_PHASE4_BACKEND_CHECKOUT;

test("real Agent B intake with mocked AI responses", { skip: !backend }, async t => {
  const load = file => import(pathToFileURL(resolve(backend, "tools/acd/backend", file)).href);
  const [{ localPool }, { migrate }, { restrictedLogin }, { recordDiscovery }, { editorialIntake, editorialWorkflow }] =
    await Promise.all(["local.ts", "database.ts", "test-db.ts", "discovery.ts", "editorial.ts"].map(load));
  const admin = localPool();
  const root = await mkdtemp(join(tmpdir(), "acd-operational-integration-"));
  const connections = [];
  t.after(async () => {
    try { for (const connection of connections.reverse()) await connection.close(); }
    finally { await admin.end(); await rm(root, { recursive: true, force: true }); }
  });
  await migrate(admin);
  const bound = async (role, label) => {
    const connection = await restrictedLogin(admin, role, `phase4-${label}-${randomUUID()}`);
    connections.push(connection);
    return connection.pool;
  };
  const producer = await bound("acd_phase1_proposer", "producer");
  const otherProducer = await bound("acd_phase1_proposer", "other-producer");
  const editor = editorialWorkflow(await bound("acd_phase3_editor", "editor"));
  const intake = editorialIntake(producer);
  const otherIntake = editorialIntake(otherProducer);
  const readerLogin = await restrictedLogin(admin, "acd_phase1_reader");
  connections.push(readerLogin);

  const makeDiscovery = (duties, options = {}) => ({
    sourceId: "phase4-mock-ats", sourceKey: randomUUID(), captureKey: "initial", previousRevisionId: null,
    title: "Analyst", company: "Fixture employer", sourceUrl: "https://example.invalid/jobs/analyst",
    applyUrl: "https://example.invalid/jobs/analyst/apply", country: "Kenya", locationDisplay: "Nairobi",
    availability: "available", investmentLegalReview: false,
    evidence: { summary: "Specialist team", aboutRole: "", responsibilities: duties, requirements: ["Experience"] },
    ...options,
  });
  const discover = async (...args) => {
    const discovery = makeDiscovery(...args);
    const write = await recordDiscovery(admin, discovery);
    const packet = await intake.input(write.caseId);
    assert.ok(packet);
    return { discovery, write, packet };
  };
  const findCurrent = async packet => {
    const detail = await editor.inspect(packet.opportunityId);
    return detail?.proposals ?? [];
  };
  const dependencies = transport => ({
    input: intake.input, submit: intake.submit, findCurrent, attemptDirectory: root, generate: transport,
  });
  function wire(body, { scope = "in-scope", finance = "substantive-support", legal = "not-primary-legal",
    mapped = scope === "in-scope", evidenceId = "duty:1" } = {}) {
    const payload = JSON.parse(body.input[1].content).untrustedVacancyEvidence;
    assert.ok(!Object.hasOwn(payload, "requirements"));
    const evidenceIds = [evidenceId];
    return { model: body.model, output: {
      opportunityId: payload.opportunityId, sourceRevision: payload.sourceRevision, evidenceRevision: payload.evidenceRevision,
      eligibility: { decision: scope, financialWork: finance, reason: "The retained duties are the basis for this recommendation.", evidenceIds },
      geography: { finding: "african-location", reason: "The source identifies the country.", evidenceIds: ["country"] },
      legal: { finding: legal, evidenceIds: legal === "not-primary-legal" ? [] : evidenceIds },
      classification: { kind: mapped ? "mapped" : "unresolved",
        areaId: mapped ? "private-markets" : null, subcategoryId: mapped ? "private-credit" : null,
        jobFunction: mapped ? (legal === "direct-investment-legal" ? "Investment Legal" : "Risk & Underwriting") : null,
        reason: "The decision is grounded in the stated work product.", evidenceIds: mapped ? evidenceIds : [] },
      uncertainty: scope === "needs-review" ? ["ambiguous-primary-duty"] : [],
    } };
  }
  const propose = (adapter, packet) => adapter.propose(packet.opportunityId, packet.evidenceRevision);
  const accepted = async (item, options) => propose(operationalEditorial(dependencies(async body => wire(body, options))), item.packet);

  const first = await discover(["Prepare credit memoranda and covenant tests for private debt transactions."]);
  await t.test("eligible discovery, duplicate, unchanged evidence and changed revision", async () => {
    let calls = 0;
    const enter = Promise.withResolvers();
    const release = Promise.withResolvers();
    const deps = dependencies(async body => {
      calls++;
      enter.resolve();
      await release.promise;
      return wire(body);
    });
    const adapter = operationalEditorial(deps);
    const pending = propose(adapter, first.packet);
    await enter.promise;
    try { assert.equal((await propose(operationalEditorial(deps), first.packet)).outcome, "attempt-unavailable"); }
    finally { release.resolve(); }
    const result = await pending;
    assert.equal(result.outcome, "submitted");
    assert.equal(result.envelope.proposal.scopeRecommendation, "in-scope");
    assert.equal(result.envelope.proposal.result.classification.proposedBy, first.packet.producerActorId);
    assert.deepEqual(result.envelope.proposal.evidence.requirements, ["Experience"]);
    assert.equal(result.publicationReadiness.decision, "not-ready");
    const reused = await propose(operationalEditorial(deps), first.packet);
    assert.equal(reused.outcome, "reused");
    assert.equal(reused.proposalId, result.proposalId);
    const { caseId } = await recordDiscovery(admin, { ...first.discovery,
      captureKey: "amended", previousRevisionId: first.write.revisionId,
      evidence: { ...first.discovery.evidence, responsibilities: ["Assess borrower cash flows and prepare an independent credit recommendation."] },
    });
    assert.equal((await propose(adapter, first.packet)).outcome, "stale-evidence");
    const amended = await intake.input(caseId);
    assert.notEqual(amended.evidenceRevision, first.packet.evidenceRevision);
    assert.equal((await propose(adapter, amended)).outcome, "submitted");
    assert.equal(calls, 2);
    assert.equal((await readerLogin.pool.query("SELECT * FROM acd.public_jobs WHERE opportunity_id = $1", [caseId])).rowCount, 0);
  });

  await t.test("ineligible and ambiguous recommendations remain separate from mapping and readiness", async () => {
    const no = await discover(["Schedule equipment maintenance and supervise mechanics."]);
    const outside = await accepted(no, { scope: "outside-future-scope", finance: "incidental-or-unrelated" });
    assert.equal(outside.envelope.proposal.scopeRecommendation, "outside-future-scope");
    assert.equal(outside.envelope.proposal.result.kind, "unresolved");
    const unclear = await discover(["Coordinate reviews for an unspecified project portfolio."]);
    const pending = await accepted(unclear, { scope: "needs-review", finance: "unclear" });
    assert.equal(pending.envelope.proposal.scopeRecommendation, "needs-review");
    assert.deepEqual(pending.uncertainty, ["ambiguous-primary-duty"]);
    const reused = await propose(operationalEditorial(dependencies(assert.fail)), unclear.packet);
    assert.deepEqual(reused.context.uncertainty, ["ambiguous-primary-duty"]);
    assert.equal(pending.publicationReadiness.decision, "not-ready");
  });

  await t.test("French and Portuguese exact evidence and Investment Legal acknowledgement", async () => {
    for (const [country, duty] of [
      ["Senegal", "Évaluer les flux de trésorerie et préparer les notes de crédit."],
      ["Angola", "Avaliar os fluxos de caixa e preparar propostas de crédito."],
    ]) {
      const item = await discover([duty], { country, locationDisplay: country });
      const result = await accepted(item);
      assert.deepEqual(result.envelope.citations.classification, [{ ref: "duty:1", quote: duty }]);
    }
    const item = await discover(["Draft and negotiate security documents for private debt investments."], { investmentLegalReview: true });
    const legal = await accepted(item, { legal: "direct-investment-legal", mapped: true });
    assert.equal(legal.envelope.proposal.scopeRecommendation, "needs-review");
    const detail = await editor.inspect(item.packet.opportunityId);
    assert.equal(detail.current.legal_required, true);
    const current = detail.current;
    await assert.rejects(editor.review({
      caseId: current.id, proposalId: legal.proposalId, sourceRevision: current.source_revision,
      evidenceRevision: current.evidence_revision, recordRevision: current.record_revision,
      proposalSetRevision: current.set_revision, previousDecisionId: null, action: "accept",
      eligibility: "in-scope", reason: "Offline mock review", legalReviewAcknowledged: false,
    }, "no-legal-ack"), /legal/i);
  });

  await t.test("conflicting authenticated proposals stay visible and invalid IDs never reach intake", async () => {
    const item = await discover(["Analyse borrower cash flow and collateral security."]);
    const result = await accepted(item);
    const otherPacket = await otherIntake.input(item.packet.opportunityId);
    const other = operationalEditorial({
      ...dependencies(assert.fail), input: otherIntake.input, submit: otherIntake.submit,
    });
    assert.equal((await propose(other, otherPacket)).proposalId, result.proposalId);
    const independent = {
      ...result.envelope,
      proposal: {
        ...result.envelope.proposal,
        producer: { actorId: otherPacket.producerActorId, model: "mock-independent" },
        result: { kind: "unresolved", reason: "The counterparty remit needs review." },
        scopeRecommendation: "needs-review",
      },
    };
    await otherIntake.submit(independent, "independent-mock");
    const detail = await editor.inspect(item.packet.opportunityId);
    assert.equal(detail.current.conflicting, true);
    assert.equal(detail.proposals.length, 2);
    assert.equal((await propose(operationalEditorial(dependencies(assert.fail)), item.packet)).proposalId, result.proposalId);

    await otherIntake.submit({ ...independent, proposal: {
      ...independent.proposal,
      producer: { ...result.envelope.proposal.producer, actorId: otherPacket.producerActorId },
    } }, "second-compatible-mock");
    const conflict = await propose(operationalEditorial(dependencies(assert.fail)), item.packet);
    assert.equal(conflict.outcome, "conflicting-proposals");
    assert.equal(conflict.proposalIds.length, 2);

    const invalid = await discover(["Prepare financial models."]);
    const rejection = await accepted(invalid, { evidenceId: "duty:99" });
    assert.equal(rejection.validationError, "unknown-evidence-id");
    assert.equal((await editor.inspect(invalid.packet.opportunityId)).proposals.length, 0);
  });

  await t.test("ambiguous send blocks repeat inference and a persisted envelope safely replays", async () => {
    const interrupted = await discover(["Analyse financing proposals."]);
    const unavailable = operationalEditorial(dependencies(async () => { throw new Error("mock connection interrupted"); }));
    await assert.rejects(propose(unavailable, interrupted.packet), /interrupted/);
    assert.equal((await propose(operationalEditorial(dependencies(assert.fail)), interrupted.packet)).outcome, "attempt-unavailable");

    const retry = await discover(["Assess borrower credit risk."]);
    const failing = operationalEditorial({ ...dependencies(async body => wire(body)), submit: async () => {
      throw new Error("mock database connection interrupted");
    } });
    await assert.rejects(propose(failing, retry.packet), /database connection/);
    assert.equal((await editor.inspect(retry.packet.opportunityId)).proposals.length, 0);
    const recovered = await propose(operationalEditorial(dependencies(assert.fail)), retry.packet);
    assert.equal(recovered.outcome, "replayed");
    assert.equal(recovered.disposition, "created");
    assert.equal((await propose(operationalEditorial(dependencies(assert.fail)), retry.packet)).proposalId, recovered.proposalId);
  });
});
