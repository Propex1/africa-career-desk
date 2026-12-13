import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeHostedResearch, researchDiscoveryPlan } from "./hosted-research-handoff.ts";
import type { EmployerResearchResultV1_1, ResearchTask } from "../types.ts";
import { monitoredShadowBatch } from "./hosted-shadow.ts";

test("existing web and LinkedIn research only contributes exact corroborated official discoveries", () => {
  const time = "2026-12-14T09:00:00Z";
  const at = new Date(time);
  const employerId = "employer-083-acumen";
  const sourceId = "acumen-greenhouse";
  const official = "https://boards-api.greenhouse.io/v1/boards/acumen/jobs?content=true";
  const task: ResearchTask = { schemaVersion: "1.0.0", taskId: "fixture", batchId: "batch-01", batchRunId: "fixture-run",
    scope: "full_batch", createdAt: time, instructionsPath: "tools/acd/research-instructions.md", selectedEmployerIds: [employerId],
    employers: [{ id: employerId, displayName: "Acumen", aliases: [], inclusionRule: "Finance", manualReviewNotes: "", sources: [
      { id: "web", type: "google_query", query: "Acumen open finance vacancies", required: false, accessMethod: "search", expectedCoverage: "Public web discovery" },
      { id: "linkedin", type: "linkedin_jobs", url: "https://www.linkedin.com/company/acumen-fund/jobs/", required: false,
        accessMethod: "manual_review", expectedCoverage: "Public announcements" },
    ] }],
  };
  const result: EmployerResearchResultV1_1 = { schemaVersion: "1.1.0", taskId: task.taskId, batchRunId: task.batchRunId,
    employerId, completedAt: time, status: "completed_with_limitations",
    coverage: { overallStatus: "limited", overallReason: "Public lead only", paginationCompleted: false,
      dimensions: (["critical_official_sources", "ats_application_platform", "google_public_web", "linkedin_discovery", "other_configured_sources"] as const)
        .map(dimension => ({ dimension, status: "partial", reason: "Public lead only", sourceIds: [] })) },
    sourceObservations: task.employers[0].sources.map(source => ({ sourceId: source.id, sourceType: source.type,
      scope: "task", outcome: "not_checked", note: "Fixture scope" })),
    activeCandidates: [{ title: "Investment associate", opportunityType: "Job", location: "Kenya",
      requisitionId: "research-2", officialPostingDate: null, officialDeadline: null,
      applicationUrl: null, applicationRouteStatus: "unknown", evidenceUrl: "https://www.linkedin.com/jobs/view/98765",
      evidenceQuality: "secondary", evidenceSummary: "Public LinkedIn lead.",
      editorialClassification: "borderline_review", classificationReason: "Await official duties.",
      freshnessStatus: "check_freshness", freshnessReason: "Official source required.", missingFields: [], duplicateEvidence: [] }],
    expiredFindings: [], discoveredSources: [],
  };
  const report = (key: string) => JSON.stringify({ schemaVersion: 1, startedAt: time, completedAt: time,
    sources: [{ sourceId, employerId, sourceUrl: official, checkedAt: time, status: "complete", count: 1 }],
    candidates: [{ job: { id: key, title: "Investment associate", employerId, requisitionId: key,
      detailUrl: "https://job-boards.greenhouse.io/acumen/jobs/" + key, lastSeen: time,
      sightings: { [sourceId]: { lastSeen: time, consecutiveAbsences: 0 } } } }],
  });
  assert.equal(researchDiscoveryPlan(task).employers[0].webQueries[0].query, "Acumen open finance vacancies");
  assert.match(researchDiscoveryPlan(task).employers[0].linkedInDiscovery[0].publicIndexQuery, /site:linkedin.com\/jobs\/view/);
  const batch = monitoredShadowBatch(report("collector-1"), [], at);
  assert.equal(mergeHostedResearch(batch, { task, results: [result] }, [], at).summary.leadsAwaitingOfficialMatch, 1);
  const merged = mergeHostedResearch(batch, { task, results: [result], officialReport: report("research-2") }, [], at);
  assert.equal(merged.summary.officialAdditions, 1);
  assert.equal(merged.summary.leadsAwaitingOfficialMatch, 0);
  assert.equal(merged.batch.checks[0].vacancies.length, 2);
  assert.equal(merged.batch.checks[0].sourceReviews, undefined);
  assert.equal(merged.batch.checks[0].result.outcome, "partial");
  assert.throws(() => mergeHostedResearch(batch, { task, results: [result, result] }, [], at), /repeated/);
});
