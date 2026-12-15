import assert from "node:assert/strict";
import { test } from "node:test";
import { agentAAdapter } from "../backend/classification-integration.ts";
import * as baseline from "./classification-pilot-v3.ts";
import { calibrationReviewDecoder, CALIBRATION_REVIEW_PROMPT, autonomousReviewDecoder, liveAuditReviewDecoder } from "./classification-calibration-review.ts";
import { buildHostedEditorialPlan, readHostedEditorialBatch } from "./hosted-evaluation-plan.mjs";
import { executeHostedEditorialEvaluation } from "./execute-hosted-evaluation.mjs";
import { runModelEvaluation } from "./model-evaluation-v1.mjs";

const hash = digit => digit.repeat(64);
const uuid = number => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const duty = "Maintain the warehouse equipment and schedule repairs.";
function fixture() {
  return {
    day: "2026-12-13", inputHash: hash("f"),
    cases: Array.from({ length: 15 }, (_, index) => ({
      observedRevisionId: uuid(100 + index), revisionId: uuid(100 + index), recordRevision: hash("a"), proposalSetRevision: hash("b"),
      verifiedApplyUrl: `https://example.invalid/jobs/${index}/apply`, availability: "active",
      input: {
        opportunityId: `discovery:${uuid(index)}`, sourceRevision: `classification-v1:${hash("c")}`, evidenceRevision: hash("d"),
        boardSection: "Jobs", title: "Operations Analyst", company: "Fictional Employer",
        sourceUrl: `https://example.invalid/jobs/${index}`, investmentLegalReview: false,
        evidence: { summary: "", aboutRole: "", responsibilities: [duty], requirements: [] },
        excerpts: { "duty:1": duty, country: "Kenya" }, producerActorId: "synthetic-producer",
      },
    })),
  };
}

function exclusion(packet, uncertainty = []) {
  return {
    opportunityId: packet.input.id, sourceRevision: packet.sourceRevision, evidenceRevision: packet.evidenceRevision,
    eligibility: { decision: "outside-future-scope", financialWork: "incidental-or-unrelated", reason: "Operations work.", evidenceIds: ["duty:1"] },
    geography: { finding: "african-location", reason: "Based in Kenya.", evidenceIds: ["country"] },
    legal: { finding: "not-primary-legal", evidenceIds: [] },
    classification: { kind: "unresolved", areaId: null, subcategoryId: null, jobFunction: null, reason: "Operations work.", evidenceIds: [] },
    uncertainty,
  };
}

test("hosted dispatch requires the exact current manifest and uses the durable proposal boundary", async () => {
  const batch = fixture();
  for (const row of batch.cases.slice(1)) row.availability = "expired";
  const [subject] = batch.cases;
  const plan = buildHostedEditorialPlan(batch);
  const rows = batch.cases.map(item => ({ case_id: item.input.opportunityId, current_revision: item.revisionId,
    record_revision: item.recordRevision, set_revision: item.proposalSetRevision, revision_id: item.observedRevisionId,
    input_hash: batch.inputHash, state: "complete", apply_url: item.verifiedApplyUrl }));
  const options = { approvalDigest: plan.manifest.approvalDigest, approvedNanoUsd: plan.manifest.maxSpendNanoUsd,
    storage: { query: async () => ({ rows }) }, apiKey: "mock-credential", journal: async () => {} };
  let calls = 0;
  let submitted;
  const { request } = agentAAdapter(calibrationReviewDecoder, 4096).prepare(subject.input);
  options.fetchImpl = async () => {
    calls++;
    return Response.json({ id: "mock-response", model: baseline.PHASE3_MODEL, status: "completed", usage: { input_tokens: 100, output_tokens: 100 },
      output: [{type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify(exclusion(request.packet))}]}] });
  };
  options.producer = { query: async (query, args) => {
    assert.match(query, /preview_editorial_evaluation_request/);
    if (query.includes("unnest")) {
      assert.equal(args[0], options.approvalDigest);
      assert.deepEqual(args[1], [subject.input.opportunityId]);
      return { rows: [{ case_id: subject.input.opportunityId, packet: subject.input }] };
    }
    assert.equal(args[1], options.approvalDigest);
    assert.equal(args[2], subject.input.opportunityId);
    if (args[0] === "input") return { rows: [{ result: subject.input }] };
    if (args[0] === "claim") return { rows: [{ result: { status: "claimed", claimToken: uuid(800) } }] };
    submitted = JSON.parse(args[5]);
    return { rows: [{ result: { status: "stored", proposalId: uuid(900) } }] };
  } };
  await assert.rejects(executeHostedEditorialEvaluation(batch, { ...options, approvalDigest: hash("0") }), /Exact owner approval/);
  rows[0].current_revision = uuid(990);
  await assert.rejects(executeHostedEditorialEvaluation(batch, options), /changed after approval/);
  assert.equal(calls, 0);
  rows[0].current_revision = subject.revisionId;
  const result = await executeHostedEditorialEvaluation(batch, options);
  assert.equal(calls, 1);
  assert.equal(submitted.proposal.scopeReason, "Operations work.");
  assert.equal(result.outcomes[0].status, "stored");
  assert.equal(result.reservedNanoUsd, options.approvedNanoUsd);
});

test("continuation skips previously held claims, isolates a metered invalid case, and stops on a provider error", async () => {
  const batch = fixture();
  for (const row of batch.cases.slice(5)) row.availability = "expired";
  const plan = buildHostedEditorialPlan(batch);
  const [held, invalid, valid, stopped] = plan.cases;
  const packets = new Map(batch.cases.map(row => [row.input.opportunityId, row.input]));
  const rows = batch.cases.map(row => ({ case_id: row.input.opportunityId, current_revision: row.revisionId,
    record_revision: row.recordRevision, set_revision: row.proposalSetRevision, revision_id: row.observedRevisionId,
    input_hash: batch.inputHash, state: "complete", apply_url: row.verifiedApplyUrl }));
  const charged = [];
  const attempted = [];
  const journaledHolds = [];
  const result = await executeHostedEditorialEvaluation(batch, {
    approvalDigest: plan.manifest.approvalDigest, approvedNanoUsd: plan.manifest.maxSpendNanoUsd, continueHeld: true,
    apiKey: "mock-credential", journal: async event => {
      if (event.event === "attempt-start") attempted.push(event.id);
      if (event.event === "hosted-case-hold") journaledHolds.push(event);
    },
    storage: { query: async () => ({ rows }) },
    producer: { query: async (query, args) => {
      if (query.includes("unnest")) return { rows: args[1].map(id => ({ case_id: id, packet: packets.get(id) })) };
      const [action, , id] = args;
      if (action === "input") return { rows: [{ result: packets.get(id) }] };
      if (action === "claim") return { rows: [{ result: id === held.binding.id ? { status: "held" }
        : { status: "claimed", claimToken: uuid(800) } }] };
      return { rows: [{ result: args[5] ? { status: "stored", proposalId: uuid(900) } : { status: "held" } }] };
    } },
    fetchImpl: async () => {
      const id = attempted.at(-1);
      charged.push(id);
      if (id === stopped.binding.id) return new Response(null, { status: 429 });
      const value = id === valid.binding.id ? exclusion(valid.request) : {};
      return Response.json({ id: "mock-response", model: baseline.PHASE3_MODEL, status: "completed", usage: { input_tokens: 100, output_tokens: 100 },
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(value) }] }] });
    },
  });
  assert.deepEqual(charged, [invalid.binding.id, valid.binding.id, stopped.binding.id]);
  assert.deepEqual(result.outcomes.map(row => row.status), ["held", "held", "stored", "held"]);
  assert.equal(result.outcomes[1].reason, "invalid-output");
  assert.equal(result.outcomes[1].validationCode, "identity-or-revision-mismatch");
  assert.equal(journaledHolds[0].requestDigest, invalid.requestDigest);
  assert.equal(journaledHolds[0].validationCode, "identity-or-revision-mismatch");
  assert.deepEqual(Object.keys(journaledHolds[0]).sort(), ["event", "id", "reason", "requestDigest", "status", "validationCode"]);
});

test("role-bound African geography repairs the location evidence form while retaining exact citations", () => {
  const adapter = agentAAdapter(liveAuditReviewDecoder, 4096);
  const provenance = { model: baseline.PHASE3_MODEL, createdAt: "2026-12-13T13:00:00Z" };
  const [row] = fixture().cases;
  for (const context of ["This role is based in Senegal (regional travel is expected).",
    "We are recruiting an associate to join the West Africa Advisory team."]) {
    row.input.excerpts = {};
    row.input.evidence.aboutRole = context;
    row.input.evidence.responsibilities = ["Model borrower cash flows to support external financing mandates."];
    const { request } = adapter.prepare(row.input);
    const wire = exclusion(request.packet, ["no-precise-subcategory"]);
    wire.geography.evidenceIds = ["aboutRole"];
    wire.eligibility = { ...wire.eligibility, decision: "in-scope", financialWork: "substantive-support" };
    assert.equal(calibrationReviewDecoder.decodePhase3Proposal(request.packet, wire, provenance).validationError,
      "missing-location-evidence-id");
    const candidate = liveAuditReviewDecoder.decodePhase3Proposal(request.packet, wire, provenance);
    assert.equal(candidate.proposal.scopeRecommendation, "in-scope");
    assert.deepEqual(candidate.citations.geography, [{ ref: "aboutRole", quote: context }]);
    assert.deepEqual(candidate.modelOutput, wire);
  }
  for (const context of ["Our firm has offices in Senegal.", "This role is based in Paris and supports Senegal occasionally.",
    "The role is not based in Senegal."]) {
    row.input.evidence.aboutRole = context;
    const { request } = adapter.prepare(row.input);
    const wire = exclusion(request.packet);
    wire.geography.evidenceIds = ["aboutRole"];
    assert.equal(liveAuditReviewDecoder.decodePhase3Proposal(request.packet, wire, provenance).validationError,
      "missing-location-evidence-id");
  }
});

test("mapping-only uncertainty permits evidenced eligibility and keeps material holds", () => {
  const [row] = fixture().cases;
  row.input.evidence.responsibilities = ["Stress-test borrower exposures and recommend limits to credit committee."];
  const { request } = agentAAdapter(liveAuditReviewDecoder, 4096).prepare(row.input);
  const provenance = { model: baseline.PHASE3_MODEL, createdAt: "2026-12-13T13:00:00Z" };
  const wire = exclusion(request.packet, ["no-precise-subcategory"]);
  wire.eligibility = { ...wire.eligibility, decision: "needs-review", financialWork: "direct-finance", reason: "Owns credit risk analysis." };
  const decoder = liveAuditReviewDecoder.decodePhase3Proposal;
  const candidate = decoder(request.packet, wire, provenance);
  assert.equal(candidate.proposal.scopeRecommendation, "in-scope");
  assert.equal(candidate.proposal.result.kind, "unresolved");
  assert.equal(candidate.publicationReadiness.decision, "not-ready");
  assert.equal(calibrationReviewDecoder.decodePhase3Proposal(request.packet, wire, provenance).proposal.scopeRecommendation, "needs-review");
  assert.equal(decoder({ ...request.packet, investmentLegalReview: true }, wire, provenance).proposal.scopeRecommendation, "needs-review");
  assert.equal(decoder(request.packet, { ...wire, uncertainty: ["no-precise-subcategory", "source-conflict"] }, provenance).proposal.scopeRecommendation, "needs-review");
  const missingAfrica = { ...wire, geography: { ...wire.geography, finding: "unclear", evidenceIds: [] } };
  assert.equal(decoder(request.packet, missingAfrica, provenance).proposal.scopeRecommendation, "needs-review");
});

test("the audit profile compiles a different approval and the default preserves the original profile", () => {
  const batch = fixture();
  const original = buildHostedEditorialPlan(batch);
  assert.deepEqual(original, buildHostedEditorialPlan(batch, calibrationReviewDecoder));
  const candidate = buildHostedEditorialPlan(batch, liveAuditReviewDecoder);
  assert.equal(original.manifest.prompt, "acd-classification/3.2.0-review");
  assert.equal(candidate.manifest.prompt, "acd-classification/3.3.0-review");
  assert.notEqual(candidate.manifest.approvalDigest, original.manifest.approvalDigest);
  assert.notEqual(candidate.cases[0].binding.inferenceKey, original.cases[0].binding.inferenceKey);
  assert.match(candidate.cases[0].serialized, /affirmative non-African-only remit/);
});

test("review profile holds an exclusion when the model flags missing decision-bearing duties", () => {
  const [row] = fixture().cases;
  const { request, inferenceKey } = agentAAdapter(calibrationReviewDecoder, 4096).prepare(row.input);
  const provenance = { model: baseline.PHASE3_MODEL, createdAt: "2026-12-13T13:00:00Z" };
  const old = baseline.decodePhase3Proposal(request.packet, exclusion(request.packet, ["missing-duties"]), provenance);
  const updated = calibrationReviewDecoder.decodePhase3Proposal(request.packet, exclusion(request.packet, ["missing-duties"]), provenance);
  assert.equal(old.proposal.scopeRecommendation, "outside-future-scope");
  assert.equal(updated.proposal.scopeRecommendation, "needs-review");
  assert.equal(updated.proposal.producer.promptVersion, CALIBRATION_REVIEW_PROMPT);
  assert.equal(updated.citations.eligibility[0].quote, duty);
  assert.equal(updated.publicationReadiness.decision, "not-ready");
  assert.ok(updated.editorialReview.reasons.includes("missing-duties"));
  assert.notEqual(inferenceKey, baseline.phase3InferenceKey(request.packet, { model: baseline.PHASE3_MODEL, maxOutputTokens: 4096 }));
  assert.equal(calibrationReviewDecoder.decodePhase3Proposal(request.packet, exclusion(request.packet), provenance).proposal.scopeRecommendation,
    "outside-future-scope");
  assert.equal(calibrationReviewDecoder.decodePhase3Proposal({ ...request.packet, investmentLegalReview: true },
    exclusion(request.packet), provenance).editorialReview.investmentLegalReview, true);
});

test("substantive junior duties can support eligibility when the exact mapping remains open", () => {
  const [row] = fixture().cases;
  row.input.evidence.responsibilities = ["Build debt-service and downside models for investment committee appraisal."];
  const { request } = agentAAdapter(calibrationReviewDecoder, 4096).prepare(row.input);
  const wire = exclusion(request.packet, ["no-precise-subcategory"]);
  wire.eligibility = { decision: "in-scope", financialWork: "substantive-support", reason: "Models inform financing approval.", evidenceIds: ["duty:1"] };
  wire.classification.reason = "The financing activity could span more than one subcategory.";
  const result = calibrationReviewDecoder.decodePhase3Proposal(request.packet, wire, {
    model: baseline.PHASE3_MODEL, createdAt: "2026-12-13T13:00:00Z",
  });
  assert.equal(result.proposal.scopeRecommendation, "in-scope");
  assert.equal(result.proposal.result.kind, "unresolved");
  assert.equal(result.publicationReadiness.decision, "not-ready");
});

test("calibrated exclusions account for retained financing and institutional origination duties", () => {
  const [row] = fixture().cases;
  const adapter = agentAAdapter(calibrationReviewDecoder, 4096);
  const provenance = { model: baseline.PHASE3_MODEL, createdAt: "2026-12-13T13:00:00Z" };
  const commercial = "Meet sales targets and cross-sell products to grow revenue.";
  for (const duties of [
    [commercial, "Structure credit facilities within the approved risk appetite."],
    [commercial, "Originate flow business for assigned clients.", "Coordinate coverage with Markets Sales on client solutions."],
    [commercial, "Sell rates products and advise on common hedging needs.", "Provide ongoing coverage for wholesale clients."],
    [commercial, "Originate and structure transactions for investment banking clients."],
  ]) {
    row.input.evidence.responsibilities = duties;
    row.input.excerpts = { "duty:1": commercial, country: "Kenya" };
    const { request } = adapter.prepare(row.input);
    const wire = exclusion(request.packet);
    const decoded = calibrationReviewDecoder.decodePhase3Proposal(request.packet, wire, provenance);
    assert.equal(decoded.proposal.scopeRecommendation, "needs-review");
    assert.match(decoded.proposal.scopeReason, /Retained duty 2/);
    assert.ok(decoded.editorialReview.reasons.includes("ambiguous-primary-duty"));
    assert.equal(decoded.modelOutput.eligibility.decision, "outside-future-scope");
    assert.equal(decoded.citations.eligibility[0].quote, commercial);
    assert.match(adapter.decode(row.input, request, wire).proposal.scopeReason, /Retained duty 2/);
  }

  row.input.evidence.responsibilities = [commercial, "Source business opportunities for a logistics account portfolio and manage its margins."];
  const { request } = adapter.prepare(row.input);
  assert.equal(calibrationReviewDecoder.decodePhase3Proposal(request.packet, exclusion(request.packet), provenance).proposal.scopeRecommendation,
    "outside-future-scope");
});

test("financing work can coexist with an evidenced exclusively non-African mandate", () => {
  const [row] = fixture().cases;
  row.input.evidence.responsibilities = ["Structure credit facilities exclusively for domestic Canadian borrowers."];
  const { request } = agentAAdapter(calibrationReviewDecoder, 4096).prepare(row.input);
  const wire = exclusion(request.packet);
  wire.geography = { finding: "explicit-non-africa-only", reason: "Exclusive Canadian coverage.", evidenceIds: ["duty:1"] };
  const provenance = { model: baseline.PHASE3_MODEL, createdAt: "2026-12-13T13:00:00Z" };
  assert.equal(calibrationReviewDecoder.decodePhase3Proposal(request.packet, wire, provenance).proposal.scopeRecommendation,
    "outside-future-scope");
  const withoutRemitEvidence = { ...wire, geography: { ...wire.geography, evidenceIds: ["country"] } };
  assert.equal(calibrationReviewDecoder.decodePhase3Proposal(request.packet, withoutRemitEvidence, provenance).proposal.scopeRecommendation,
    "needs-review");
});

test("manifest binds all 15 revisions and rejects duplicates, extra fields and other runs", () => {
  const batch = fixture();
  const plan = buildHostedEditorialPlan(batch);
  assert.equal(plan.config.maxAttemptsPerCase, 1);
  assert.equal(plan.cases.length, 15);
  assert.equal(plan.manifest.maxSpendNanoUsd, plan.manifest.expectedMaximumReserveNanoUsd);
  assert.equal(plan.manifest.expectedMaximumReserveNanoUsd, plan.cases.reduce((total, row) => total + row.reserveNanoUsd, 0));
  assert.ok(plan.manifest.expectedMaximumReserveNanoUsd <= 951_480_000);
  assert.ok(!JSON.stringify(plan.manifest).includes(duty));
  assert.ok(!plan.cases[0].serialized.includes("synthetic-producer"));
  assert.ok(!plan.cases[0].serialized.includes("/apply"));
  assert.equal(buildHostedEditorialPlan({ ...batch, cases: [...batch.cases].reverse() }).manifest.approvalDigest, plan.manifest.approvalDigest);
  const changed = fixture();
  changed.cases[0].recordRevision = hash("e");
  assert.notEqual(buildHostedEditorialPlan(changed).manifest.approvalDigest, plan.manifest.approvalDigest);
  for (const modify of [
    value => { value.day = "2026-12-14"; },
    value => { value.cases.pop(); },
    value => { value.cases[1] = value.cases[0]; },
    value => { value.cases[0].input.historical_owner_outcome = "rejected"; },
    value => { value.cases[0].input.evidence.ownerNotes = "private"; },
    value => { value.cases[0].verifiedApplyUrl = null; },
  ]) {
    const invalid = fixture();
    modify(invalid);
    assert.throws(() => buildHostedEditorialPlan(invalid));
  }
});

test("existing evaluator replays the 15 compiled requests with mocked transport", async () => {
  const plan = buildHostedEditorialPlan(fixture());
  let requests = 0;
  const result = await runModelEvaluation(plan, {
    apiKey: "test-only", journal: async () => {}, decodeProposal: calibrationReviewDecoder.decodePhase3Proposal,
    fetchImpl: async (_url, options) => {
      const item = plan.cases[requests++];
      assert.equal(options.body, item.serialized);
      const wire = exclusion(item.request, ["missing-duties"]);
      return Response.json({ id: `synthetic-${requests}`, model: plan.config.model, status: "completed",
        usage: { input_tokens: 800, output_tokens: 150 },
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(wire) }] }],
      });
    },
  });
  assert.equal(requests, 15);
  assert.equal(result.summary.validated, 15);
  assert.equal(result.summary.reportedNanoUsd, 19_125_000);
  assert.ok(result.cases.every(row => row.proposal.scopeRecommendation === "needs-review"));
});

test("verified Apply with missing duties blocks every send in the sealed evaluation", async () => {
  const batch = fixture();
  batch.cases[0].input.evidence.responsibilities = [];
  batch.cases[1].input.evidence.responsibilities = ["   ", "—"];
  const plan = buildHostedEditorialPlan(batch);
  assert.equal(plan.manifest.status, "held-missing-duty-evidence");
  assert.equal(plan.manifest.missingDutyEvidence, 2);
  assert.equal(plan.manifest.approvalDigest, null);
  assert.equal(plan.manifest.maxSpendNanoUsd, 0);
  assert.ok(plan.manifest.expectedMaximumReserveNanoUsd > 0);

  let requests = 0;
  const result = await runModelEvaluation(plan, {
    apiKey: "test-only", journal: async () => {},
    fetchImpl: async () => { requests++; throw new Error("Unexpected provider call"); },
  });
  assert.equal(requests, 0);
  assert.equal(result.summary.attempted, 0);
});

test("confirmed lifecycle skips are counted in the cohort and compile no model requests", () => {
  const batch = fixture();
  batch.cases[0].availability = "expired";
  batch.cases[1].availability = "closed";
  const plan = buildHostedEditorialPlan(batch);
  assert.equal(plan.cases.length, 13);
  assert.equal(plan.manifest.cases.length, 15);
  assert.equal(plan.manifest.cases[0].requestDigest, undefined);
  assert.ok(plan.manifest.approvalDigest);
  batch.cases[0].availability = "uncertain";
  const held = buildHostedEditorialPlan(batch);
  assert.equal(held.manifest.approvalDigest, null);
  assert.equal(held.manifest.maxSpendNanoUsd, 0);
});

test("3.3 handles a metered invalid response as a per-case hold with private diagnostics", async () => {
  const batch = fixture();
  batch.cases.slice(2).forEach(row => { row.availability = "expired"; });
  const plan = buildHostedEditorialPlan(batch, liveAuditReviewDecoder, "regression");
  const packets = new Map(batch.cases.map(row => [row.input.opportunityId, row.input]));
  const rows = batch.cases.map(item => ({ case_id: item.input.opportunityId, current_revision: item.revisionId,
    record_revision: item.recordRevision, set_revision: item.proposalSetRevision, revision_id: item.observedRevisionId,
    input_hash: batch.inputHash, state: "complete", apply_url: item.verifiedApplyUrl }));
  const diagnostics = [];
  let calls = 0;
  const result = await executeHostedEditorialEvaluation(batch, {
    approvalDigest: plan.manifest.approvalDigest, approvedNanoUsd: plan.manifest.maxSpendNanoUsd,
    cohort: "regression", profile: liveAuditReviewDecoder, apiKey: "mock", journal: async () => {},
    storage: { query: async () => ({ rows }) },
    producer: { query: async (query, args) => {
      if (query.includes("unnest")) return { rows: args[1].map(id => ({ case_id: id, packet: packets.get(id) })) };
      if (args[0] === "input") return { rows: [{ result: packets.get(args[2]) }] };
      if (args[0] === "claim") return { rows: [{ result: { status: "claimed", claimToken: uuid(800) } }] };
      const finish = JSON.parse(args[5]);
      diagnostics.push(finish.diagnostic);
      return { rows: [{ result: { status: finish.envelope ? "stored" : "held" } }] };
    } },
    fetchImpl: async () => {
      const index = calls++;
      const response = index === 0 ? "malformed JSON" : JSON.stringify(exclusion(plan.cases[index].request));
      return Response.json({ id: "mock-response", model: baseline.PHASE3_MODEL, status: "completed", usage: { input_tokens: 100, output_tokens: 100 },
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: response }] }] });
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(diagnostics, ["invalid-json", "validated"]);
  assert.deepEqual(result.outcomes.map(row => row.status), ["held", "stored"]);
  assert.equal(result.stopped, false);
});

test("fresh manifests are separate and only compile later sealed observations", () => {
  const batch = fixture();
  batch.cases = batch.cases.slice(0, 5);
  assert.throws(() => buildHostedEditorialPlan(batch, liveAuditReviewDecoder, "fresh"), /sealed operational export/);
  batch.day = "2026-12-14";
  const fresh = buildHostedEditorialPlan(batch, liveAuditReviewDecoder, "fresh");
  assert.equal(fresh.manifest.cohort, "fresh");
  assert.equal(fresh.cases.length, 5);
  assert.equal(fresh.config.maxAttemptsPerCase, 1);
  const operational = buildHostedEditorialPlan(batch, liveAuditReviewDecoder, "operations");
  assert.equal(operational.manifest.cohort, "operations");
  assert.notEqual(operational.manifest.approvalDigest, fresh.manifest.approvalDigest);
  assert.equal(operational.config.maxAttemptsPerCase, 1);
  assert.throws(() => buildHostedEditorialPlan(batch, liveAuditReviewDecoder, "regression"), /sealed operational export/);
});

test("a restricted publisher reconstructs only the completed operational approval on its original proposal set", async () => {
  const batch = fixture();
  batch.day = "2026-12-16";
  batch.cases = batch.cases.slice(0, 1);
  const [item] = batch.cases;
  const original = buildHostedEditorialPlan(batch, autonomousReviewDecoder, "operations").manifest;
  const selection = { day: batch.day, cycleId: hash("7"), sourceUrls: [item.input.sourceUrl], completedApproval: original.approvalDigest };
  const scope = { case_id: item.input.opportunityId, revision_id: item.revisionId, record_revision: item.recordRevision,
    source_revision: item.input.sourceRevision, evidence_revision: item.input.evidenceRevision,
    proposal_set_revision: item.proposalSetRevision };
  let completed = scope;
  const storage = { query: async sql => {
    if (sql.includes("preview_editorial_evaluation_scope")) return { rows: [completed] };
    assert.doesNotMatch(sql, /acd.preview_editorial_capture_matches/);
    return { rows: [{ case_id: item.input.opportunityId, observed_revision: item.observedRevisionId, current_revision: item.revisionId,
      previous_revision: null, input_hash: batch.inputHash, state: "complete", capture_matches: true, packet: item.input,
      record_revision: item.recordRevision, set_revision: hash("0"), payload: { applyUrl: item.verifiedApplyUrl },
      source_review: { identity: "confirmed", availability: "active", contentHash: hash("8"),
        sourceUrl: item.input.sourceUrl, verifiedApplyUrl: item.verifiedApplyUrl } }] };
  } };
  const read = await readHostedEditorialBatch(storage, "operations", selection);
  assert.equal(buildHostedEditorialPlan(read, autonomousReviewDecoder, "operations").manifest.approvalDigest, original.approvalDigest);
  completed = { ...scope, evidence_revision: hash("2") };
  await assert.rejects(readHostedEditorialBatch(storage, "operations", selection), /no longer current/);
});

test("fresh profile omits a valid extraneous mapping without changing the original profiles", () => {
  const [row] = fixture().cases;
  row.input.evidence.aboutRole = "This team supports a fund dedicated to supporting European SMEs.";
  row.input.evidence.responsibilities = ["Develop investment presentations and model projected cash flows for prospective investments."];
  row.input.excerpts = { aboutRole: row.input.evidence.aboutRole, "duty:1": row.input.evidence.responsibilities[0] };
  const { request } = agentAAdapter(autonomousReviewDecoder, 4096).prepare(row.input);
  const wire = exclusion(request.packet);
  wire.eligibility.financialWork = "direct-finance";
  wire.geography = { finding: "explicit-non-africa-only", reason: "European fund mandate.", evidenceIds: ["aboutRole"] };
  wire.classification = { kind: "mapped", areaId: "private-markets", subcategoryId: "private-equity-growth",
    jobFunction: "Investment", reason: "Investment support work.", evidenceIds: ["duty:1"] };
  const provenance = { model: baseline.PHASE3_MODEL, createdAt: "2026-12-14T07:30:00Z" };

  assert.equal(liveAuditReviewDecoder.decodePhase3Proposal(request.packet, wire, provenance).validationError, "outside-scope-with-mapping");
  const repaired = autonomousReviewDecoder.decodePhase3Proposal(request.packet, wire, provenance);
  assert.equal(repaired.proposal.scopeRecommendation, "outside-future-scope");
  assert.equal(repaired.proposal.result.kind, "unresolved");
  assert.equal(repaired.proposal.result.suggestedAreaId, undefined);
  assert.equal(repaired.modelOutput.classification.kind, "mapped");
  assert.deepEqual(repaired.citations.classification, []);

  const forged = { ...wire, classification: { ...wire.classification, evidenceIds: ["duty:8"] } };
  assert.equal(autonomousReviewDecoder.decodePhase3Proposal(request.packet, forged, provenance).validationError, "unknown-evidence-id");
  const badTaxonomy = { ...wire, classification: { ...wire.classification, subcategoryId: "not-in-registry" } };
  assert.equal(autonomousReviewDecoder.decodePhase3Proposal(request.packet, badTaxonomy, provenance).validationError, "invalid-taxonomy-pair");
  const noDuties = { ...wire, uncertainty: ["missing-duties"] };
  assert.equal(autonomousReviewDecoder.decodePhase3Proposal(request.packet, noDuties, provenance).proposal.scopeRecommendation, "needs-review");

  const wrongGeo = structuredClone(request.packet);
  wrongGeo.input.aboutRole = "The team invests in Kenyan companies.";
  const ambiguous = autonomousReviewDecoder.decodePhase3Proposal(wrongGeo, wire, provenance);
  assert.equal(ambiguous.proposal.scopeRecommendation, "needs-review");

  const legal = { ...wire, classification: { ...wire.classification, jobFunction: "Investment Legal" } };
  const routed = autonomousReviewDecoder.decodePhase3Proposal(request.packet, legal, provenance);
  assert.equal(routed.proposal.scopeRecommendation, "needs-review");
  assert.equal(routed.editorialReview.investmentLegalReview, true);
});
