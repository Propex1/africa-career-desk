import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { Opportunity } from "../../../src/types/index.ts";
import { collectSource } from "../collectors.ts";
import { replayDiscoveryReport } from "../discovery-replay.ts";
import { monitoringResult } from "../monitoring-result.ts";
import { employers, sources } from "../registry.ts";
import type { CollectedVacancy, Source } from "../types.ts";
import { dailyShadowReport, recordDailyShadowMorningCheck, runDailyShadow, type ResearchRunReceipt, type SourceCheck } from "./daily-shadow.ts";
import { loadShadowEditorialPolicy, type ShadowSourceReview } from "./daily-shadow-policy.ts";
import { dbsaSourceId, greenhouseId, readDbsaPosting, supportsOfficialApplication,
  verifyGreenhousePosting, verifyOfficialApplication } from "./official-application.ts";
import type { ApplicationProof, WorkableFormReader } from "./official-application.ts";
import { jsonHash } from "./revisions.ts";
import { CANDIDATE_COUNTRIES, candidateCountryMatchKey } from "./candidate-locations.ts";

const dayInZurich = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" });
const monitorIds = new Map([
  ["afreximbank-workable", "afreximbank-workable-retained"],
  ["verod-bamboohr", "verod-bamboohr"],
  ["meridiam-recruitee", "meridiam-recruitee"],
  ["partech-workable", "partech-workable"],
  ["findev-workable", "findev-workable"],
  ["crossboundary-jazzhr", "crossboundary-jazzhr"],
  ["acumen-greenhouse", "acumen-greenhouse-pilot"],
  ["ebrd-successfactors", "ebrd-successfactors"],
  ["standard-bank-smartrecruiters", "standard-bank-smartrecruiters"],
  ["open-capital-jazzhr", "open-capital-jazzhr"],
]);
export { verifyGreenhousePosting } from "./official-application.ts";
const batchLimit = 3;
const registry = { employers, sources };

type CatalogueRecord = Pick<Opportunity, "id" | "applyUrl" | "sourceUrl">;
const financeWork = /\b(?:investment|capital markets|financ(?:e|ing|ial)|credit|treasury|portfolio|equity|origination|funds?)\b/i;
const otherFunctions = /\b(?:marketing|payroll|financial crime|software|devsecops|teller|facilities|insurance sales)\b/i;
const observedText = (item: CollectedVacancy) => [item.title, item.location, item.description].filter(Boolean).join("\n\n");
const contentHash = (item: CollectedVacancy) => createHash("sha256").update(observedText(item)).digest("hex");

function boundedVacancies(vacancies: CollectedVacancy[]) {
  return [...vacancies].sort((a, b) => a.sourceKey.localeCompare(b.sourceKey)).slice(0, batchLimit);
}

function handoff(source: Source, checkedAt: string, runId: string, vacancies: CollectedVacancy[],
  result: SourceCheck["result"]): SourceCheck {
  return { sourceId: source.id, result, vacancies: vacancies.map(vacancy => ({ vacancy,
    captureKey: jsonHash([runId, source.id, vacancy.sourceKey, checkedAt]), previousRevisionId: null,
    investmentLegalReview: false, evidence: { summary: vacancy.title, aboutRole: "", responsibilities: [], requirements: [] },
  })) };
}

/** Import today's trusted monitor output without upgrading any listing to verified Apply evidence. */
export function monitoredShadowBatch(raw: string, catalogue: CatalogueRecord[], now: Date,
  { verifyApply = false, broad = false } = {}) {
  const replay = replayDiscoveryReport(raw, [], { retainDescriptionLimits: verifyApply });
  const observed = new Date(replay.completedAt);
  const age = now.getTime() - observed.getTime();
  if (age < 0 || age >= 12 * 60 * 60 * 1000) throw new Error("Use a completed monitor report less than 12 hours old");
  const day = dayInZurich.format(observed);
  const checks = replay.results.flatMap(entry => {
    const sourceId = monitorIds.get(entry.source.id) ?? (broad ? entry.source.id : undefined);
    if (!sourceId) return [];
    const source = sources.find(item => item.id === sourceId);
    if (!source || source.employerId !== entry.source.employerId || source.url !== entry.source.url ||
        !(source.type === "official_ats" || broad && source.type === "official_careers")) {
      throw new Error("The monitor route differs from the registered source");
    }
    const limit = broad ? entry.vacancies : boundedVacancies(entry.vacancies);
    const truncated = limit.length !== entry.vacancies.length;
    const vacancies = limit.map(vacancy => ({ ...vacancy, sourceId: source.id }));
    const result = monitoringResult(replay.runId, source, entry.monitoringResult.checkedAt, { ...entry, vacancies,
      result: truncated ? "partially_successful" : entry.result,
      failureReason: [entry.failureReason, truncated ? `Bounded sample of ${limit.length} from ${entry.vacancies.length} retained records.` : null]
        .filter(Boolean).join(" ") || undefined,
    }, catalogue);
    return [handoff(source, entry.monitoringResult.checkedAt, replay.runId, vacancies, result)];
  });
  if (!checks.length) throw new Error("The monitor report has no independently registered pilot source");
  return { day, checks };
}

/** Verify fresh monitor evidence, preserving collection outcomes and the sealed input. */
export async function verifyMonitoredShadowBatch(batch: ReturnType<typeof monitoredShadowBatch>,
  catalogue: CatalogueRecord[], options: { request?: typeof fetch; readWorkableForm?: WorkableFormReader;
    maxChecksPerSource?: number; maxChecks?: number; priorMappedCases?: ReadonlySet<string> } = {}) {
  const summaries: { sourceId: string; collection: SourceCheck["result"]["outcome"]; sampled: number; outcomes: Partial<Record<ApplicationProof["outcome"], number>>; reasons: string[] }[] = [];
  const checks: SourceCheck[] = [];
  const targets = batch.checks.flatMap(({ sourceId, result, vacancies }) => {
    if (!supportsOfficialApplication(sourceId)) return [];
    const known = new Set(result.observations.filter(row => row.existingOpportunityId).map(row => row.sourceVacancyKey));
    return vacancies.map(({ vacancy }) => {
      const key = `${sourceId}/${vacancy.sourceKey}`;
      const priority = known.has(vacancy.sourceKey) ? 3 : options.priorMappedCases?.has(key) ? 0
        : financeWork.test(vacancy.title) && !otherFunctions.test(vacancy.title) ? 1 : 2;
      return { key, sourceId, priority };
    });
  }).sort((a, b) => a.priority - b.priority || a.key.localeCompare(b.key));
  const counts = new Map<string, number>();
  const selected = new Set<string>();
  for (const { key, sourceId } of targets) {
    if (selected.size >= (options.maxChecks ?? Infinity)) break;
    const count = counts.get(sourceId) ?? 0;
    if (count >= (options.maxChecksPerSource ?? Infinity)) continue;
    selected.add(key);
    counts.set(sourceId, count + 1);
  }
  for (const check of batch.checks) {
    if (!supportsOfficialApplication(check.sourceId) || !check.vacancies.length) {
      checks.push(check);
      summaries.push({ sourceId: check.sourceId, collection: check.result.outcome, sampled: check.vacancies.length,
        outcomes: check.vacancies.length ? { unknown: check.vacancies.length } : {},
        reasons: check.vacancies.length ? ["This source has no proven application verifier"] : [] });
      continue;
    }
    const outcomes: Partial<Record<ApplicationProof["outcome"], number>> = {};
    const reasons = new Set<string>();
    const vacancies: SourceCheck["vacancies"][number][] = [];
    const reviews: NonNullable<SourceCheck["sourceReviews"]>[number][] = [];
    for (const item of check.vacancies) {
      if (!selected.has(`${check.sourceId}/${item.vacancy.sourceKey}`)) {
        vacancies.push(item);
        outcomes.unknown = (outcomes.unknown ?? 0) + 1;
        reasons.add("Exact Apply check deferred by the bounded verification limit");
        continue;
      }
      const result = await verifyOfficialApplication(item.vacancy, options);
      outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
      reasons.add(result.reason);
      const verified = result.outcome === "verified" && result.applyUrl;
      const vacancy = verified
        ? { ...item.vacancy, applyUrl: result.applyUrl, deadline: result.deadline ?? item.vacancy.deadline,
          ...(result.description && { description: result.description, descriptionTruncated: false }),
          ...(result.location && { location: result.location }) }
        : item.vacancy;
      const country = verified && result.country
        ? CANDIDATE_COUNTRIES.find(country => candidateCountryMatchKey(country) === candidateCountryMatchKey(result.country!)) : undefined;
      // Keep verified geography with the source receipt so existing classification evidence stays attributable.
      vacancies.push({ ...item, vacancy });
      if (verified || result.availability) reviews.push({
        sourceVacancyKey: vacancy.sourceKey, contentHash: contentHash(vacancy), sourceUrl: vacancy.sourceUrl, checkedAt: result.at,
        identity: "confirmed", availability: result.availability ?? "active", verifiedApplyUrl: verified || null,
        ...(country && vacancy.location && { verifiedCountry: country,
          africa: { basis: "african-location", citation: { ref: "locationDisplay", quote: vacancy.location } } }),
      });
    }
    const source = sources.find(item => item.id === check.sourceId)!;
    // A recovered Apply URL can identify a catalogue duplicate. Reuse the same URL matcher as ordinary intake.
    const { observations } = monitoringResult(check.result.runId, source, check.result.checkedAt,
      { result: "successful", vacancies: vacancies.map(item => item.vacancy) }, catalogue);
    checks.push({ ...check, vacancies, result: { ...check.result, observations }, sourceReviews: reviews });
    summaries.push({ sourceId: check.sourceId, collection: check.result.outcome, sampled: vacancies.length, outcomes, reasons: [...reasons] });
  }
  return { batch: { ...batch, checks }, summaries };
}

/** Recheck high-signal vacancies from a sealed capture without recollecting employer inventories. */
export function heldOfficialVacancies(batch: ReturnType<typeof monitoredShadowBatch>, cycleId: string, retained: ReadonlySet<string>) {
  const targets = batch.checks.filter(check => supportsOfficialApplication(check.sourceId)).flatMap(check =>
    check.vacancies.filter(({ vacancy }) => financeWork.test(vacancy.title) && !otherFunctions.test(vacancy.title)
      && retained.has(`${check.sourceId}/${vacancy.sourceKey}`))
      .map(({ vacancy }) => ({ key: `${check.sourceId}/${vacancy.sourceKey}`,
        priority: /\b(?:investment banking|structured trade|portfolio manager|investment manager|investment director)\b/i.test(vacancy.title) ? 0 : 1 })));
  targets.sort((a, b) => a.priority - b.priority || a.key.localeCompare(b.key));
  const selected = new Set(targets.slice(0, 32).map(item => item.key));
  return { ...batch, checks: batch.checks.flatMap(check => {
    const vacancies = check.vacancies.filter(({ vacancy }) => selected.has(`${check.sourceId}/${vacancy.sourceKey}`))
      .map(item => ({ ...item, captureKey: jsonHash([item.captureKey, cycleId]) }));
    if (!vacancies.length) return [];
    return [{ ...check, vacancies, result: { ...check.result, outcome: "partial" as const,
      issues: [...check.result.issues, "Targeted follow-up of previously held official vacancies."],
      observations: check.result.observations.filter(row => selected.has(`${check.sourceId}/${row.sourceVacancyKey}`)) } }];
  }) };
}

/** Import named official details found during research without claiming an entire inventory check. */
export async function followUpOfficialVacancies(urls: string[], catalogue: CatalogueRecord[], request: typeof fetch = fetch) {
  if (!urls.length || urls.length > 15 || new Set(urls).size !== urls.length) {
    throw new Error("Supply between one and 15 distinct official vacancy links");
  }
  const source = sources.find(entry => entry.id === dbsaSourceId)!;
  const vacancies: CollectedVacancy[] = [];
  const reviews: ShadowSourceReview[] = [];
  const outcomes: Partial<Record<ApplicationProof["outcome"], number>> = {};
  const reasons = new Set<string>();
  for (const sourceUrl of urls) {
    const { reference, title, proof } = await readDbsaPosting(sourceUrl, undefined, request);
    outcomes[proof.outcome] = (outcomes[proof.outcome] ?? 0) + 1;
    reasons.add(proof.reason);
    if (proof.outcome !== "verified" || !reference || !title || !proof.applyUrl || !proof.location || !proof.country) continue;
    const vacancy: CollectedVacancy = { sourceKey: jsonHash([source.employerId, `req:${reference}`]),
      employerId: source.employerId, sourceId: source.id, title, requisitionId: reference, location: proof.location,
      description: proof.description, deadline: proof.deadline, sourceUrl, applyUrl: proof.applyUrl, sourceType: "Official ATS",
      evidence: `DBSA exact posting ${reference}: ${title}`, discoveredAt: proof.at };
    vacancies.push(vacancy);
    reviews.push({ sourceVacancyKey: vacancy.sourceKey, contentHash: contentHash(vacancy), sourceUrl,
      checkedAt: proof.at, identity: "confirmed", availability: "active", verifiedApplyUrl: proof.applyUrl,
      verifiedCountry: proof.country, africa: { basis: "african-location", citation: { ref: "locationDisplay", quote: proof.location } } });
  }
  const checkedAt = new Date().toISOString();
  const runId = `official-detail-${jsonHash([checkedAt, urls])}`;
  const result = monitoringResult(runId, source, checkedAt, { result: "partially_successful", vacancies,
    failureReason: "Named official vacancy checks only. The full employer inventory was not rechecked." }, catalogue);
  return { batch: { day: dayInZurich.format(new Date(checkedAt)), cycleId: jsonHash(runId),
    checks: [{ ...handoff(source, checkedAt, runId, vacancies, result), sourceReviews: reviews }] }, outcomes, reasons: [...reasons] };
}

export async function collectHostedGreenhouse(catalogue: CatalogueRecord[]) {
  const source = sources.find(item => item.id === greenhouseId);
  if (!source || source.url !== "https://boards-api.greenhouse.io/v1/boards/acumen/jobs?content=true") {
    throw new Error("The pilot Greenhouse board is no longer registered at the expected endpoint");
  }
  const collection = await collectSource({ ...source, accessMethod: "http_json" });
  if (!collection.vacancies.length && !["successful", "no_vacancies_found"].includes(collection.result)) {
    throw new Error(`Pilot list collection returned ${collection.result}; the Zurich day remains open for another attempt`);
  }
  const vacancies = boundedVacancies(collection.vacancies).map(item => ({ ...item, requisitionId: item.sourceKey }));
  const checks = await Promise.all(vacancies.map(async vacancy => ({ vacancy, proof: await verifyGreenhousePosting(vacancy) })));
  const checkedAt = new Date().toISOString();
  const issues = checks.filter(item => item.proof.outcome !== "verified").map(item => item.proof.reason);
  if (vacancies.length < collection.vacancies.length) issues.push(`Bounded sample of ${vacancies.length} from ${collection.vacancies.length}.`);
  const runId = `operational-greenhouse-${checkedAt}`;
  const result = monitoringResult(runId, source, checkedAt, { ...collection, vacancies,
    result: vacancies.length && issues.length ? "partially_successful" : collection.result,
    failureReason: [collection.failureReason, ...new Set(issues)].filter(Boolean).join(" ") || undefined,
  }, catalogue);
  const out = handoff(source, checkedAt, runId, vacancies, result);
  out.sourceReviews = checks.flatMap(({ vacancy, proof }) => proof.outcome === "verified" ? [{
    sourceVacancyKey: vacancy.sourceKey, contentHash: contentHash(vacancy), sourceUrl: vacancy.sourceUrl, checkedAt: proof.at,
    identity: "confirmed", availability: "active", verifiedApplyUrl: vacancy.applyUrl!,
  }] : []);
  return { day: dayInZurich.format(new Date(checkedAt)), checks: [out] };
}

export async function runHostedShadow(storage: Pool, batch: { day: string; cycleId?: string; checks: SourceCheck[]; research?: ResearchRunReceipt },
  now = new Date(), { earlyRelevance = false } = {}) {
  for (const check of batch.checks) for (const item of check.vacancies) {
    const { rows: [prior] } = await storage.query<{ revision: string | null }>(`
      SELECT CASE WHEN r.id IS NULL THEN d.current_revision ELSE r.previous_revision END AS revision
      FROM acd.editorial_discoveries d LEFT JOIN acd.editorial_discovery_revisions r ON r.discovery_id=d.id AND r.capture_key=$3
      WHERE d.source_id=$1 AND d.source_key=$2`, [check.sourceId, item.vacancy.sourceKey, item.captureKey]);
    item.previousRevisionId = prior?.revision ?? null;
  }
  const policy = await loadShadowEditorialPolicy();
  const state = await runDailyShadow(storage, { ...batch, registry, policy, now, earlyRelevance });
  return { state, report: await dailyShadowReport(storage, batch.day, now, batch.cycleId) };
}

export async function recheckHostedVacancies(storage: Pool, day: string,
  options: { request?: typeof fetch; readWorkableForm?: WorkableFormReader; cycleId?: string } = {}, now = new Date()) {
  const nextDay = new Date(Date.parse(day + "T00:00:00Z") + 86_400_000).toISOString().slice(0, 10);
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Zurich", hour: "2-digit", hourCycle: "h23" }).format(now);
  if (dayInZurich.format(now) !== nextDay || Number(hour) < 7 || Number(hour) >= 18) {
    throw new Error("Run the morning check from 07:00 to 18:00 Zurich time on the next day");
  }
  const report = await dailyShadowReport(storage, day, now, options.cycleId);
  const targets = report.morningCheckTargets.filter(target => target.applyUrl && supportsOfficialApplication(target.sourceId)).slice(0, 32);
  const outcomes: Record<string, number> = {};
  for (const target of targets) {
    const { sourceUrl, applyUrl, ...binding } = target;
    const { rows: [row] } = await storage.query<{ title: string; location: string | null; description: string | null; deadline: string | null;
      employer: string; source_type: string; source_evidence: string; discovered_at: string }>(`
      SELECT payload#>>'{classificationInput,title}' AS title,
        CASE WHEN payload#>'{provenance,locationVerification}' IS NULL THEN payload->>'locationDisplay' END AS location,
        payload#>>'{provenance,description}' AS description,payload#>>'{provenance,officialDeadline}' AS deadline,
        payload#>>'{provenance,employerId}' AS employer,payload#>>'{provenance,sourceType}' AS source_type,
        payload#>>'{provenance,sourceEvidence}' AS source_evidence,payload#>>'{provenance,discoveredAt}' AS discovered_at
      FROM acd.editorial_discovery_revisions WHERE id=$1`, [target.revisionId]);
    if (!row) throw new Error("The verification target no longer exists");
    const vacancy: CollectedVacancy = { title: row.title, location: row.location ?? undefined, description: row.description ?? undefined,
      sourceId: binding.sourceId, requisitionId: binding.requisitionId, sourceUrl, applyUrl: applyUrl ?? undefined,
      sourceKey: binding.sourceVacancyKey, employerId: row.employer, sourceType: row.source_type,
      evidence: row.source_evidence, discoveredAt: row.discovered_at };
    const proof = await verifyOfficialApplication(vacancy, options);
    const deadlineMatches = (proof.deadline ?? null) === row.deadline;
    const verified = proof.outcome === "verified" && proof.applyUrl === applyUrl && deadlineMatches;
    const outcome = verified ? "verified" : proof.outcome !== "verified" ? proof.outcome : row.deadline ? "unknown" : "conflicting";
    const reason = proof.outcome !== "verified" || verified ? proof.reason : row.deadline
      ? "The official check did not independently confirm the stored deadline" : "The exact official Apply destination changed";
    const saved = await recordDailyShadowMorningCheck(storage, { ...binding, day, cycleId: report.cycleId, outcome, checkedAt: proof.at,
      reason,
      checkKey: jsonHash([binding.caseId, binding.recordRevision, proof.at]),
      ...(verified && { verification: { sourceCheckedAt: proof.at, applyCheckedAt: proof.at, sourceUrl,
        applyUrl: applyUrl!, requisitionId: binding.requisitionId, contentHash: contentHash(vacancy), deadline: row.deadline } }),
    }, registry);
    outcomes[saved.outcome] = (outcomes[saved.outcome] ?? 0) + 1;
  }
  return { checked: targets.length, deferred: report.morningCheckTargets.length - targets.length, outcomes,
    proposedMorningBatch: (await dailyShadowReport(storage, day, now, report.cycleId)).proposedMorningBatch.length };
}
