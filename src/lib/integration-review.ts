import type { Opportunity } from "../types/index.ts";
import { withCareerPreviewProposals } from "./career-preview.ts";
import { withPreviewJobMetadata } from "./preview-job-metadata.ts";
import { visibleOnBoard } from "./job-freshness.ts";

// Keep the ACD1 baseline available for comparison without approving any proposal.
// This must never supply the hosted catalogue or candidate matching.
export function integrationReviewEnabled(env: NodeJS.ProcessEnv) {
  return env.NODE_ENV === "development" && env.ACD_LOCAL_CATALOGUE_REVIEW === "1"
    && !env.VERCEL && !env.VERCEL_ENV && !env.ACD_LOCAL_RELEASE_SESSION_FILE;
}

export function reviewBaseline(jobs: readonly Opportunity[], day: string) {
  return withCareerPreviewProposals(jobs.filter(job =>
    job.boardSection === "Jobs" && visibleOnBoard(job, day))).map(withPreviewJobMetadata);
}
