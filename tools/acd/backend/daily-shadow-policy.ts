import type { ProposedClassificationResult, ScopeRecommendation } from "../../../src/contracts/acd-v2.ts";
import type { EditorialEnvelope, EvidenceCitation } from "./editorial.ts";
import type { EarlyRelevance } from "./early-relevance.ts";

/** A trusted exact-requisition check for one raw discovery observation. */
export interface ShadowSourceReview {
  sourceVacancyKey: string;
  contentHash: string;
  sourceUrl: string;
  checkedAt: string;
  availability: "active" | "closed" | "expired" | "uncertain";
  verifiedApplyUrl: string | null;
  verifiedCountry?: string;
  identity: "confirmed" | "ambiguous";
  conflictingEvidence?: boolean;
  africa?: { basis: "african-location" | "african-mandate"; citation: EvidenceCitation };
  exclusion?: { basis: "incidental-or-unrelated" | "explicit-non-africa-only"; citation: EvidenceCitation };
}

interface RouteBinding {
  caseId: string;
  sourceRevision: string;
  evidenceRevision: string;
  recordRevision: string;
}

export interface ShadowPolicyInput extends RouteBinding {
  sourceUrl: string;
  applyUrl: string;
  boardSection: string;
  identity: "confirmed" | "ambiguous" | "duplicate";
  excerpts: Readonly<Record<string, string | null | undefined>>;
  investmentLegalReview: boolean;
  conflictingEvidence: boolean;
  conflictingProposals: boolean;
  verification?: Pick<ShadowSourceReview, "sourceUrl" | "checkedAt" | "availability" | "verifiedApplyUrl">
    & Pick<RouteBinding, "sourceRevision" | "recordRevision"> & { authority: "employer" | "official_ats" };
  africa?: ShadowSourceReview["africa"];
  exclusion?: ShadowSourceReview["exclusion"];
  storedProposal?: { id: string; envelope: EditorialEnvelope };
  now: string;
}

export interface ShadowPolicyRoute extends RouteBinding {
  policyVersion: string;
  proposalId: string | null;
  outcome: "include" | "exclude" | "review" | "skip";
  reason: string;
  eligibility: ScopeRecommendation | null;
  classification: ProposedClassificationResult | null;
  publicationReadiness: "held" | "requires-separate-approval";
  earlyRelevance?: Extract<EarlyRelevance, { disposition: "screen-out" }>;
}

/** Approved policy runs only on trusted source and database context, outside proposal intake. */
export interface ShadowEditorialPolicy {
  version: string;
  recommend(input: ShadowPolicyInput): ShadowPolicyRoute;
}

export async function loadShadowEditorialPolicy(): Promise<ShadowEditorialPolicy> {
  const rules = new URL("../editorial-reference/editorial-routing.ts", import.meta.url);
  const policy = await import(rules.href) as {
    EDITORIAL_ROUTING_POLICY: string;
    recommendEditorialRoute: ShadowEditorialPolicy["recommend"];
  };
  return { version: policy.EDITORIAL_ROUTING_POLICY, recommend: policy.recommendEditorialRoute };
}
