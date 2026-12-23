import assert from "node:assert/strict";
import { test } from "node:test";
import { recommendEditorialRoute } from "./editorial-routing.ts";
import {
  collectOwnerFeedback, compareEditorialRegression, prepareEditorialRegressions, summarizeEditorialSample,
} from "./editorial-feedback.ts";

const duty = { ref: "duty:1", quote: "Analyse borrower cash flows for private lending." };
const kenya = { ref: "country", quote: "Kenya" };
function fixture() {
  const sourceUrl = "https://example.invalid/requisition/123";
  const applyUrl = sourceUrl + "/apply";
  const proposal = {
    contractVersion: "acd-v2/1", taxonomyVersion: "2026-11-28", opportunityId: "mock-job", sourceRevision: "source-1",
    evidence: { summary: "", aboutRole: "", responsibilities: [duty.quote], requirements: [] },
    result: { kind: "mapped", classification: {
      areaId: "private-markets", subcategoryId: "private-credit", jobFunction: "Risk & Underwriting", sourceUrl,
      rationale: "Credit cash-flow analysis appears in the duties.",
    } },
    scopeRecommendation: "in-scope", scopeReason: "Specialist finance duties.", producer: {
      actorId: "producer", model: "gpt-5.4-mini-2026-03-17", promptVersion: "acd-classification/3.0.0-pilot",
    },
  };
  return {
    caseId: "mock-job", sourceRevision: "source-1", evidenceRevision: "ev-1", recordRevision: "record-1",
    boardSection: "Jobs", sourceUrl, applyUrl, identity: "confirmed",
    excerpts: { "duty:1": duty.quote, country: "Kenya" }, africa: { basis: "african-location", citation: kenya },
    conflictingEvidence: false, conflictingProposals: false, investmentLegalReview: false, now: "2026-11-30T12:00:00Z",
    verification: { sourceUrl, sourceRevision: "source-1", recordRevision: "record-1", authority: "official_ats",
      availability: "active", checkedAt: "2026-11-30T11:00:00Z", verifiedApplyUrl: applyUrl },
    storedProposal: { id: "proposal-1", envelope: {
      proposal, evidenceRevision: "ev-1", investmentLegalReview: false,
      citations: { eligibility: [duty], geography: [kenya], legal: [], classification: [duty] },
    } },
  };
}

test("verified substantive work can include without a precise mapping and cannot publish", () => {
  const packet = fixture();
  const mapped = recommendEditorialRoute(packet);
  assert.equal(mapped.outcome, "include");
  assert.equal(mapped.publicationReadiness, "requires-separate-approval");
  packet.storedProposal.envelope.proposal.result = { kind: "unresolved", reason: "Several possible activity areas." };
  const unresolved = recommendEditorialRoute(packet);
  assert.equal(unresolved.outcome, "include");
  assert.equal(unresolved.eligibility, "in-scope");
  assert.equal(unresolved.classification.kind, "unresolved");
  assert.equal(unresolved.publicationReadiness, "held");
});

test("source and lifecycle checks hold application changes and stale or inaccessible records", () => {
  for (const edit of [
    packet => { packet.verification.verifiedApplyUrl += "/other"; },
    packet => { packet.now = "2026-12-02T00:00:00Z"; },
    packet => { packet.recordRevision = "changed-after-check"; },
    packet => { packet.verification.availability = "uncertain"; },
    packet => { packet.identity = "ambiguous"; },
  ]) {
    const packet = fixture();
    edit(packet);
    assert.equal(recommendEditorialRoute(packet).outcome, "review");
  }
  for (const status of ["closed", "expired"]) {
    const packet = fixture();
    packet.verification.availability = status;
    const decision = recommendEditorialRoute(packet);
    assert.equal(decision.outcome, "skip");
    assert.equal(decision.eligibility, "in-scope");
    assert.equal(decision.publicationReadiness, "held");
  }
  assert.equal(recommendEditorialRoute({ ...fixture(), identity: "duplicate" }).outcome, "skip");
});

test("invalid taxonomy, missing duty or geography evidence, conflicts and legal flags require review", () => {
  for (const edit of [
    packet => { packet.storedProposal.envelope.proposal.result.classification.subcategoryId = "corporate-ma"; },
    packet => { packet.storedProposal.envelope.citations.eligibility = [{ ...duty, quote: "Invented credit work." }]; },
    packet => { packet.storedProposal.envelope.citations.eligibility = [kenya]; },
    packet => { delete packet.africa; },
    packet => { packet.africa = { basis: "african-mandate", citation: kenya }; },
    packet => { packet.evidenceRevision = "new"; },
    packet => { packet.conflictingEvidence = true; },
    packet => { packet.conflictingProposals = true; },
    packet => { packet.investmentLegalReview = true; },
    packet => { packet.storedProposal.envelope.proposal.result.classification.jobFunction = "Investment Legal"; },
  ]) {
    const packet = fixture();
    edit(packet);
    assert.equal(recommendEditorialRoute(packet).outcome, "review");
  }
});

test("exclusion requires an affirmative independent basis and never follows solely from a foreign address", () => {
  const packet = fixture();
  const { proposal, citations } = packet.storedProposal.envelope;
  const operations = { ref: "duty:1", quote: "Maintain equipment and schedule warehouse staff." };
  proposal.scopeRecommendation = "outside-future-scope";
  proposal.result = { kind: "unresolved", reason: "Equipment operations." };
  citations.eligibility = [operations];
  citations.classification = [];
  packet.excerpts["duty:1"] = operations.quote;
  assert.equal(recommendEditorialRoute(packet).outcome, "review");
  packet.exclusion = { basis: "explicit-non-africa-only", citation: kenya };
  assert.equal(recommendEditorialRoute(packet).outcome, "review");
  packet.exclusion = { basis: "incidental-or-unrelated", citation: operations };
  assert.equal(recommendEditorialRoute(packet).outcome, "exclude");
  proposal.scopeRecommendation = "in-scope";
  assert.equal(recommendEditorialRoute(packet).reason, "conflicting-eligibility-evidence");
  proposal.scopeRecommendation = "outside-future-scope";
  packet.excerpts.aboutRole = "Covers EU borrowers exclusively.";
  packet.exclusion = { basis: "explicit-non-africa-only", citation: { ref: "aboutRole", quote: packet.excerpts.aboutRole } };
  assert.equal(recommendEditorialRoute(packet).reason, "conflicting-eligibility-evidence");
  delete packet.africa;
  assert.equal(recommendEditorialRoute(packet).outcome, "exclude");
});

test("feedback preserves the decision chain, exact evidence and only selected owner regression labels", async () => {
  const input = fixture();
  const route = recommendEditorialRoute(input);
  const row = input.storedProposal;
  const proposal = { ...row, source_revision: input.sourceRevision, evidence_revision: input.evidenceRevision };
  const decision = {
    id: "decision-1", proposal_id: row.id, actor_id: "owner", recorded_at: input.now,
    request: { caseId: input.caseId, proposalId: row.id, sourceRevision: input.sourceRevision,
      evidenceRevision: input.evidenceRevision, recordRevision: input.recordRevision,
      action: "correct", eligibility: "in-scope", reason: "Originates funding.", legalReviewAcknowledged: false },
    result: structuredClone(row.envelope.proposal.result),
  };
  decision.result.classification.jobFunction = "Financing & Origination";
  const history = {
    current: { decision_id: decision.id, source_revision: input.sourceRevision, evidence_revision: input.evidenceRevision },
    proposals: [proposal],
    decisions: [{ ...decision, id: "old" }, { ...decision, id: "other", actor_id: "not-owner" }, decision],
  };
  const options = { caseId: input.caseId, ownerActorId: "owner", inspect: async () => history, routes: [route, route] };
  const records = await collectOwnerFeedback(options);
  assert.deepEqual(records.map(r => r.status), ["superseded", "candidate"]);
  assert.equal(records[1].original.routing.policyVersion, route.policyVersion);
  assert.equal(records[1].original.classification.jobFunction, "Risk & Underwriting");
  assert.equal(records[1].final.classification.jobFunction, "Financing & Origination");
  assert.deepEqual(records[1].evidence.responsibilities, [duty.quote]);
  assert.throws(() => prepareEditorialRegressions(records, ["old"]), /current owner/);
  const [regression] = prepareEditorialRegressions(records, [decision.id]);
  const subject = { caseId: input.caseId, sourceRevision: input.sourceRevision, evidenceRevision: input.evidenceRevision,
    eligibility: "in-scope", classification: row.envelope.proposal.result };
  assert.deepEqual(compareEditorialRegression(regression, subject), { eligibility: true, mapping: false });
  assert.deepEqual(compareEditorialRegression(regression, { ...subject, classification: decision.result }),
    { eligibility: true, mapping: true });
  assert.throws(() => compareEditorialRegression(regression, { ...subject, evidenceRevision: "new" }), /revision differs/);
  decision.request.action = "request-evidence";
  const request = await collectOwnerFeedback(options);
  assert.equal(request.at(-1).status, "unresolved");
  assert.throws(() => prepareEditorialRegressions(request, [decision.id]), /current owner/);
  history.proposals = [];
  await assert.rejects(collectOwnerFeedback(options), /exact proposal revision/);
});

test("audit metrics use human-reviewed denominators and measured review time", () => {
  const sample = (caseId, recommendation, ownerEligibility, editorMinutes) => ({
    caseId, sourceRevision: "s", evidenceRevision: "e", recordRevision: "r",
    recommendation, ownerEligibility, editorMinutes,
  });
  const result = summarizeEditorialSample([
    sample("a", "include", "outside-future-scope", 3), sample("b", "exclude", "in-scope", 2),
    sample("c", "exclude"), sample("d", "include", "needs-review", 8), sample("e", "review"), sample("f", "skip"),
  ]);
  assert.deepEqual(result, { total: 6, recommended: { include: 2, exclude: 2, review: 1, skip: 1 },
    recommendationCoverage: 0.8, reviewedIncludes: 1, falseInclusions: 1, reviewedExcludes: 1,
    falseExclusions: 1, ownerUncertain: 1, measuredReviews: 3, editorMinutes: 13 });
});
