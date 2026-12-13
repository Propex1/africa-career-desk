import { collectPublicJobBoard } from "./public-job-boards.ts";
import { normalizeLocation } from "./location.ts";
import type { CollectedVacancy, Source, SourceResult } from "./types.ts";

export interface CollectionResult { result: SourceResult; vacancies: CollectedVacancy[]; failureReason?: string; manualReviewRequired?: boolean; }
const now = () => new Date().toISOString();
const userAgent = { "User-Agent": "AfricaCareerDeskDiscovery/0.1 (local editorial review)" };
const optional = (value: string | undefined) => value && !/^(?:â€”|—|-|n\/?a)$/i.test(value.trim()) ? value : undefined;

export function workableHumanUrl(requisitionId: string): string { return `https://apply.workable.com/afreximbank/j/${requisitionId}/`; }

export async function verifiedWorkableHumanUrl(requisitionId: string): Promise<string | undefined> {
  const url = workableHumanUrl(requisitionId);
  try {
    const response = await fetch(url, { headers: userAgent, redirect: "follow" });
    return response.ok ? url : undefined;
  } catch { return undefined; }
}

function manual(): CollectionResult {
  return { result: "partially_successful", vacancies: [], manualReviewRequired: true, failureReason: "No automated LinkedIn collection is attempted. Public coverage is partial and manual review is required." };
}

async function collectWorkable(source: Source): Promise<CollectionResult> {
  const response = await fetch(source.url, { headers: userAgent });
  if (!response.ok) return { result: "inaccessible", vacancies: [], failureReason: `HTTP ${response.status}` };
  const body = await response.text();
  let invalidRows = 0;
  const rawVacancies = body.split("\n").flatMap((line) => {
    if (!line.includes("/jobs/view/")) return [];
    const cells = line.split("|").map((cell) => cell.trim());
    const detail = /\[View\]\((https:\/\/apply\.workable\.com\/afreximbank\/jobs\/view\/([^\)]+))\.md\)/.exec(line);
    if (!detail || !cells[1]) { invalidRows++; return []; }
    return [{ sourceKey: detail[2], employerId: source.employerId, sourceId: source.id, title: cells[1], department: optional(cells[2]), location: normalizeLocation(cells[3]), employmentType: optional(cells[4]), publishedAt: optional(cells[6]), requisitionId: detail[2], sourceUrl: source.url, sourceType: "Official ATS", evidence: `Official Workable listing: ${cells[1]}`, discoveredAt: now() }];
  });
  const vacancies = await Promise.all(rawVacancies.map(async (vacancy) => {
    const applyUrl = await verifiedWorkableHumanUrl(vacancy.requisitionId ?? vacancy.sourceKey);
    return { ...vacancy, applyUrl, applicationRouteStatus: applyUrl ? "available" as const : "broken" as const };
  }));
  const explicitlyEmpty = /^\s*(?:[-*>]\s*)?(?:no (?:open|current|available) (?:jobs|positions|openings)|there are (?:currently )?no (?:job )?openings)[.!]?\s*$/im.test(body);
  if (invalidRows || (!vacancies.length && !explicitlyEmpty)) {
    return { result: vacancies.length ? "partially_successful" : "parser_error", vacancies, manualReviewRequired: true,
      failureReason: invalidRows ? `${invalidRows} malformed Workable posting rows.` : "Workable feed showed no postings and no explicit empty marker." };
  }
  return { result: vacancies.length ? "successful" : "no_vacancies_found", vacancies };
}

type PulaListing = { id: string; jobOpeningName: string; departmentLabel?: string; employmentStatusLabel?: string; location?: { city?: string; state?: string } };
type PulaDetail = { result?: { jobOpening?: { description?: string; departmentLabel?: string; location?: { city?: string; state?: string }; employmentStatusLabel?: string; jobOpeningShareUrl?: string; datePosted?: string } } };

async function collectPula(source: Source): Promise<CollectionResult> {
  const response = await fetch(source.url, { headers: userAgent });
  if (!response.ok) return { result: "inaccessible", vacancies: [], failureReason: `HTTP ${response.status}` };
  const payload: unknown = await response.json().catch(() => undefined);
  const listings = (payload as { result?: PulaListing[] } | undefined)?.result;
  if (!Array.isArray(listings)) {
    return { result: "parser_error", vacancies: [], failureReason: "BambooHR results array is missing.", manualReviewRequired: true };
  }
  let incomplete = 0;
  const vacancies: CollectedVacancy[] = [];
  for (const listing of listings) {
    const id = String(listing?.id ?? "");
    if (!listing || !/^\d+$/.test(id) || typeof listing.jobOpeningName !== "string" || !listing.jobOpeningName.trim()) {
      incomplete++;
      continue;
    }
    const detailUrl = `https://pula.bamboohr.com/careers/${id}/detail`;
    try {
      const detailResponse = await fetch(detailUrl, { headers: userAgent });
      const opening = detailResponse.ok ? ((await detailResponse.json()) as PulaDetail).result?.jobOpening : undefined;
      if (!opening) incomplete++;
      const location = opening?.location ?? listing.location;
      vacancies.push({ sourceKey: id, employerId: source.employerId, sourceId: source.id, title: listing.jobOpeningName, department: opening?.departmentLabel ?? listing.departmentLabel, location: normalizeLocation(location?.city, location?.state), employmentType: opening?.employmentStatusLabel ?? listing.employmentStatusLabel, requisitionId: id, description: opening?.description?.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(), publishedAt: opening?.datePosted, applyUrl: opening?.jobOpeningShareUrl ?? `https://pula.bamboohr.com/careers/${id}`, applicationRouteStatus: opening?.jobOpeningShareUrl ? "available" : "unknown", sourceUrl: detailUrl, sourceType: "Official ATS", evidence: `Official BambooHR vacancy ${id}: ${listing.jobOpeningName}`, discoveredAt: now() });
    } catch {
      incomplete++;
      vacancies.push({ sourceKey: id, employerId: source.employerId, sourceId: source.id, title: listing.jobOpeningName, department: listing.departmentLabel, location: normalizeLocation(listing.location?.city, listing.location?.state), requisitionId: id, applicationRouteStatus: "unknown", sourceUrl: detailUrl, sourceType: "Official ATS", evidence: `Official BambooHR list entry ${id}: ${listing.jobOpeningName}`, discoveredAt: now() });
    }
  }
  if (incomplete) return { result: vacancies.length ? "partially_successful" : "parser_error", vacancies,
    failureReason: `${incomplete} BambooHR rows were malformed or missing detail evidence.`, manualReviewRequired: true };
  return { result: vacancies.length ? "successful" : "no_vacancies_found", vacancies };
}

interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string };
  content?: string;
}

function greenhouseJob(value: unknown): value is GreenhouseJob {
  if (!value || typeof value !== "object") return false;
  const job = value as Partial<GreenhouseJob>;
  return Number.isSafeInteger(job.id) && typeof job.title === "string" && Boolean(job.title.trim())
    && typeof job.absolute_url === "string" && URL.canParse(job.absolute_url)
    && new URL(job.absolute_url).protocol === "https:";
}

async function collectGreenhouse(source: Source): Promise<CollectionResult> {
  let response: Response;
  try {
    response = await fetch(source.url, { headers: userAgent, signal: AbortSignal.timeout(15000), redirect: "error" });
  } catch (error) {
    return { result: "inaccessible", vacancies: [], failureReason: String(error), manualReviewRequired: true };
  }
  if (!response.ok) {
    const result = response.status === 429 ? "rate_limited" : response.status === 403 ? "blocked" : "inaccessible";
    return { result, vacancies: [], failureReason: `HTTP ${response.status}`, manualReviewRequired: true };
  }
  const payload: unknown = await response.json().catch(() => undefined);
  if (!payload || typeof payload !== "object" || !("jobs" in payload) || !Array.isArray(payload.jobs)) {
    return { result: "parser_error", vacancies: [], failureReason: "Greenhouse jobs array is missing.", manualReviewRequired: true };
  }
  const vacancies: CollectedVacancy[] = [];
  const seen = new Set<number>();
  let invalid = 0;
  const discoveredAt = now();
  for (const job of payload.jobs) {
    if (!greenhouseJob(job) || seen.has(job.id)) {
      invalid++;
      continue;
    }
    seen.add(job.id);
    vacancies.push({
      sourceKey: String(job.id), employerId: source.employerId, sourceId: source.id,
      title: job.title, location: typeof job.location?.name === "string" ? job.location.name : undefined,
      description: typeof job.content === "string" ? job.content : undefined,
      applyUrl: job.absolute_url, applicationRouteStatus: "unknown", sourceUrl: job.absolute_url,
      sourceType: "Official ATS", evidence: `Greenhouse posting ${job.id}: ${job.title}`, discoveredAt,
    });
  }
  if (invalid) return {
    result: vacancies.length ? "partially_successful" : "parser_error", vacancies,
    failureReason: `${invalid} malformed or repeated Greenhouse posting rows.`, manualReviewRequired: true,
  };
  return { result: vacancies.length ? "successful" : "no_vacancies_found", vacancies };
}

export async function collectSource(source: Source): Promise<CollectionResult> {
  if (source.type.startsWith("linkedin")) return manual();
  if (source.type === "official_ats" && source.accessMethod === "http_json"
    && /^https:\/\/boards-api\.greenhouse\.io\/v1\/boards\/[\w-]+\/jobs(?:\?|$)/.test(source.url)) return collectGreenhouse(source);
  const publicBoard = collectPublicJobBoard(source);
  if (publicBoard) return publicBoard;
  if (source.id === "afreximbank-workable") return collectWorkable(source);
  if (source.id === "pula-bamboohr") return collectPula(source);
  if (source.id === "proparco-cornerstone") return { result: "unsupported", vacancies: [], manualReviewRequired: true, failureReason: "Cornerstone public search API has not been verified for unattended collection; manual official-ATS review required." };
  return { result: "unsupported", vacancies: [], manualReviewRequired: true, failureReason: "This source requires manual review." };
}
