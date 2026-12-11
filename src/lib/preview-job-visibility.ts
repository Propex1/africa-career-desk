import { JOBS, JOB_EXPERIENCE_BUCKETS, getJobBySlug } from "../data/opportunities.ts";
import type { Opportunity } from "../types/index.ts";
import { isOwnerReviewDeployment } from "../../tools/acd/backend/preview-postgres-config.ts";
import { structuredJobCountryKeys } from "../../tools/acd/backend/candidate-locations.ts";
import { withPreviewJobMetadata } from "./preview-job-metadata.ts";
import { classificationEvidence, withCareerPreviewProposals } from "./career-preview.ts";
import { getDiscoverableCareerClassification } from "./career-classification.ts";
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

/** Match only revisions actually present in both the selected snapshot and the preview export. */
export function previewSnapshotJobs(jobs: readonly Opportunity[], day = localCalendarDay()): Opportunity[] {
  const approvedForPreview = new Map(classifiedPreviewJobs(JOBS, day).map(job => [job.id, job]));
  return jobs.flatMap(job => {
    const candidate = approvedForPreview.get(job.id);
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
