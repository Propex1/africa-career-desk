import { createHash } from "node:crypto";
import {
  decodePhase3Proposal, makePhase3Body, phase3InferenceKey, PHASE3_MODEL, PHASE3_PROMPT,
} from "./classification-pilot-v3.ts";

export const CALIBRATION_REVIEW_PROMPT = "acd-classification/3.2.0-review";
export const CALIBRATION_REVIEW_VALIDATOR = "acd-proposal-validation/3.2.0-review";

const decisionGuidance = `
For a mixed role, first identify the decision that uses the work, the concrete deliverable, and who performs it. Separate the vacancy's own duties from qualifications, the employer's mandate, and other teams' duties. A junior analyst producing investment committee analysis or running financing models can qualify. Tracking budgets, grant spending or portfolio KPIs alone does not establish specialist finance. Absence of decision-bearing duties is a reason to review, even when administrative duties are available. An exclusion requires affirmative evidence about the primary duties or an explicitly non-African-only mandate.

Identify whose capital and whose decision are involved. Distinguish principal investing from transaction advice, capital mobilisation from grant delivery, independent underwriting from general research, and listed-company earnings disclosure from fund LP relations or general communications. If eligibility is supported and the uncertainty is only the exact subcategory, use no-precise-subcategory and leave the mapping unresolved. Keep cross-border roles with uncertain mandate and substantive or possibly substantive Investment Legal work on the applicable review path.

Read across the retained duties before deciding a mixed sales or coverage role. Corporate client origination anchored to lending or financing can support Corporate Banking. Institutional client coverage anchored to designing, selling or executing markets solutions can support Institutional Sales & Trading, with Institutional Sales as the function when client coverage is primary. Use Trading when pricing and executing trades or managing positions is the primary work. Cross-selling, account targets and market insights can accompany each of these mandates. Cite the duty that establishes the actual financing or markets work. Client relationships, commercial pipeline and product awareness alone are insufficient. When the available duties point in both directions and the primary work is unclear, use ambiguous-primary-duty and needs-review.

Distinguish the thing being managed and the use of its numbers. Logistics account portfolios, digital product portfolios, customer adoption, tender costing, and product revenue or margin tracking establish commercial or operational work when they drive sales, delivery or product performance. For strategic finance or FP&A, look for responsibility for financial forecasts, scenarios or investment appraisals that drive material funding, capital or operating resource decisions. A formal credit recommendation, covenant review or stress test used in a credit or capital decision can support Risk & Underwriting. Applying standard customer onboarding checks or coordinating another team's credit work does not establish that mandate. Keep an evidenced finance remit unresolved if the registry has no precise child for its breadth.

Select the duty IDs that establish the decisive work product. Use missing-duties when the retained duties cannot support a definite decision. In that case return needs-review, even if an incidental duty can be cited.`;

const financingExecution = /\b(?:structur(?:e|es|ing)|underwrit(?:e|es|ing)|negotiat(?:e|es|ing)|execut(?:e|es|ing))\b[^.!?;]{0,65}\b(?:structured financings?|credit facilit(?:y|ies)|(?:debt|loan) syndications?|financing (?:deals?|transactions?))\b/i;
const clientOrigination = /\b(?:originat(?:e|es|ing)|sourc(?:e|es|ing))\b[^.!?;]{0,100}\b(?:flow business|client financing|deals?|transactions?|business opportunities)\b/i;
const marketsDistribution = /\b(?:sell(?:s|ing)?|distribut(?:e|es|ing))\b[^.!?;]{0,70}\b(?:asset class(?:es)?|capital markets products?|(?:fx|rates) products?)\b/i;
const institutionalMandate = /\b(?:global markets solutions|institutional clients?|wholesale client(?:s| segment)|markets sales|corporate (?:credit|lending)|investment banking|banking transactors?)\b/i;

// These signals make an incidental-work exclusion unsafe. A human or a revised
// proposal still needs to establish the primary work and confirm the mandate.
export function conflictingFinanceDuty(responsibilities: readonly string[]): number | undefined {
  const financing = responsibilities.findIndex(duty => financingExecution.test(duty));
  if (financing >= 0) return financing + 1;
  if (!responsibilities.some(duty => institutionalMandate.test(duty))) return;
  const institutional = responsibilities.findIndex(duty => clientOrigination.test(duty) || marketsDistribution.test(duty));
  if (institutional >= 0) return institutional + 1;
}

function makeReviewBody(...args: Parameters<typeof makePhase3Body>) {
  const body = makePhase3Body(...args);
  return {
    ...body,
    input: [{ role: "developer", content: body.input[0].content.replace(PHASE3_PROMPT, CALIBRATION_REVIEW_PROMPT) + decisionGuidance },
      body.input[1]],
  };
}

function reviewInferenceKey(...args: Parameters<typeof phase3InferenceKey>) {
  return createHash("sha256").update(JSON.stringify({
    baseline: phase3InferenceKey(...args),
    prompt: CALIBRATION_REVIEW_PROMPT,
    validator: CALIBRATION_REVIEW_VALIDATOR,
    body: makeReviewBody(...args),
  })).digest("hex");
}

function decodeReviewProposal(...args: Parameters<typeof decodePhase3Proposal>) {
  const result = decodePhase3Proposal(...args);
  if (result.outcome !== "validated") return result;

  // Some retained duties can be real yet insufficient to exclude the vacancy.
  // Restore the model's evidence warning when the legacy pilot suppresses it.
  const restoredMissingDuties = Array.isArray(result.modelOutput.uncertainty) &&
    result.modelOutput.uncertainty.includes("missing-duties") && !result.uncertainty.includes("missing-duties");
  const geography = result.modelOutput.geography;
  const explicitNonAfrica = !!geography && typeof geography === "object" && "finding" in geography &&
    geography.finding === "explicit-non-africa-only" && result.citations.geography.some(({ ref }) =>
      ref === "summary" || ref === "aboutRole" || ref.startsWith("duty:"));
  const conflictingDuty = result.proposal.scopeRecommendation === "outside-future-scope" && !explicitNonAfrica
    ? conflictingFinanceDuty(args[0].input.responsibilities) : undefined;
  const holdReason = restoredMissingDuties ? "missing-duties" : conflictingDuty ? "ambiguous-primary-duty" : undefined;
  return {
    ...result,
    uncertainty: holdReason ? [...new Set([...result.uncertainty, holdReason])] : result.uncertainty,
    editorialReview: holdReason ? {
      ...result.editorialReview, reasons: [...new Set([...result.editorialReview.reasons, holdReason])],
    } : result.editorialReview,
    proposal: {
      ...result.proposal,
      scopeRecommendation: holdReason ? "needs-review" as const : result.proposal.scopeRecommendation,
      scopeReason: restoredMissingDuties ? "The retained duties do not establish the primary work well enough to exclude this vacancy."
        : conflictingDuty ? `Retained duty ${conflictingDuty} signals possible financing or institutional markets work. Confirm the primary mandate before excluding this vacancy.`
        : result.proposal.scopeReason,
      producer: { ...result.proposal.producer, promptVersion: CALIBRATION_REVIEW_PROMPT },
    },
  };
}

/** Opt in through the existing Agent A adapter for a bounded shadow evaluation. */
export const calibrationReviewDecoder = {
  PHASE3_MODEL,
  makePhase3Body: makeReviewBody,
  phase3InferenceKey: reviewInferenceKey,
  decodePhase3Proposal: decodeReviewProposal,
};
