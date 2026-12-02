import {
  ACD_V2_CONTRACT_VERSION, ACD_V2_TAXONOMY_VERSION, type ClassificationProposal,
} from "../../../src/contracts/acd-v2.ts";
import { CAREER_AREAS, isCareerSelection } from "../../../src/data/career-taxonomy.ts";
import { JOB_FUNCTIONS } from "../../../src/data/job-functions.ts";

export const EDITORIAL_ROUTING_POLICY = "acd-editorial-routing/1.0.0";
const verificationMaxAgeMs = 86_400_000; // Match the existing editorial verification window.

export type EditorialCitation = { ref: string; quote: string };
export type EditorialProposalPacket = {
  proposal: ClassificationProposal;
  evidenceRevision: string;
  citations: Readonly<Record<"eligibility" | "geography" | "legal" | "classification", readonly EditorialCitation[]>>;
  investmentLegalReview: boolean;
};
type SourceVerification = {
  authority: "employer" | "official_ats";
  sourceUrl: string;
  sourceRevision: string;
  recordRevision: string;
  checkedAt: string;
  availability: "active" | "closed" | "expired" | "uncertain";
  /** Exact destination confirmed to apply to this requisition. Null if unavailable or unverified. */
  verifiedApplyUrl: string | null;
};
export type RoutingInput = {
  caseId: string;
  sourceRevision: string;
  evidenceRevision: string;
  recordRevision: string;
  sourceUrl: string;
  applyUrl: string;
  boardSection: string;
  identity: "confirmed" | "ambiguous" | "duplicate";
  excerpts: Readonly<Record<string, string | null | undefined>>;
  investmentLegalReview: boolean;
  conflictingEvidence: boolean;
  conflictingProposals: boolean;
  verification?: SourceVerification;
  africa?: { basis: "african-location" | "african-mandate"; citation: EditorialCitation };
  /** Independent affirmative finding from trusted source review. Never infer this from an LLM score. */
  exclusion?: { basis: "incidental-or-unrelated" | "explicit-non-africa-only"; citation: EditorialCitation };
  storedProposal?: { id: string; envelope: EditorialProposalPacket };
  now: string;
};

function https(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && Boolean(url.hostname);
  } catch { return false; }
}

/** Advisory only. Use authenticated intake and trusted source observations at the caller. */
export function recommendEditorialRoute(input: RoutingInput) {
  const packet = input.storedProposal?.envelope;
  const proposal = packet?.proposal;
  const classification = proposal?.result ?? null;
  const proposalCurrent = proposal?.opportunityId === input.caseId &&
    proposal.sourceRevision === input.sourceRevision && packet?.evidenceRevision === input.evidenceRevision &&
    proposal.contractVersion === ACD_V2_CONTRACT_VERSION && proposal.taxonomyVersion === ACD_V2_TAXONOMY_VERSION;
  const base = {
    policyVersion: EDITORIAL_ROUTING_POLICY,
    caseId: input.caseId, proposalId: input.storedProposal?.id ?? null,
    sourceRevision: input.sourceRevision, evidenceRevision: input.evidenceRevision, recordRevision: input.recordRevision,
    eligibility: proposalCurrent ? proposal.scopeRecommendation : null,
    classification: proposalCurrent ? classification : null,
  };

  function route(
    outcome: "include" | "exclude" | "review" | "skip", reason: string,
    publicationReadiness: "held" | "requires-separate-approval" = "held",
  ) {
    return { ...base, outcome, reason, publicationReadiness };
  }
  const check = input.verification;
  const elapsed = check ? Date.parse(input.now) - Date.parse(check.checkedAt) : NaN;
  const sourceCurrent = Boolean(check && (check.authority === "employer" || check.authority === "official_ats") &&
    check.sourceRevision === input.sourceRevision && check.recordRevision === input.recordRevision &&
    check.sourceUrl === input.sourceUrl && https(input.sourceUrl) && elapsed >= 0 && elapsed <= verificationMaxAgeMs);

  if (input.identity === "duplicate") return route("skip", "known-duplicate");
  if (input.boardSection !== "Jobs") return route("skip", "other-board-workflow");
  if (input.identity !== "confirmed") return route("review", "ambiguous-identity");
  if (input.conflictingEvidence || input.conflictingProposals) return route("review", "conflicting-evidence-or-proposals");
  if (sourceCurrent && (check?.availability === "closed" || check?.availability === "expired")) {
    return route("skip", "verified-unavailable");
  }
  const jobFunction = classification?.kind === "mapped" ? classification.classification.jobFunction : classification?.suggestedJobFunction;
  if (input.investmentLegalReview || packet?.investmentLegalReview || jobFunction === "Investment Legal")
    return route("review", "mandatory-investment-legal");
  if (!packet || !proposalCurrent || !classification) return route("review", "missing-or-stale-proposal");
  if (!sourceCurrent || check?.availability !== "active") return route("review", "verify-current-official-source");

  const exact = ({ ref, quote }: EditorialCitation) =>
    quote.length >= 3 && quote.length <= 500 && quote.trim() === quote && Boolean(Object.hasOwn(input.excerpts, ref) && input.excerpts[ref]?.includes(quote));
  const duty = (citation: EditorialCitation) => /^duty:[1-9]\d*$/.test(citation.ref) && exact(citation);
  const role = (citation: EditorialCitation) => duty(citation) ||
    (["summary", "aboutRole"].includes(citation.ref) && exact(citation));
  if (Object.values(packet.citations).some(section => section.some(citation => !exact(citation))) ||
      !packet.citations.eligibility.some(duty)) return route("review", "insufficient-exact-duty-evidence");
  if (classification.kind === "mapped" &&
      (!isCareerSelection(classification.classification) || !JOB_FUNCTIONS.includes(classification.classification.jobFunction) ||
       classification.classification.sourceUrl !== input.sourceUrl || !packet.citations.classification.some(duty))) {
    return route("review", "invalid-taxonomy-or-classification-evidence");
  }
  if (classification.kind === "unresolved") {
    const { suggestedAreaId, suggestedJobFunction } = classification;
    if ((suggestedAreaId && !CAREER_AREAS.some(area => area.id === suggestedAreaId)) ||
        (suggestedJobFunction && !JOB_FUNCTIONS.includes(suggestedJobFunction)) ||
        ((suggestedAreaId || suggestedJobFunction) && !packet.citations.classification.some(duty))) {
      return route("review", "unsupported-classification-hint");
    }
  }
  const africa = input.africa;
  const geographySupportsAfrica = africa?.basis === "african-location"
    ? ["country", "locationDisplay"].includes(africa.citation.ref) && exact(africa.citation)
    : africa?.basis === "african-mandate" && role(africa.citation);
  const ground = input.exclusion;
  const supportedExclusion = ground?.basis === "incidental-or-unrelated" ? duty(ground.citation) :
    ground?.basis === "explicit-non-africa-only" && role(ground.citation);
  if (supportedExclusion && (proposal.scopeRecommendation === "in-scope" ||
      (ground?.basis === "explicit-non-africa-only" && geographySupportsAfrica))) {
    return route("review", "conflicting-eligibility-evidence");
  }
  if (proposal.scopeRecommendation === "outside-future-scope") {
    const unclassified = classification.kind === "unresolved" && !classification.suggestedAreaId && !classification.suggestedJobFunction;
    return ground && unclassified && supportedExclusion ? route("exclude", ground.basis) : route("review", "unconfirmed-exclusion");
  }
  if (proposal.scopeRecommendation !== "in-scope" || !geographySupportsAfrica || !packet.citations.geography.length) {
    return route("review", "uncertain-finance-or-africa-remit");
  }
  if (!check.verifiedApplyUrl || check.verifiedApplyUrl !== input.applyUrl || !https(input.applyUrl))
    return route("review", "verify-official-application");
  return classification.kind === "mapped"
    ? route("include", "supported-specialist-work", "requires-separate-approval")
    : route("include", "supported-specialist-work-unresolved-mapping");
}

export type EditorialRoute = ReturnType<typeof recommendEditorialRoute>;
