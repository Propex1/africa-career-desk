import { createHash } from "node:crypto";
import {
  decodePhase3Proposal, makePhase3Body, phase3InferenceKey, PHASE3_MODEL, PHASE3_PROMPT,
} from "./classification-pilot-v3.ts";
import { africaRelevance, normalizeEvidence } from "./framework-v11.ts";

export const CALIBRATION_REVIEW_PROMPT = "acd-classification/3.2.0-review";
export const CALIBRATION_REVIEW_VALIDATOR = "acd-proposal-validation/3.2.0-review";
const followupPrompt = "acd-classification/3.3.0-review";
const followupValidator = "acd-proposal-validation/3.3.0-review";

const decisionGuidance = `
For a mixed role, first identify the decision that uses the work, the concrete deliverable, and who performs it. Separate the vacancy's own duties from qualifications, the employer's mandate, and other teams' duties. A junior analyst producing investment committee analysis or running financing models can qualify. Tracking budgets, grant spending or portfolio KPIs alone does not establish specialist finance. Absence of decision-bearing duties is a reason to review, even when administrative duties are available. An exclusion requires affirmative evidence about the primary duties or an explicitly non-African-only mandate.

Identify whose capital and whose decision are involved. Distinguish principal investing from transaction advice, capital mobilisation from grant delivery, independent underwriting from general research, and listed-company earnings disclosure from fund LP relations or general communications. If eligibility is supported and the uncertainty is only the exact subcategory, use no-precise-subcategory and leave the mapping unresolved. Keep cross-border roles with uncertain mandate and substantive or possibly substantive Investment Legal work on the applicable review path.

Read across the retained duties before deciding a mixed sales or coverage role. Corporate client origination anchored to lending or financing can support Corporate Banking. Institutional client coverage anchored to designing, selling or executing markets solutions can support Institutional Sales & Trading, with Institutional Sales as the function when client coverage is primary. Use Trading when pricing and executing trades or managing positions is the primary work. Cross-selling, account targets and market insights can accompany each of these mandates. Cite the duty that establishes the actual financing or markets work. Client relationships, commercial pipeline and product awareness alone are insufficient. When the available duties point in both directions and the primary work is unclear, use ambiguous-primary-duty and needs-review.

Distinguish the thing being managed and the use of its numbers. Logistics account portfolios, digital product portfolios, customer adoption, tender costing, and product revenue or margin tracking establish commercial or operational work when they drive sales, delivery or product performance. For strategic finance or FP&A, look for responsibility for financial forecasts, scenarios or investment appraisals that drive material funding, capital or operating resource decisions. A formal credit recommendation, covenant review or stress test used in a credit or capital decision can support Risk & Underwriting. Applying standard customer onboarding checks or coordinating another team's credit work does not establish that mandate. Keep an evidenced finance remit unresolved if the registry has no precise child for its breadth.

Select the duty IDs that establish the decisive work product. Use missing-duties when the retained duties cannot support a definite decision. In that case return needs-review, even if an incidental duty can be cited.`;

const followupGuidance = `
For this profile, apply these scope decisions before mapping. Assess both the role's finance work and its African location or mandate. Either a clearly unrelated primary remit or an affirmative non-African-only remit is independently sufficient for an exclusion. Do not require an African finding to exclude a clear non-finance role. Set missing-duties only when primary work cannot be determined from the retained evidence. Duties that establish scheduling, events, HR systems and workforce budgets, general consulting delivery or corporate secretariat administration can affirmatively establish a non-finance primary remit. Finance-adjacent vocabulary or the absence of specialist duties is not by itself an evidence gap. Keep review if the supplied material is genuinely fragmentary or leaves a material competing finance mandate.

Use african-location with a country or locationDisplay evidence ID. When an explicit job base or team assignment appears only in aboutRole or a duty, use african-mandate with that exact evidence ID. A title, employer footprint, travel, or candidate preferences alone never establish the role's geography. A role assigned to a fund expressly dedicated to investments in a named non-African market can be outside scope on that mandate, even without the word only. An international role with documented work on African investments can qualify.

If both scope tests are met, return in-scope even if the mapping is unresolved. Choose the closest approved area, child and function supported by the dominant evidenced work. If two children are supported, prefer the more representative child and explain the distinction. Use no-precise-subcategory only when a valid tuple cannot be supported. Corporate finance directors who lead a finance function and own allocation map to Finance Leadership within FP&A & Finance Leadership. Product heads with their own operating P&L and workforce budget owners do not thereby perform specialist finance. Development project capital mobilisation and blended finance advisory fit Advisory & Capital Mobilisation when the work is funding development mandates. Use Capital Markets for evidenced issuance, placement or comparable market execution, not a team title alone. Origination or structuring for external clients is distinct from principal investing. Portfolio governance can qualify when the role materially appraises, executes or protects investments through the stated work product. Meeting calendars, filings and coordination with counsel alone are general governance. Preserve mandatory Investment Legal, material evidence conflicts and consequential unresolved primary remit for review.`;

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

type ReviewArgs = Parameters<typeof decodePhase3Proposal>;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function roleShowsAfricanAssignment({ ref, quote }: { ref: string; quote: string }) {
  if (ref !== "aboutRole" && !ref.startsWith("duty:")) return false;
  const text = normalizeEvidence(quote);
  const assignedTeam = /\b(?:join|be assigned to) (?:the |our )?(?:(?:west|east|north|central|southern|sub-saharan) )?africa(?:n)?(?: [a-z-]+){0,3} (?:team|practice)\b/;
  if (assignedTeam.test(text) && !/\b(?:not|no|never|outside|except)\b/.test(text)) return true;
  const based = text.match(/\b(?:(?:this|the) (?:role|position) (?:is|will be)|you will be) (?:based|located) in ([a-z' -]+)(?:[.,;(]|$)/);
  const location = based?.[1].trim();
  return !!location && !/\b(?:and|or|excluding|outside|serving|with|supporting|for|except)\b/.test(location) &&
    africaRelevance({ id: "", company: "", summary: "", aboutRole: "", sourceUrl: "", requirements: [],
      locationDisplay: location, responsibilities: [] }) === "evidenced";
}

function validateFollowup([request, raw, provenance]: ReviewArgs) {
  let result = decodePhase3Proposal(request, raw, provenance);
  if (!record(raw)) return result;
  let wire = raw;
  const geography = raw.geography;
  // The legacy validator can resolve role evidence through its mandate path.
  // Accept that same citation only when it expressly locates or assigns the role.
  if (result.outcome === "invalid-output" && result.validationError === "missing-location-evidence-id" && record(geography)) {
    const amended = { ...raw, geography: { ...geography, finding: "african-mandate" } };
    const validated = decodePhase3Proposal(request, amended, provenance);
    if (validated.outcome !== "validated" || !validated.citations.geography.some(roleShowsAfricanAssignment)) return result;
    wire = amended;
    result = validated;
  }
  const eligibility = raw.eligibility;
  const uncertainty = raw.uncertainty;
  const mappingOnly = result.outcome === "validated" && record(eligibility) && eligibility.decision === "needs-review" &&
    record(raw.classification) && raw.classification.kind === "unresolved" &&
    Array.isArray(uncertainty) && uncertainty.length === 1 && uncertainty[0] === "no-precise-subcategory";
  if (mappingOnly) {
    const supported = decodePhase3Proposal(request, { ...wire, eligibility: { ...eligibility, decision: "in-scope" } }, provenance);
    if (supported.outcome === "validated" && supported.proposal.scopeRecommendation === "in-scope") result = supported;
  }
  return result.outcome === "validated" ? { ...result, modelOutput: raw } : result;
}

function finishReview(result: ReturnType<typeof decodePhase3Proposal>, args: ReviewArgs, promptVersion: string) {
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
      producer: { ...result.proposal.producer, promptVersion },
    },
  };
}

/** Opt in through the existing Agent A adapter for a bounded shadow evaluation. */
export const calibrationReviewDecoder = {
  PHASE3_MODEL,
  promptVersion: CALIBRATION_REVIEW_PROMPT,
  validatorVersion: CALIBRATION_REVIEW_VALIDATOR,
  makePhase3Body: makeReviewBody,
  phase3InferenceKey: reviewInferenceKey,
  decodePhase3Proposal: (...args: ReviewArgs) => finishReview(decodePhase3Proposal(...args), args, CALIBRATION_REVIEW_PROMPT),
};

function makeFollowupBody(...args: Parameters<typeof makePhase3Body>) {
  const review = makeReviewBody(...args);
  const content = review.input[0].content.replace(CALIBRATION_REVIEW_PROMPT, followupPrompt)
    .replace("Absence of decision-bearing duties is a reason to review, even when administrative duties are available. ", "")
    .replace("If eligibility is supported and the uncertainty is only the exact subcategory, use no-precise-subcategory and leave the mapping unresolved. ", "");
  return { ...review, input: [
    { ...review.input[0], content: content + followupGuidance },
    review.input[1],
  ] };
}

/** Separate candidate manifest. The first live evaluation still uses the calibrated 3.2 profile. */
export const liveAuditReviewDecoder = {
  PHASE3_MODEL,
  promptVersion: followupPrompt,
  validatorVersion: followupValidator,
  makePhase3Body: makeFollowupBody,
  phase3InferenceKey(...args: Parameters<typeof phase3InferenceKey>) {
    return createHash("sha256").update(JSON.stringify({ baseline: reviewInferenceKey(...args),
      prompt: followupPrompt, validator: followupValidator, body: makeFollowupBody(...args) })).digest("hex");
  },
  decodePhase3Proposal: (...args: ReviewArgs) => finishReview(validateFollowup(args), args, followupPrompt),
};

const autonomousPrompt = "acd-classification/3.4.0-review";
const autonomousValidator = "acd-proposal-validation/3.4.0-review";
const exclusionGuidance = "For an outside-future-scope eligibility decision, set classification to unresolved, with null areaId, subcategoryId and jobFunction, and no classification evidence IDs. Explain the exclusion in eligibility. Financial duties can be genuine while the vacancy is outside geographic scope. Never invent an African remit or a taxonomy hint to complete an exclusion.";
const nonAfricanTeam = /\b(?:join|assigned to) (?:the |our )?(?:asia[ -]pacific|apac|european|balkans)(?: [a-z-]+){0,3} (?:practice|team|desk)\b/;
const nonAfricanMandate = /\b(?:dedicated to|limited to|focused solely on)\b[^.!?;]{0,90}\b(?:european (?:markets|smes|investments|portfolio companies)|europe|asia[ -]pacific|the balkans|united states|canada)\b/;
const roleRef = (ref: string) => ref === "summary" || ref === "aboutRole" || ref.startsWith("duty:");

function supportedNonAfricanMandate(request: ReviewArgs[0], citations: readonly { ref: string; quote: string }[]) {
  if (africaRelevance(request.input) === "evidenced") return false;
  return citations.some(({ ref, quote }) => {
    if (!roleRef(ref)) return false;
    const wording = normalizeEvidence(quote);
    return nonAfricanTeam.test(wording) || nonAfricanMandate.test(wording) ||
      africaRelevance({ ...request.input, summary: quote, aboutRole: "", responsibilities: [],
        country: undefined, locationDisplay: undefined, region: undefined }) === "explicitly-non-africa";
  });
}

function decodeAutonomousProposal(...args: ReviewArgs) {
  const [request, raw, provenance] = args;
  const decoded = validateFollowup(args);
  if (decoded.outcome === "validated" || !record(raw) || !record(raw.eligibility) || !record(raw.classification) ||
      raw.eligibility.decision !== "outside-future-scope" ||
      !["outside-scope-with-mapping", "missing-location-evidence-id"].includes(decoded.validationError)) {
    return finishReview(decoded, args, autonomousPrompt);
  }
  // Validate the original taxonomy, provenance and every citation first.
  // A review probe also retains a legal flag carried only by the proposed function.
  const probe = validateFollowup([request, { ...raw, eligibility: { ...raw.eligibility, decision: "needs-review" } }, provenance]);
  if (probe.outcome !== "validated") return probe;
  const normalized = { ...raw, classification: { kind: "unresolved", areaId: null, subcategoryId: null, jobFunction: null,
    reason: "No taxonomy mapping is retained on the exclusion path.", evidenceIds: [] } };
  const proposal = finishReview(validateFollowup([request, normalized, provenance]), args, autonomousPrompt);
  if (proposal.outcome !== "validated") return proposal;

  const legalReview = probe.editorialReview.investmentLegalReview;
  const geographicClaim = record(raw.geography) && raw.geography.finding === "explicit-non-africa-only";
  const geographicBasis = geographicClaim && supportedNonAfricanMandate(request, proposal.citations.geography);
  const competingFinance = conflictingFinanceDuty(request.input.responsibilities);
  const independentDutyBasis = raw.eligibility.financialWork === "incidental-or-unrelated" && !competingFinance;
  if (legalReview || (proposal.proposal.scopeRecommendation === "outside-future-scope" && !geographicBasis && !independentDutyBasis)) {
    const reason = legalReview ? "Investment Legal requires editorial review."
      : "The cited duties and remit require confirmation before exclusion.";
    return {
      ...proposal,
      modelOutput: raw,
      editorialReview: { ...proposal.editorialReview, investmentLegalReview: legalReview,
        reasons: [...new Set([...proposal.editorialReview.reasons, legalReview ? "investment-legal-review-required" : "exclusion-basis-needs-evidence"])] },
      proposal: { ...proposal.proposal, scopeRecommendation: "needs-review" as const, scopeReason: reason },
    };
  }
  return { ...proposal, modelOutput: raw };
}

export const autonomousReviewDecoder = {
  PHASE3_MODEL,
  promptVersion: autonomousPrompt,
  validatorVersion: autonomousValidator,
  makePhase3Body(...args: Parameters<typeof makePhase3Body>) {
    const body = makeFollowupBody(...args);
    return { ...body, input: [
      { ...body.input[0], content: body.input[0].content.replace(followupPrompt, autonomousPrompt) + "\n\n" + exclusionGuidance },
      body.input[1],
    ] };
  },
  phase3InferenceKey(...args: Parameters<typeof phase3InferenceKey>) {
    return createHash("sha256").update(JSON.stringify({ baseline: liveAuditReviewDecoder.phase3InferenceKey(...args),
      prompt: autonomousPrompt, validator: autonomousValidator, body: autonomousReviewDecoder.makePhase3Body(...args) })).digest("hex");
  },
  decodePhase3Proposal: decodeAutonomousProposal,
};
