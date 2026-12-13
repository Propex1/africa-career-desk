import { monitoringResult, vacancyUrlKey } from "../monitoring-result.ts";
import { validateEmployerResearchResult, validateResearchTask } from "../research.ts";
import { sources } from "../registry.ts";
import type { CollectedVacancy, EmployerResearchResultV1_1, ResearchTask } from "../types.ts";
import { jsonHash } from "./revisions.ts";
import type { ResearchRunReceipt, SourceCheck } from "./daily-shadow.ts";
import { monitoredShadowBatch } from "./hosted-shadow.ts";

export interface HostedResearchHandoff {
  task: ResearchTask;
  results: EmployerResearchResultV1_1[];
  /** Independently collected registered official evidence, in the existing monitor format. */
  officialReport?: string;
}

export function researchDiscoveryPlan(task: ResearchTask) {
  validateResearchTask(task);
  return {
    taskId: task.taskId,
    employers: task.employers.map(employer => ({
      employerId: employer.id,
      webQueries: employer.sources.flatMap(source => source.type === "google_query" && source.query?.trim()
        ? [{ sourceId: source.id, query: source.query }] : []),
      linkedInDiscovery: employer.sources.flatMap(source =>
        (source.type === "linkedin_company" || source.type === "linkedin_jobs") && source.url
          ? [{ sourceId: source.id, officialChannel: source.url,
            publicIndexQuery: `site:linkedin.com/jobs/view "${employer.displayName.replaceAll('"', '')}"` }] : []),
      officialSourceIds: employer.sources.filter(source => source.type === "official_careers" || source.type === "official_ats")
        .map(source => source.id),
    })),
  };
}

const exactKeys = ({ sourceUrl, applyUrl, employerId, requisitionId }: Pick<CollectedVacancy, "sourceUrl" | "applyUrl" | "employerId" | "requisitionId">) =>
  [vacancyUrlKey(sourceUrl), vacancyUrlKey(applyUrl), requisitionId?.trim() && `${employerId}:${requisitionId.trim().toLowerCase()}`].filter(Boolean);

function matches(vacancy: CollectedVacancy, lead: { employerId: string; keys: ReturnType<typeof exactKeys> }) {
  return vacancy.employerId === lead.employerId && exactKeys(vacancy).some(key => lead.keys.includes(key));
}

/** Search and LinkedIn create leads. Only an independently collected registered official observation can join the verified intake. */
export function mergeHostedResearch(
  batch: { day: string; checks: SourceCheck[] }, research: HostedResearchHandoff,
  catalogue: Parameters<typeof monitoredShadowBatch>[1], now: Date,
) {
  validateResearchTask(research.task);
  if (!Array.isArray(research.results) || new Set(research.results.map(row => row.employerId)).size !== research.results.length) {
    throw new Error("Research handoff contains repeated or invalid employer results");
  }
  const leads = research.results.flatMap(result => {
    validateEmployerResearchResult(research.task, result);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" })
      .format(new Date(result.completedAt));
    if (day !== batch.day || Date.parse(result.completedAt) > now.getTime()) throw new Error("Research results must match the observation day");
    return result.activeCandidates.filter(job => job.opportunityType === "Job").map(job => ({
      employerId: result.employerId,
      keys: exactKeys({ employerId: result.employerId, sourceUrl: job.evidenceUrl,
        applyUrl: job.applicationUrl ?? undefined, requisitionId: job.requisitionId ?? undefined }),
    }));
  });
  const checks = new Map(batch.checks.map(check => [check.sourceId, check]));
  const observed = batch.checks.flatMap(check => check.vacancies.map(row => row.vacancy));
  let added = 0;
  if (research.officialReport) {
    const supplement = monitoredShadowBatch(research.officialReport, catalogue, now, { broad: true, verifyApply: true });
    if (supplement.day !== batch.day) throw new Error("The official research supplement has a different observation day");
    for (const check of supplement.checks) {
      const prior = checks.get(check.sourceId);
      const material = check.vacancies.filter(({ vacancy }) =>
        leads.some(lead => matches(vacancy, lead)) &&
        !observed.some(previous => matches(vacancy, { employerId: previous.employerId, keys: exactKeys(previous) })));
      if (!material.length) continue;
      const source = sources.find(item => item.id === check.sourceId)!;
      const candidates = [...(prior?.vacancies ?? []), ...material];
      const checkedAt = prior && Date.parse(prior.result.checkedAt) > Date.parse(check.result.checkedAt)
        ? prior.result.checkedAt : check.result.checkedAt;
      const result = monitoringResult(`${prior?.result.runId ?? "research"}:${check.result.runId}`, source, checkedAt, {
        result: "partially_successful", failureReason: "Targeted official evidence from independent research supplemented the source check.",
        vacancies: candidates.map(item => item.vacancy),
      }, catalogue);
      checks.set(check.sourceId, { sourceId: check.sourceId, result, vacancies: candidates });
      observed.push(...material.map(item => item.vacancy));
      added += material.length;
    }
  }
  const summary: ResearchRunReceipt = {
    evidenceHash: jsonHash(research),
    employersExpected: research.task.employers.length,
    employersCompleted: research.results.length,
    limitedEmployers: research.results.filter(row => row.coverage.overallStatus === "limited").length,
    researchLeads: leads.length, officialAdditions: added,
    leadsAwaitingOfficialMatch: leads.filter(lead => !observed.some(vacancy => matches(vacancy, lead))).length,
  };
  return { batch: { day: batch.day, checks: [...checks.values()], research: summary }, summary };
}
