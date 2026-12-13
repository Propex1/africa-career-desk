import { createHash } from "node:crypto";
import {
  decodePhase3Proposal, makePhase3Body, phase3InferenceKey, PHASE3_MODEL, PHASE3_PROMPT,
} from "./classification-pilot-v3.ts";

export const CALIBRATION_REVIEW_PROMPT = "acd-classification/3.1.0-review";
export const CALIBRATION_REVIEW_VALIDATOR = "acd-proposal-validation/3.1.0-review";

const decisionGuidance = `
For a mixed role, first identify the decision that uses the work, the concrete deliverable, and who performs it. Separate the vacancy's own duties from qualifications, the employer's mandate, and other teams' duties. A junior analyst producing investment committee analysis or running financing models can qualify. Tracking budgets, grant spending or portfolio KPIs alone does not establish specialist finance. Absence of decision-bearing duties is a reason to review, even when administrative duties are available. An exclusion requires affirmative evidence about the primary duties or an explicitly non-African-only mandate.

Identify whose capital and whose decision are involved. Distinguish principal investing from transaction advice, capital mobilisation from grant delivery, independent underwriting from general research, and listed-company earnings disclosure from fund LP relations or general communications. If eligibility is supported and the uncertainty is only the exact subcategory, use no-precise-subcategory and leave the mapping unresolved. Keep cross-border roles with uncertain mandate and substantive or possibly substantive Investment Legal work on the applicable review path.

Select the duty IDs that establish the decisive work product. Use missing-duties when the retained duties cannot support a definite decision. In that case return needs-review, even if an incidental duty can be cited.`;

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
  return {
    ...result,
    uncertainty: restoredMissingDuties ? [...result.uncertainty, "missing-duties" as const] : result.uncertainty,
    editorialReview: restoredMissingDuties ? {
      ...result.editorialReview, reasons: [...result.editorialReview.reasons, "missing-duties"],
    } : result.editorialReview,
    proposal: {
      ...result.proposal,
      scopeRecommendation: restoredMissingDuties ? "needs-review" as const : result.proposal.scopeRecommendation,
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
