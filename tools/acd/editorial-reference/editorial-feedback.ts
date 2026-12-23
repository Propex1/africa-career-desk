import type { ProposedClassificationResult, ScopeRecommendation } from "../../../src/contracts/acd-v2.ts";
import type { EditorialProposalPacket, EditorialRoute } from "./editorial-routing.ts";

type Review = {
  id: string;
  proposal_id: string;
  actor_id: string;
  recorded_at: string;
  request: {
    caseId: string;
    proposalId: string;
    sourceRevision: string;
    evidenceRevision: string;
    recordRevision: string;
    action: "accept" | "reject" | "correct" | "request-evidence";
    eligibility: ScopeRecommendation;
    reason: string;
    legalReviewAcknowledged: boolean;
  };
  result: ProposedClassificationResult | null;
};
type EditorialHistory = {
  current: { decision_id: string | null; source_revision: string; evidence_revision: string } | null;
  proposals: readonly { id: string; source_revision: string; evidence_revision: string; envelope: EditorialProposalPacket }[];
  decisions: readonly Review[];
};
type RouteRecord = Pick<EditorialRoute, "caseId" | "proposalId" | "sourceRevision" | "evidenceRevision" |
  "recordRevision" | "outcome" | "reason"> & { policyVersion: string };

function label(result: ProposedClassificationResult | null) {
  if (result?.kind === "mapped") {
    const { areaId, subcategoryId, jobFunction } = result.classification;
    return { kind: "mapped" as const, areaId, subcategoryId, jobFunction };
  }
  if (result?.kind === "unresolved") return { kind: "unresolved" as const };
  return null;
}

/** Read only through the authenticated editorial API. The owner actor is a trusted server setting. */
export async function collectOwnerFeedback({
  caseId, ownerActorId, inspect, routes = [],
}: {
  caseId: string;
  ownerActorId: string;
  inspect: (caseId: string) => Promise<EditorialHistory | null>;
  routes?: readonly RouteRecord[];
}) {
  if (!ownerActorId.trim()) throw new Error("Configure the authenticated owner actor");
  const history = await inspect(caseId);
  if (!history) return [];
  const proposals = new Map(history.proposals.map(row => [row.id, row]));
  return history.decisions.filter(decision => decision.actor_id === ownerActorId).map(decision => {
    const review = decision.request;
    const stored = proposals.get(decision.proposal_id);
    if (!stored || review.caseId !== caseId || review.proposalId !== stored.id ||
        stored.envelope.proposal.opportunityId !== caseId || stored.envelope.proposal.sourceRevision !== review.sourceRevision ||
        stored.source_revision !== review.sourceRevision || stored.evidence_revision !== review.evidenceRevision ||
        stored.envelope.evidenceRevision !== review.evidenceRevision) {
      throw new Error("Owner decision cannot be joined to its exact proposal revision");
    }
    const proposal = stored.envelope.proposal;
    const matchingRoutes = routes.filter(route => route.caseId === caseId && route.proposalId === stored.id &&
      route.sourceRevision === review.sourceRevision && route.evidenceRevision === review.evidenceRevision &&
      route.recordRevision === review.recordRevision);
    const distinctRoutes = new Set(matchingRoutes.map(route => JSON.stringify([route.policyVersion, route.outcome, route.reason])));
    // Multiple versions or outcomes require an explicit record choice.
    const routing = distinctRoutes.size === 1 ? matchingRoutes[0] : null;
    const current = history.current;
    const currentLabel = current?.decision_id === decision.id && current.source_revision === review.sourceRevision &&
      current.evidence_revision === review.evidenceRevision;
    const needsEvidence = review.action === "request-evidence";
    return {
      caseId, sourceRevision: review.sourceRevision, evidenceRevision: review.evidenceRevision, recordRevision: review.recordRevision,
      decisionId: decision.id, proposalId: stored.id, reviewerActorId: decision.actor_id, reviewedAt: decision.recorded_at,
      status: currentLabel ? (needsEvidence || review.eligibility === "needs-review" ? "unresolved" : "candidate") : "superseded",
      original: {
        eligibility: proposal.scopeRecommendation, classification: label(proposal.result), scopeReason: proposal.scopeReason,
        classificationReason: proposal.result.kind === "mapped" ? proposal.result.classification.rationale : proposal.result.reason,
        model: proposal.producer.model ?? null, promptVersion: proposal.producer.promptVersion ?? null,
        taxonomyVersion: proposal.taxonomyVersion, routing,
      },
      evidence: proposal.evidence, citations: stored.envelope.citations,
      final: {
        action: review.action, eligibility: review.eligibility, classification: label(decision.result),
        reason: review.reason, legalReviewAcknowledged: review.legalReviewAcknowledged,
      },
    };
  });
}

type Feedback = Awaited<ReturnType<typeof collectOwnerFeedback>>[number];

/** An explicit selection is required before owner feedback becomes a regression expectation. */
export function prepareEditorialRegressions(feedback: readonly Feedback[], selectedDecisionIds: readonly string[]) {
  const byId = new Map(feedback.map(row => [row.decisionId, row]));
  return [...new Set(selectedDecisionIds)].map(id => {
    const row = byId.get(id);
    if (!row || row.status === "superseded" || row.final.action === "request-evidence") {
      throw new Error("Select a current owner decision with an editorial expectation");
    }
    return {
      caseId: row.caseId, sourceRevision: row.sourceRevision, evidenceRevision: row.evidenceRevision, decisionId: id,
      expected: { eligibility: row.final.eligibility, classification: row.final.classification },
    };
  });
}

export function compareEditorialRegression(
  fixture: ReturnType<typeof prepareEditorialRegressions>[number],
  candidate: { caseId: string; sourceRevision: string; evidenceRevision: string;
    eligibility: ScopeRecommendation; classification: ProposedClassificationResult | null },
) {
  if (fixture.caseId !== candidate.caseId || fixture.sourceRevision !== candidate.sourceRevision ||
      fixture.evidenceRevision !== candidate.evidenceRevision) throw new Error("Regression evidence revision differs");
  const expected = fixture.expected.classification;
  const actual = label(candidate.classification);
  return {
    eligibility: fixture.expected.eligibility === candidate.eligibility,
    mapping: expected === null ? null : expected.kind === "unresolved" ? actual?.kind === "unresolved" :
      actual?.kind === "mapped" && expected.areaId === actual.areaId &&
      expected.subcategoryId === actual.subcategoryId && expected.jobFunction === actual.jobFunction,
  };
}

type ReviewedSample = {
  caseId: string;
  sourceRevision: string;
  evidenceRevision: string;
  recordRevision: string;
  recommendation: EditorialRoute["outcome"];
  ownerEligibility?: ScopeRecommendation;
  /** Actual elapsed handling time if measured by the reviewer. */
  editorMinutes?: number;
};

export function summarizeEditorialSample(rows: readonly ReviewedSample[]) {
  const unique = new Set(rows.map(row => JSON.stringify([row.caseId, row.sourceRevision, row.evidenceRevision, row.recordRevision])));
  if (unique.size !== rows.length) throw new Error("Sample each vacancy revision once");
  const recommended = { include: 0, exclude: 0, review: 0, skip: 0 };
  let reviewedIncludes = 0;
  let reviewedExcludes = 0;
  let falseInclusions = 0;
  let falseExclusions = 0;
  let ownerUncertain = 0;
  let measuredReviews = 0;
  let editorMinutes = 0;
  for (const row of rows) {
    recommended[row.recommendation]++;
    if (row.ownerEligibility === "needs-review") ownerUncertain++;
    else if (row.ownerEligibility && row.recommendation === "include") {
      reviewedIncludes++;
      if (row.ownerEligibility === "outside-future-scope") falseInclusions++;
    } else if (row.ownerEligibility && row.recommendation === "exclude") {
      reviewedExcludes++;
      if (row.ownerEligibility === "in-scope") falseExclusions++;
    }
    if (row.editorMinutes !== undefined) {
      if (!Number.isFinite(row.editorMinutes) || row.editorMinutes < 0) throw new Error("Invalid measured review time");
      measuredReviews++;
      editorMinutes += row.editorMinutes;
    }
  }
  const applicable = rows.length - recommended.skip;
  return {
    total: rows.length, recommended, recommendationCoverage: applicable ? (recommended.include + recommended.exclude) / applicable : null,
    reviewedIncludes, falseInclusions, reviewedExcludes, falseExclusions, ownerUncertain,
    measuredReviews, editorMinutes: measuredReviews ? editorMinutes : null,
  };
}
