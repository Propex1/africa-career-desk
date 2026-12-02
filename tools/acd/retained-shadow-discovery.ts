import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { SourceSnapshot } from "./backend/snapshot.ts";
import { findDuplicates } from "./dedupe.ts";
import { replayDiscoveryReport } from "./discovery-replay.ts";
import { sources } from "./registry.ts";
import type { Source } from "./types.ts";

interface RetainedSelection {
  reportSha256: string;
  day: string;
  expectedNewIdentities: number;
  sources: { upstreamSourceId: string; registeredSourceId: string; expectedListings: number; investmentLegalRequisitions: string[] }[];
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const zurichDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" });

/** Adapts an already retained, reviewed feed snapshot to the existing private shadow intake. */
export function buildRetainedShadowBatch(
  rawReport: string,
  rawCatalogue: string,
  selection: RetainedSelection,
  registry: readonly Source[] = sources,
) {
  if (hash(rawReport) !== selection.reportSha256) throw new Error("Private report differs from the reviewed selection.");
  const catalogue = JSON.parse(rawCatalogue).records as SourceSnapshot["records"];
  if (!Array.isArray(catalogue) || !catalogue.length) throw new Error("Use a non-empty catalogue capture.");
  const replay = replayDiscoveryReport(rawReport, catalogue);
  if (zurichDay.format(new Date(replay.completedAt)) !== selection.day || !selection.sources.length || selection.sources.length > 10 ||
      new Set(selection.sources.map(item => item.upstreamSourceId)).size !== selection.sources.length ||
      new Set(selection.sources.map(item => item.registeredSourceId)).size !== selection.sources.length) {
    throw new Error("Use the reviewed Zurich day and one selection per source.");
  }

  const checks = selection.sources.map(chosen => {
    const entry = replay.results.find(item => item.source.id === chosen.upstreamSourceId);
    const source = registry.find(item => item.id === chosen.registeredSourceId);
    if (!entry || !source || source.active || source.type !== "official_ats" ||
        source.employerId !== entry.source.employerId || source.url !== entry.source.url) {
      throw new Error(`Use an inactive official intake route with the original employer and board URL: ${chosen.upstreamSourceId}.`);
    }
    if (entry.reportedCount !== chosen.expectedListings || entry.vacancies.length !== chosen.expectedListings ||
        zurichDay.format(new Date(entry.monitoringResult.checkedAt)) !== selection.day) {
      throw new Error(`Recovered listings or observation day differ for ${chosen.upstreamSourceId}.`);
    }
    const legal = new Set(chosen.investmentLegalRequisitions);
    if (legal.size !== chosen.investmentLegalRequisitions.length ||
        [...legal].some(key => !entry.vacancies.some(v => v.requisitionId === key))) {
      throw new Error(`Investment Legal selection includes a repeated or unknown requisition for ${chosen.upstreamSourceId}.`);
    }
    return {
      sourceId: source.id,
      result: entry.monitoringResult,
      vacancies: entry.vacancies.map(original => ({
        vacancy: { ...original, sourceId: source.id, deadline: undefined },
        captureKey: hash(JSON.stringify([replay.runId, entry.source.id, original.sourceKey])),
        previousRevisionId: null,
        evidence: { summary: original.title, aboutRole: "", responsibilities: [], requirements: [] },
        availability: "unverified" as const,
        investmentLegalReview: Boolean(original.requisitionId && legal.has(original.requisitionId)),
        retainedListing: { sourceId: entry.source.id, observedAt: original.discoveredAt, deadline: original.deadline, applicationUrl: original.applyUrl },
      })),
    };
  });

  const report = JSON.parse(rawReport) as { candidates: { event: string; job: { id: string; firstSeen: string } }[] };
  const newKeys = new Set(report.candidates.filter(item => item.event === "new").map(item => item.job.id));
  const comparables = catalogue.map(item => ({
    employerId: item.employerId, title: item.title, location: item.locationDisplay,
    applyUrl: item.applyUrl, evidence: item.sourceDescription, reference: item.id,
  }));
  const privateNewIdentities = replay.results.flatMap(entry => entry.vacancies.filter(v => newKeys.has(v.sourceKey)).map(v => {
    const original = report.candidates.find(item => item.event === "new" && item.job.id === v.sourceKey)!;
    if (Date.parse(original.job.firstSeen) !== Date.parse(v.discoveredAt)) {
      throw new Error(`New identity lacks a first sighting in this source check: ${v.sourceKey}.`);
    }
    const exact = entry.monitoringResult.observations.find(item => item.sourceVacancyKey === v.sourceKey)?.existingOpportunityId;
    const duplicateMatches = findDuplicates(v, comparables);
    return {
      sourceId: entry.source.id, employerId: v.employerId, sourceVacancyKey: v.sourceKey,
      requisitionId: v.requisitionId, observedAt: v.discoveredAt,
      exactCatalogueIds: [...new Set([exact, ...duplicateMatches.filter(m => m.kind === "exact")
        .map(m => m.externalReference)].filter(id => id !== undefined))],
      possibleCatalogueIds: [...new Set(duplicateMatches.filter(m => m.kind === "cautious")
        .map(m => m.externalReference).filter(id => id !== undefined))],
    };
  }));
  if (newKeys.size !== selection.expectedNewIdentities || privateNewIdentities.length !== newKeys.size ||
      new Set(privateNewIdentities.map(item => item.sourceVacancyKey)).size !== newKeys.size) {
    throw new Error("Reported new identities did not all match unique current observations.");
  }
  const manifest = {
    reportSha256: selection.reportSha256, catalogueSha256: hash(rawCatalogue),
    day: selection.day, startedAt: replay.startedAt, completedAt: replay.completedAt,
    results: replay.results.map(entry => ({
      sourceId: entry.source.id, checkedAt: entry.monitoringResult.checkedAt, outcome: entry.monitoringResult.outcome,
      reportedCount: entry.reportedCount, recoverableCount: entry.vacancies.length, issues: entry.monitoringResult.issues,
    })),
    skipped: replay.skipped,
    privateNewIdentities,
  };
  return { day: selection.day, checks, manifest };
}

export function retainedShadowExportCli(args: string[]) {
  const [reportPath, cataloguePath, selectionPath] = args;
  if (!reportPath || !cataloguePath || !selectionPath || args.length !== 3) {
    throw new Error("Usage: acd:discover:shadow-batch -- --retained <private-report.json> <catalogue.json> <retained-selection.json>");
  }
  const selection = JSON.parse(readFileSync(selectionPath, "utf8")) as RetainedSelection;
  const batch = buildRetainedShadowBatch(readFileSync(reportPath, "utf8"), readFileSync(cataloguePath, "utf8"), selection);
  process.stdout.write(`${JSON.stringify(batch, null, 2)}\n`);
}
