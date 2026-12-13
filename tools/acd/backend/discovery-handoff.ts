import type { Pool } from "pg";
import { publicationDay } from "../../../src/lib/job-freshness.ts";
import type { ClassificationEvidence } from "../../../src/contracts/acd-v2.ts";
import type { CollectedVacancy, Employer, Source } from "../types.ts";
import { recordDiscovery, type DiscoveryInput, type RetainedListingProvenance } from "./discovery.ts";

export interface CollectionHandoff {
  vacancy: CollectedVacancy;
  captureKey: string;
  previousRevisionId: string | null;
  evidence: ClassificationEvidence;
  availability?: DiscoveryInput["availability"];
  country?: string;
  investmentLegalReview: boolean;
  retainedListing?: RetainedListingProvenance;
  locationVerification?: NonNullable<DiscoveryInput["provenance"]>["locationVerification"];
}

/** Uses the existing collector record and canonical registry. This function does no collection. */
export async function ingestCollectedVacancy(
  pool: Pool,
  handoff: CollectionHandoff,
  registry: { employers: readonly Employer[]; sources: readonly Source[] },
) {
  const { vacancy } = handoff;
  const source = registry.sources.find(item => item.id === vacancy.sourceId);
  const employer = registry.employers.find(item => item.id === vacancy.employerId);
  if (!source || !employer || source.employerId !== employer.id) {
    throw new Error("Collector source and canonical employer are not a registered pair");
  }
  return recordDiscovery(pool, {
    sourceId: source.id, sourceKey: vacancy.sourceKey, captureKey: handoff.captureKey,
    previousRevisionId: handoff.previousRevisionId, title: vacancy.title, company: employer.name,
    sourceUrl: vacancy.sourceUrl, applyUrl: vacancy.applyUrl,
    deadlineDate: publicationDay(vacancy.deadline) === null ? undefined : vacancy.deadline,
    locationDisplay: vacancy.location || handoff.locationVerification?.country, country: handoff.country,
    availability: handoff.availability ?? (vacancy.applicationRouteStatus === "available" ? "available" : "unverified"),
    investmentLegalReview: handoff.investmentLegalReview,
    evidence: handoff.evidence,
    provenance: {
      employerId: employer.id, registrySourceUrl: source.url, discoveredAt: vacancy.discoveredAt,
      sourceType: vacancy.sourceType, sourceEvidence: vacancy.evidence, description: vacancy.description,
      requisitionId: vacancy.requisitionId, officialPostedAt: vacancy.publishedAt,
      officialDeadline: vacancy.deadline, routeStatus: vacancy.applicationRouteStatus,
      retainedListing: handoff.retainedListing, locationVerification: handoff.locationVerification,
    },
  });
}

type Failure = { sourceId: string; outcome: "inaccessible" | "login_required" | "rate_limited" | "blocked" | "unsupported" | "parser_error"; note: string };

/** A failed check does not constitute vacancy evidence or change availability. */
export function reportCollectionFailure(failure: Failure, registry: { sources: readonly Source[] }) {
  if (!registry.sources.some(source => source.id === failure.sourceId)
    || !["inaccessible", "login_required", "rate_limited", "blocked", "unsupported", "parser_error"].includes(failure.outcome)
    || typeof failure.note !== "string" || !failure.note.trim() || failure.note.length > 1500) {
    throw new Error("Invalid failure for a registered collection source");
  }
  return { status: "source-failed" as const, sourceId: failure.sourceId, issueCode: failure.outcome, note: failure.note };
}
