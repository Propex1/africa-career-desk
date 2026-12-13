import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { monitoringResult } from "./monitoring-result.ts";
import type { SourceSnapshot } from "./backend/snapshot.ts";
import type { CollectedVacancy, Source, SourceResult } from "./types.ts";

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;
}
function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}
function instant(value: unknown): string | undefined {
  const at = text(value);
  if (at && /T.+(?:Z|[+-]\d{2}:\d{2})$/.test(at) && Number.isFinite(Date.parse(at))) return at;
}
function httpsUrl(value: unknown): string | undefined {
  const url = text(value);
  if (url && URL.canParse(url)) {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password) return url;
  }
}

const dispositions = new Map<string, SourceResult>([
  ["complete", "successful"], ["partial", "partially_successful"],
  ["inaccessible", "inaccessible"], ["parser_error", "parser_error"],
]);

/** Reads a trusted, locally exported private-monitor report. It does not connect to either repository. */
export function replayDiscoveryReport(rawReport: string, catalogue: SourceSnapshot["records"] = [],
  { retainDescriptionLimits = false } = {}) {
  const report = record(JSON.parse(rawReport));
  const startedAt = instant(report?.startedAt);
  const completedAt = instant(report?.completedAt);
  if (report?.schemaVersion !== 1 || !startedAt || !completedAt || Date.parse(startedAt) > Date.parse(completedAt)
      || !Array.isArray(report.sources) || !Array.isArray(report.candidates)) {
    throw new Error("Expected a completed version 1 private monitoring report.");
  }
  const runId = `monitor-report-${createHash("sha256").update(rawReport).digest("hex")}`;
  const seenSources = new Set<string>();
  const skipped: { sourceId: string; checkedAt: string; reason: "deferred" | "not-scanned" }[] = [];
  const results = report.sources.flatMap((entry) => {
    const row = record(entry);
    const id = text(row?.sourceId);
    const employerId = text(row?.employerId);
    const url = httpsUrl(row?.sourceUrl);
    const checkedAt = instant(row?.checkedAt);
    const outcome = dispositions.get(text(row?.status) ?? "");
    const count = row?.count;
    if (!row || !id || seenSources.has(id) || !employerId || !url || !checkedAt || !outcome
        || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      throw new Error(`Invalid or repeated source row: ${id ?? "unknown"}.`);
    }
    seenSources.add(id);
    if (row.skipped === true || row.deferred === true) {
      skipped.push({ sourceId: id, checkedAt, reason: row.deferred === true ? "deferred" : "not-scanned" });
      return [];
    }
    if (Date.parse(checkedAt) < Date.parse(startedAt) || Date.parse(checkedAt) > Date.parse(completedAt)) {
      throw new Error(`Source check falls outside the report interval: ${id}.`);
    }
    const source: Source = {
      id, employerId, url, type: "official_ats", priority: 1, required: false, active: false,
      accessMethod: "manual_review", lastVerified: "", expectedCoverage: "Replay of a completed monitoring check",
      notes: "Facts reconstructed from this report's source-specific sightings.",
    };
    const issues: string[] = Array.isArray(row.issues) ? row.issues.flatMap((value) => text(value) ?? []) : [];
    const vacancies = new Map<string, CollectedVacancy>();
    if (outcome === "successful" || outcome === "partially_successful") {
      for (const candidate of report.candidates as unknown[]) {
        const job = record(record(candidate)?.job);
        const sighting = record(record(job?.sightings)?.[id]);
        if (sighting?.lastSeen !== checkedAt || sighting.consecutiveAbsences !== 0) continue;
        // The report stores only the most recent listing payload across sources.
        // A different lastSeen may contain facts from another board or another check.
        if (job?.lastSeen !== checkedAt || job.employerId !== employerId) continue;
        const sourceKey = text(job.id);
        const title = text(job.title);
        const detailUrl = httpsUrl(job.detailUrl);
        if (!sourceKey || !title || !detailUrl || vacancies.has(sourceKey)) continue;
        vacancies.set(sourceKey, {
          sourceKey, sourceId: id, employerId, title, sourceUrl: detailUrl,
          applyUrl: httpsUrl(job.applicationUrl), applicationRouteStatus: "unknown",
          location: text(job.location), description: text(job.description), department: text(job.department),
          ...(retainDescriptionLimits && job.descriptionTruncated === true && { descriptionTruncated: true }),
          requisitionId: text(job.requisitionId), employmentType: text(job.employmentType),
          publishedAt: text(job.publishedAt), deadline: text(job.deadline),
          sourceType: "Official monitoring replay", evidence: title, discoveredAt: checkedAt,
        });
      }
    }
    if (vacancies.size !== count) issues.push(`Source reported ${count} postings; ${vacancies.size} have separately recoverable current evidence.`);
    let result = outcome;
    if (outcome === "successful") {
      result = issues.length ? "partially_successful" : vacancies.size ? "successful" : "no_vacancies_found";
    }
    const collection = { result, vacancies: [...vacancies.values()], failureReason: issues.join(" ") || undefined };
    return [{ source, reportedCount: count, collectorStatus: text(row.status), ...collection,
      monitoringResult: monitoringResult(runId, source, checkedAt, collection, catalogue) }];
  });
  return { runId, startedAt, completedAt, results, skipped };
}

export function discoveryReplayCli(args: string[]) {
  const [reportPath, cataloguePath] = args;
  if (!reportPath || args.length > 2) throw new Error("Usage: npm run acd:discover:replay -- <candidate-report.json> [catalogue-snapshot.json]");
  const catalogue: SourceSnapshot["records"] = cataloguePath ? JSON.parse(readFileSync(cataloguePath, "utf8")).records : [];
  if (!Array.isArray(catalogue)) throw new Error("Catalogue snapshot must contain a records array.");
  const result = replayDiscoveryReport(readFileSync(reportPath, "utf8"), catalogue);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.results.some((entry) => entry.monitoringResult.outcome !== "success")) process.exitCode = 1;
}
