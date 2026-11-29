import assert from "node:assert/strict";
import { test } from "node:test";
import { makePhase3Body, decodePhase3Proposal, phase3InferenceKey, PHASE3_PROMPT } from "./classification-pilot-v3.ts";
import { decodePilotProposal } from "./classification-pilot-v2.ts";
import { createPilotPlan } from "./model-pilot-v2.mjs";
import { createPhase3Plan } from "./model-pilot-v3.mjs";
import { runModelEvaluation } from "./model-evaluation-v1.mjs";
import dataset from "./phase3-adjudication-inputs.json" with { type: "json" };
import manifest from "./pilot-plan-v3.proposed.json" with { type: "json" };
import rejected from "./pilot-v3-citation-regressions.json" with { type: "json" };
import development from "./editorial-benchmark-v1.json" with { type: "json" };
import holdout from "./holdout-v1.json" with { type: "json" };
import prior from "./framework-v1-evaluation.json" with { type: "json" };

const first = createPilotPlan();
const proposed = createPhase3Plan();
const provenance = { model: manifest.config.model, createdAt: "2026-11-29T00:00:00Z" };
const sections = ["eligibility", "geography", "legal", "classification"];
const excerpts = request => JSON.parse(makePhase3Body(request, manifest.config).input[1].content).untrustedVacancyEvidence.excerpts;
const get = (plan, id) => plan.cases.find(row => row.request.input.id === id).request;

function convert(fixture) {
  const wire = structuredClone(fixture.originalWire);
  for (const key of sections) {
    delete wire[key].citations;
    wire[key].evidenceIds = fixture.reviewedEvidenceIds[key];
  }
  if (wire.eligibility.financialWork === "specialist") wire.eligibility.financialWork = "direct-finance";
  return wire;
}

for (const fixture of rejected) {
  test(`${fixture.id} replays its original citation rejection and resolves reviewed IDs offline`, () => {
    const request = get(first, fixture.id);
    assert.deepEqual(decodePilotProposal(request, fixture.originalWire, provenance),
      { outcome: "invalid-output", validationError: "citation-mismatch" });
    const wire = convert(fixture);
    const result = decodePhase3Proposal(request, wire, provenance);
    assert.equal(result.outcome, "validated", result.validationError);
    assert.deepEqual(result.modelOutput, wire);
    assert.equal(result.proposal.producer.promptVersion, PHASE3_PROMPT);
    assert.equal(result.publicationReadiness.decision, "not-ready");
    const index = new Map(excerpts(request).map(e => [e.id, e]));
    for (const section of sections) {
      assert.deepEqual(result.citations[section], wire[section].evidenceIds.map(id => {
        const { ref, text } = index.get(id);
        return { ref, quote: text };
      }));
    }
    if (fixture.id === "ACD-0089") {
      assert.equal(result.proposal.scopeRecommendation, "needs-review");
      assert.equal(result.proposal.result.kind, "unresolved");
    }
    if (fixture.id === "ACD-0018") {
      // The citation repair does not change the contested fund-finance classification.
      assert.equal(result.modelOutput.classification.jobFunction, "Finance Leadership");
    }
  });
}

const control = get(first, "DRAFT-e770d8631261");
const beltone = () => convert(rejected.find(row => row.id === control.input.id));

test("evidence IDs reject stale revisions, unknown IDs, duplicates and model-authored quote fields", () => {
  for (const [edit, expected] of [
    [wire => { wire.evidenceRevision = "stale"; }, "identity-or-revision-mismatch"],
    [wire => { wire.sourceRevision = "stale"; }, "identity-or-revision-mismatch"],
    [wire => { wire.classification.evidenceIds = ["duty:99"]; }, "unknown-evidence-id"],
    [wire => { wire.classification.evidenceIds = ["duty:1", "duty:1"]; }, "invalid-evidence-id-list"],
    [wire => { wire.classification.citations = []; }, "unexpected-fields"],
    [wire => { wire.geography.evidenceIds = ["summary"]; }, "missing-location-evidence-id"],
  ]) {
    const wire = beltone();
    edit(wire);
    assert.equal(decodePhase3Proposal(control, wire, provenance).validationError, expected);
  }
});

test("paragraph segmentation preserves the cited source bytes and bounds each excerpt", () => {
  const longDuty = "Évaluer des opérations et modéliser leurs flux. ".repeat(30).trim();
  const request = { ...control, input: { ...control.input, responsibilities: [longDuty] } };
  const ids = excerpts(request).filter(item => item.ref === "duty:1");
  assert.ok(ids.length >= 3);
  assert.ok(ids.every(item => item.text.length <= 480 && longDuty.includes(item.text)));
  const wire = beltone();
  for (const section of ["eligibility", "classification", "legal"]) wire[section].evidenceIds = [ids[1].id];
  const result = decodePhase3Proposal(request, wire, provenance);
  assert.deepEqual(result.citations.classification, [{ ref: "duty:1", quote: ids[1].text }]);
});

test("junior substantive support can qualify while incidental work and ambiguity have separate outcomes", () => {
  const wire = beltone();
  wire.eligibility.financialWork = "substantive-support";
  assert.equal(decodePhase3Proposal(control, wire, provenance).proposal.scopeRecommendation, "in-scope");
  wire.eligibility.financialWork = "unclear";
  assert.equal(decodePhase3Proposal(control, wire, provenance).proposal.scopeRecommendation, "needs-review");

  const negative = get(proposed, "EXT-AGL-10288");
  const resultWire = { ...wire, opportunityId: negative.input.id, sourceRevision: negative.sourceRevision,
    evidenceRevision: negative.evidenceRevision, uncertainty: ["missing-duties"],
    eligibility: { decision: "outside-future-scope", financialWork: "incidental-or-unrelated",
      reason: "Equipment maintenance dominates the role.", evidenceIds: ["duty:1", "duty:2"] },
    geography: { finding: "african-location", reason: "The role is in Angola.", evidenceIds: ["country"] },
    legal: { finding: "not-primary-legal", evidenceIds: [] },
    classification: { kind: "unresolved", areaId: null, subcategoryId: null, jobFunction: null,
      reason: "Maintenance work is outside the career registry.", evidenceIds: [] },
  };
  const result = decodePhase3Proposal(negative, resultWire, provenance);
  assert.equal(result.proposal.scopeRecommendation, "outside-future-scope");
  assert.deepEqual(result.modelOutput.uncertainty, ["missing-duties"]);
  resultWire.uncertainty.push("source-conflict");
  assert.equal(decodePhase3Proposal(negative, resultWire, provenance).proposal.scopeRecommendation, "needs-review");
  resultWire.eligibility.evidenceIds = [];
  assert.equal(decodePhase3Proposal(negative, resultWire, provenance).proposal.scopeRecommendation, "needs-review");
});

test("document contact alone keeps ordinary finance routing while legal findings and trusted flags force review", () => {
  const wire = beltone();
  wire.legal = { finding: "not-primary-legal", evidenceIds: ["duty:1"] };
  assert.equal(decodePhase3Proposal(control, wire, provenance).editorialReview.investmentLegalReview, false);
  assert.equal(decodePhase3Proposal({ ...control, investmentLegalReview: true }, wire, provenance).proposal.scopeRecommendation,
    "needs-review");
  for (const finding of ["possibly-investment-legal", "direct-investment-legal"]) {
    wire.legal.finding = finding;
    const result = decodePhase3Proposal(control, wire, provenance);
    assert.equal(result.editorialReview.investmentLegalReview, true);
    assert.equal(result.proposal.scopeRecommendation, "needs-review");
  }
});

function sourceIdentity(url) {
  const parsed = new URL(url);
  const jobId = [...parsed.searchParams].find(([key]) => key.toLowerCase() === "jobid")?.[1];
  const requisition = parsed.pathname.match(/\/requisition\/(\d+)/i)?.[1];
  const smartRecruitersId = parsed.pathname.match(/\/(\d{12,})-/)?.[1];
  if (smartRecruitersId || (jobId && parsed.hostname === "www.standardbank.com"))
    return "standard-bank:" + (smartRecruitersId ?? jobId);
  const path = parsed.pathname.replace(/\/$/, "").toLowerCase();
  return parsed.hostname + path + (jobId || requisition ? "#" + (jobId ?? requisition) : "");
}

test("proposed manifest is dry-run reproducible and fresh relative to the locked evaluation cohorts", () => {
  assert.deepEqual(proposed.manifest, manifest);
  assert.equal(manifest.maxRequests, 52);
  assert.ok(manifest.expectedMaximumReserveNanoUsd < manifest.maxSpendNanoUsd);
  const earlier = [...holdout.cases, ...development.cases].map(row => row.input);
  const earlierIds = new Set([...earlier.map(row => row.id), ...prior.provisionalChallenges.map(row => row.id)]);
  const earlierSources = new Set(earlier.filter(row => row.sourceUrl).map(row => sourceIdentity(row.sourceUrl)));
  for (const { input } of dataset.cases) {
    assert.ok(!earlierIds.has(input.id), input.id);
    assert.ok(!earlierSources.has(sourceIdentity(input.sourceUrl)), input.sourceUrl);
    const sameRole = earlier.find(row => row.company === input.company && row.title === input.title);
    assert.equal(sameRole, undefined, input.id);
  }
  assert.equal(new Set(dataset.cases.map(r => sourceIdentity(r.input.sourceUrl))).size, dataset.cases.length);
  assert.deepEqual([...new Set(dataset.cases.map(r => r.language))].sort(), ["en", "fr", "pt"]);
  for (const row of proposed.cases) {
    const body = JSON.parse(row.serialized);
    assert.equal(body.store, false);
    assert.ok(!Object.hasOwn(body, "tools"));
    const payload = JSON.parse(body.input[1].content);
    assert.deepEqual(Object.keys(payload), ["taxonomy", "jobFunctions", "untrustedVacancyEvidence"]);
    assert.ok(!Object.hasOwn(payload.untrustedVacancyEvidence, "sourceUrl"));
  }
});

test("mocked transport uses the existing proposal boundary and unchanged evidence reuses its identity", async () => {
  const item = first.cases.find(row => row.request.input.id === control.input.id);
  const events = [];
  let calls = 0;
  const plan = { ...proposed, cases: [{ ...item, serialized: JSON.stringify(makePhase3Body(control, manifest.config)) }] };
  const run = () => runModelEvaluation(plan, {
    apiKey: "mock-only",
    fetchImpl: async () => {
      calls++;
      return Response.json({ id: "mock", model: manifest.config.model, status: "completed",
        usage: { input_tokens: 900, output_tokens: 130 },
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(beltone()) }] }],
      });
    },
    journal: async event => { events.push(event); },
    decodeProposal: decodePhase3Proposal,
  });
  const pending = new Map();
  function getOrRequest(request) {
    const key = phase3InferenceKey(request, manifest.config);
    if (!pending.has(key)) pending.set(key, run());
    return pending.get(key);
  }
  const [summary, replay] = await Promise.all([getOrRequest(control), getOrRequest(structuredClone(control))]);
  assert.equal(summary, replay);
  const saved = new Map();
  const key = phase3InferenceKey(control, manifest.config);
  const proposal = summary.cases[0].proposal;
  // Mock the existing store shape, keeping the capture outside the shared proposal DTO.
  const store = { async saveProposal(input, token) {
    if (saved.has(token)) return { proposalId: token, disposition: "already-exists" };
    saved.set(token, input);
    return { proposalId: token, disposition: "created" };
  } };
  assert.equal(calls, 1);
  assert.equal(events[1].event, "attempt-start");
  assert.equal(proposal.contractVersion, "acd-v2/1");
  assert.equal(proposal.result.classification.status, "proposed");
  assert.equal(proposal.sourceRevision, control.sourceRevision);
  assert.equal((await store.saveProposal(proposal, key)).disposition, "created");
  assert.equal((await store.saveProposal(proposal, phase3InferenceKey(structuredClone(control), manifest.config))).disposition, "already-exists");
  assert.notEqual(key, phase3InferenceKey({ ...control, evidenceRevision: "next" }, manifest.config));
  assert.notEqual(key, phase3InferenceKey({ ...control, investmentLegalReview: true }, manifest.config));
});
