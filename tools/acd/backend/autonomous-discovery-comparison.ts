import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { replayDiscoveryReport } from "../discovery-replay.ts";
import { vacancyUrlKey } from "../monitoring-result.ts";

type Vacancy = {
  id: string;
  employerId?: string;
  requisitionId?: string;
  sourceUrl?: string;
  applyUrl?: string;
};

type PublicSnapshot = {
  schemaVersion: 1;
  sourceRef: string;
  observedAt: string;
  records: Vacancy[];
};

type ResearchSnapshot = Omit<PublicSnapshot, "records"> & {
  checkedEmployerIds: string[];
  records: (Vacancy & { eligibility: "in-scope" | "outside-future-scope" | "needs-review"; availability: "active" | "closed" | "uncertain" })[];
};

function keys(row: Vacancy) {
  const result = [vacancyUrlKey(row.sourceUrl), vacancyUrlKey(row.applyUrl)].flatMap(url => url ? ["url:" + url] : []);
  const requisition = row.requisitionId?.trim().toLowerCase();
  if (row.employerId && requisition) result.push("requisition:" + row.employerId + ":" + requisition);
  return [...new Set(result)];
}

function index(rows: readonly Vacancy[]) {
  const lookup = new Map<string, Vacancy[]>();
  for (const row of rows) for (const key of keys(row)) {
    lookup.set(key, [...(lookup.get(key) ?? []), row]);
  }
  return lookup;
}

function match(row: Vacancy, against: ReturnType<typeof index>) {
  const stableKeys = keys(row);
  const candidates = [...new Set(stableKeys.flatMap(key => against.get(key) ?? []))];
  if (stableKeys.length === 0) return { kind: "missing-stable-identity" as const };
  if (candidates.length === 0) return { kind: "absent" as const };
  if (candidates.length > 1) return { kind: "ambiguous" as const, ids: candidates.map(item => item.id) };
  const [candidate] = candidates;
  const differentEmployer = row.employerId && candidate.employerId && row.employerId !== candidate.employerId;
  const differentRequisition = row.requisitionId?.trim() && candidate.requisitionId?.trim() &&
    row.requisitionId.trim().toLowerCase() !== candidate.requisitionId.trim().toLowerCase();
  return differentEmployer || differentRequisition ? { kind: "identity-conflict" as const, ids: [candidate.id] }
    : { kind: "exact" as const, ids: [candidate.id] };
}

function checkSnapshot(snapshot: PublicSnapshot, name: string) {
  if (snapshot?.schemaVersion !== 1 || !snapshot.sourceRef?.trim() || !Number.isFinite(Date.parse(snapshot.observedAt)) ||
      !Array.isArray(snapshot.records) || snapshot.records.some(row => !row.id?.trim()) ||
      new Set(snapshot.records.map(row => row.id)).size !== snapshot.records.length) {
    throw new Error("Invalid frozen " + name + " snapshot");
  }
}

export function compareAutonomousDiscovery(raw: string, catalogue: PublicSnapshot, research?: ResearchSnapshot) {
  checkSnapshot(catalogue, "ACD 1.0 catalogue");
  if (research) {
    checkSnapshot(research, "independent research");
    if (!Array.isArray(research.checkedEmployerIds) ||
        research.records.some(row => !["in-scope", "outside-future-scope", "needs-review"].includes(row.eligibility) ||
          !["active", "closed", "uncertain"].includes(row.availability))) throw new Error("Invalid independent reference labels and coverage");
  }
  const replay = replayDiscoveryReport(raw, [], { retainDescriptionLimits: true });
  const observations = replay.results.flatMap(entry => entry.vacancies.map(row => ({
    id: row.sourceKey, employerId: row.employerId, requisitionId: row.requisitionId, sourceUrl: row.sourceUrl, applyUrl: row.applyUrl,
  })));
  const completeEmployers = new Set(replay.results.filter(entry => entry.monitoringResult.outcome === "success")
    .map(entry => entry.source.employerId));
  const attemptedEmployers = new Set(replay.results.map(entry => entry.source.employerId));
  const observed = index(observations);
  const published = index(catalogue.records);
  const independent = index(research?.records ?? []);
  const findMissing = (row: Vacancy) => {
    const result = match(row, observed);
    return { id: row.id, ...result, discoveryCoverage: row.employerId && completeEmployers.has(row.employerId) ? "complete-source-checked"
      : row.employerId && attemptedEmployers.has(row.employerId) ? "only-partial-or-failed-checks" : "outside-attempted-coverage" };
  };
  // Repeated approved aliases and incompatible IDs are reported as unresolved, rather than counted as misses or additions.
  const uniqueObservations = observations.filter(row => keys(row).every(key => observed.get(key)?.length === 1));
  const eligible = research?.records.filter(row => row.eligibility === "in-scope" && row.availability === "active") ?? [];
  const independentComparison = eligible.map(findMissing);
  const extra = uniqueObservations.filter(row => match(row, published).kind === "absent");
  const eligibleIds = new Set(eligible.map(row => row.id));
  const adjudicated = new Map(research?.records.map(row => [row.id, row]) ?? []);
  const additions = extra.map(row => {
    const finding = match(row, independent);
    const reference = finding.kind === "exact" ? adjudicated.get(finding.ids[0]) : undefined;
    const assessment = reference && eligibleIds.has(reference.id) ? "independently-relevant"
      : reference && (reference.eligibility === "outside-future-scope" || reference.availability === "closed") ? "independently-out-of-scope-or-closed"
      : "unconfirmed";
    return { id: row.id, assessment };
  });
  const datetime = { start: replay.startedAt, end: replay.completedAt };
  return {
    observations: { ...datetime, replayRef: replay.runId, total: observations.length, uniqueStableObservations: uniqueObservations.filter(x => keys(x).length).length },
    coverage: { employersAttempted: attemptedEmployers.size, employersWithCompleteSource: completeEmployers.size,
      sourcesDeferred: replay.skipped.length, sources: replay.results.map(entry => ({ sourceId: entry.source.id, employerId: entry.source.employerId,
        collectorStatus: entry.collectorStatus, outcome: entry.monitoringResult.outcome, reported: entry.reportedCount,
        recovered: entry.vacancies.length })) },
    catalogue: { sourceRef: catalogue.sourceRef, observedAt: catalogue.observedAt,
      rows: catalogue.records.map(findMissing) },
    independent: research ? { sourceRef: research.sourceRef, observedAt: research.observedAt,
      checkedEmployers: new Set(research.checkedEmployerIds).size, activeRelevant: eligible.length,
      rows: independentComparison,
      missedWithCompleteSource: independentComparison.filter(row => row.kind === "absent" && row.discoveryCoverage === "complete-source-checked").length,
      absentWithLimitedCoverage: independentComparison.filter(row => row.kind === "absent" && row.discoveryCoverage !== "complete-source-checked").length,
      additions } : null,
  };
}

async function main() {
  const [monitorFile, catalogueFile, outputFile, researchFile, ...extra] = process.argv.slice(2);
  if (!monitorFile || !catalogueFile || !outputFile || extra.length) throw new Error("Usage: autonomous-discovery-comparison.ts MONITOR CATALOGUE OUTPUT [INDEPENDENT_REFERENCE]");
  const [raw, catalogue, research] = await Promise.all([readFile(monitorFile, "utf8"), readFile(catalogueFile, "utf8"),
    researchFile ? readFile(researchFile, "utf8") : null]);
  const report = compareAutonomousDiscovery(raw, JSON.parse(catalogue), research ? JSON.parse(research) : undefined);
  const output = JSON.stringify(report, null, 2) + "\n";
  await writeFile(outputFile, output, { mode: 0o600, flag: "wx" });
  console.log(JSON.stringify({ reportSha256: createHash("sha256").update(output).digest("hex"), observations: report.observations.total,
    employersAttempted: report.coverage.employersAttempted, independentReferenceSupplied: Boolean(report.independent) }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error("Cannot compare the supplied frozen discovery and reference snapshots.");
    process.exitCode = 1;
  });
}
