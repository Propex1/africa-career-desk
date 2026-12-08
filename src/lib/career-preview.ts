import proposals from "../data/career-classification-proposals.json" with { type: "json" };
import boardProposals from "./career-preview-board-proposals.json" with { type: "json" };
import { isClassificationMetadata } from "./career-classification.ts";
import type { CareerClassification } from "./career-classification.ts";
import type { Opportunity } from "../types/index.ts";

type PreviewProposal = {
  title: string;
  company: string;
  roleType: string;
  classification: { sourceUrl: string };
  evidence?: ReturnType<typeof classificationEvidence>;
};

/** Called only by the server page for an explicitly enabled Preview deployment. */
export function withCareerPreviewProposals(jobs: readonly Opportunity[]): Opportunity[] {
  return jobs.map(job => {
    if (job.careerClassification) return job;
    const classification = matchingClassification(job, proposals[job.id as keyof typeof proposals]) ??
      matchingClassification(job, boardProposals[job.id as keyof typeof boardProposals]);
    return classification ? { ...job, careerClassification: classification } : job;
  });
}

/** A changed identity, source or underlying duties require a matching proposal. */
function matchingClassification(job: Opportunity, proposal: PreviewProposal | undefined): CareerClassification | undefined {
  if (!proposal || proposal.title !== job.title || proposal.company !== job.company ||
      proposal.roleType !== job.roleType || proposal.classification.sourceUrl !== job.sourceUrl ||
      !isClassificationMetadata(proposal.classification)) return undefined;
  if (proposal.evidence && JSON.stringify(proposal.evidence) !== JSON.stringify(classificationEvidence(job))) return undefined;
  return proposal.classification;
}

/** Ignore lifecycle/publication changes; invalidate when the underlying duties change. */
export function classificationEvidence(job: Opportunity) {
  return { summary: job.summary, aboutRole: job.aboutRole ?? "", responsibilities: job.responsibilities ?? [], requirements: job.requirements ?? [] };
}
