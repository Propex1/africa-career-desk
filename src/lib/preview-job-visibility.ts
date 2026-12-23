import { JOBS, JOB_EXPERIENCE_BUCKETS, getJobBySlug } from "../data/opportunities.ts";
import type { Opportunity } from "../types/index.ts";
import { isOwnerReviewDeployment } from "../../tools/acd/backend/preview-postgres-config.ts";
import { structuredJobCountryKeys } from "../../tools/acd/backend/candidate-locations.ts";
import { withPreviewJobMetadata } from "./preview-job-metadata.ts";
import { classificationEvidence, withCareerPreviewProposals } from "./career-preview.ts";
import { getApprovedCareerClassification, getDiscoverableCareerClassification } from "./career-classification.ts";
import { localCalendarDay, visibleOnBoard } from "./job-freshness.ts";

export function classifiedPreviewEnabled() {
  return isOwnerReviewDeployment(process.env) && process.env.ACD_CAREER_PREVIEW === "true";
}

/** Preview proposals cannot make an unlisted job eligible or approve it for publication. */
export function classifiedPreviewJobs(jobs: readonly Opportunity[], day = localCalendarDay()): Opportunity[] {
  return withCareerPreviewProposals(jobs).map(withPreviewJobMetadata).filter(job => {
    const classification = getDiscoverableCareerClassification(job.careerClassification, true);
    return job.boardSection === "Jobs" && visibleOnBoard(job, day) && classification !== undefined
      && classification.sourceUrl === job.sourceUrl
      && JOB_EXPERIENCE_BUCKETS.includes(job.experienceBucket ?? "")
      && structuredJobCountryKeys(job.locations ?? []).length > 0;
  });
}

export function jobsForDiscovery(): Opportunity[] {
  return classifiedPreviewEnabled() ? classifiedPreviewJobs(JOBS) : JOBS;
}

export function jobForDiscovery(slug: string) {
  return classifiedPreviewEnabled() ? jobsForDiscovery().find(job => job.slug === slug) : getJobBySlug(slug);
}

/** Preserve the reviewed overlay and serve separately approved operational additions from the selected snapshot. */
export function previewSnapshotJobs(jobs: readonly Opportunity[], day = localCalendarDay()): Opportunity[] {
  const approvedForPreview = new Map(classifiedPreviewJobs(JOBS, day).map(job => [job.id, job]));
  return jobs.flatMap(job => {
    const candidate = approvedForPreview.get(job.id);
    const approved = getApprovedCareerClassification(job.careerClassification);
    if (/^discovery:[a-f0-9-]{36}$/.test(job.id) && job.boardSection === "Jobs" && visibleOnBoard(job, day)
      && job.publicationStatus === "live" && job.lifecycleStatus === "active" && approved?.sourceUrl === job.sourceUrl) {
      return [job];
    }
    if (!candidate || !visibleOnBoard(job, day) || candidate.slug !== job.slug || candidate.sourceUrl !== job.sourceUrl
      || candidate.title !== job.title || candidate.company !== job.company || candidate.roleType !== job.roleType
      || JSON.stringify(classificationEvidence(candidate)) !== JSON.stringify(classificationEvidence(job))) return [];
    return [{
      ...job,
      careerClassification: candidate.careerClassification,
      experienceBucket: candidate.experienceBucket,
      locations: candidate.locations,
    }];
  });
}

// A reviewed ACD1 listing may still lack a complete taxonomy or location.
// Keep it accessible in the protected board without inventing matching criteria.
export function integratedSnapshotJobs(jobs: readonly Opportunity[], day: string): Opportunity[] {
  const classified = new Map(previewSnapshotJobs(jobs,day).map(job => [job.id,job]));
  const baseline = new Map(withCareerPreviewProposals(JOBS).map(job => [job.id,job]));
  return jobs.flatMap(job => {
    const existing = classified.get(job.id);
    if (existing) return [existing];
    const original = baseline.get(job.id);
    if (!original || !visibleOnBoard(original,day) || !visibleOnBoard(job,day) ||
      job.boardSection !== "Jobs" || job.slug !== original.slug || job.sourceUrl !== original.sourceUrl ||
      job.applyUrl !== original.applyUrl || job.company !== original.company || job.title !== original.title ||
      job.roleType !== original.roleType ||
      JSON.stringify(classificationEvidence(job)) !== JSON.stringify(classificationEvidence(original))) return [];
    return [withPreviewJobMetadata({...job,careerClassification:original.careerClassification})];
  });
}

export function resolvePreviewJob(jobs: readonly Opportunity[], slug: string) {
  const exact = jobs.find(job => job.slug === slug);
  if (exact) return exact;
  const original = JOBS.find(job => job.slug === slug);
  if (!original?.sourceUrl) return undefined;
  const candidates = jobs.filter(job => job.id.startsWith("discovery:") && job.sourceUrl === original.sourceUrl &&
    job.title === original.title && job.company === original.company);
  return candidates.length === 1 ? candidates[0] : undefined;
}
