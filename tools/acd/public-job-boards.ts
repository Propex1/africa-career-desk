import type { CollectionResult } from "./collectors.ts";
import type { CollectedVacancy, Source, SourceResult } from "./types.ts";

type JsonObject = Record<string, unknown>;
type FetchResult = { data: unknown } | { result: SourceResult; failureReason: string };
type Posting = Pick<CollectedVacancy, "sourceKey" | "title" | "sourceUrl" | "applyUrl" | "description" | "location" | "department" | "employmentType" | "publishedAt">;

const asObject = (value: unknown): JsonObject | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : undefined;
const asText = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value : undefined;
const httpsUrl = (value: unknown): string | undefined => {
  const url = asText(value);
  return url && URL.canParse(url) && new URL(url).protocol === "https:" ? url : undefined;
};
const asCount = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

async function fetchBoard(url: URL): Promise<FetchResult> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "User-Agent": "AfricaCareerDeskDiscovery/0.1 (local editorial review)", Accept: "application/json" },
      signal: AbortSignal.timeout(12000),
      redirect: "manual",
    });
  } catch (error) {
    return { result: "inaccessible", failureReason: error instanceof Error ? error.message : String(error) };
  }
  if (!response.ok) {
    const outcome: Record<number, SourceResult> = { 401: "login_required", 403: "blocked", 429: "rate_limited" };
    return { result: outcome[response.status] ?? "inaccessible", failureReason: `HTTP ${response.status}` };
  }
  try {
    return { data: await response.json() };
  } catch {
    return { result: "parser_error", failureReason: "Response did not contain readable JSON." };
  }
}

function incomplete(vacancies: CollectedVacancy[], result: SourceResult, failureReason: string): CollectionResult {
  return { vacancies, result: vacancies.length ? "partially_successful" : result, failureReason, manualReviewRequired: true };
}

function complete(vacancies: CollectedVacancy[]): CollectionResult {
  return { vacancies, result: vacancies.length ? "successful" : "no_vacancies_found" };
}

function asVacancy(source: Source, posting: Posting): CollectedVacancy {
  return {
    ...posting, employerId: source.employerId, sourceId: source.id, applicationRouteStatus: "unknown",
    sourceType: "Official ATS", evidence: posting.title, discoveredAt: new Date().toISOString(),
  };
}

async function collectAshby(source: Source, url: URL): Promise<CollectionResult> {
  const response = await fetchBoard(url);
  if ("result" in response) return incomplete([], response.result, response.failureReason);
  const jobs = asObject(response.data)?.jobs;
  if (!Array.isArray(jobs)) return incomplete([], "parser_error", "Ashby jobs array is missing.");

  const vacancies = new Map<string, CollectedVacancy>();
  let invalid = 0;
  let missingApply = 0;
  for (const entry of jobs) {
    const job = asObject(entry);
    if (job?.isListed === false) continue;
    const sourceUrl = httpsUrl(job?.jobUrl);
    const title = asText(job?.title);
    const applyUrl = httpsUrl(job?.applyUrl);
    const key = sourceUrl && new URL(sourceUrl).pathname.split("/").filter(Boolean).at(-1);
    if (!key || !sourceUrl || !title) {
      invalid++;
      continue;
    }
    const previous = vacancies.get(key);
    if (previous) {
      if (previous.sourceUrl !== sourceUrl || previous.title !== title || previous.applyUrl !== applyUrl ||
          previous.description !== (asText(job?.descriptionPlain) ?? asText(job?.descriptionHtml))) invalid++;
      continue;
    }
    if (!applyUrl) missingApply++;
    vacancies.set(key, asVacancy(source, {
      sourceKey: key, title, sourceUrl, applyUrl, location: asText(job?.location),
      description: asText(job?.descriptionPlain) ?? asText(job?.descriptionHtml), publishedAt: asText(job?.publishedAt),
      department: asText(job?.department), employmentType: asText(job?.employmentType),
    }));
  }
  const collected = [...vacancies.values()];
  if (invalid || missingApply) return incomplete(collected, "parser_error",
    `${invalid} malformed or conflicting Ashby posting rows and ${missingApply} without an application URL.`);
  return complete(collected);
}

const smartPageSize = 25;
const smartMaxPages = 4;
const smartDetailConcurrency = 4;
const accessRestricted = (result: SourceResult) => ["rate_limited", "login_required", "blocked"].includes(result);

function smartListPosting(key: string, row: JsonObject, detailUrl: URL): Posting {
  const location = asObject(row.location);
  return {
    sourceKey: key, title: asText(row.name)!, sourceUrl: httpsUrl(row.postingUrl) ?? httpsUrl(row.ref) ?? detailUrl.href,
    location: [asText(location?.city), asText(location?.country)].filter(Boolean).join(", ") || undefined,
    publishedAt: asText(row.releasedDate),
  };
}

function smartPosting(detail: unknown, listing: JsonObject, detailUrl: URL): Posting | undefined {
  const job = asObject(detail);
  const key = asText(listing.id);
  const title = asText(job?.name) ?? asText(listing.name);
  if (!job || !key || !title || (job.id !== undefined && job.id !== key)) return undefined;
  const sections = asObject(asObject(job.jobAd)?.sections);
  const description = sections && Object.values(sections).flatMap((section) => {
    const text = asText(asObject(section)?.text);
    return text ? [text] : [];
  }).join("\n\n");
  const base = smartListPosting(key, listing, detailUrl);
  const location = asObject(job.location ?? listing.location);
  return {
    ...base, title, sourceUrl: httpsUrl(job.postingUrl) ?? base.sourceUrl, applyUrl: httpsUrl(job.applyUrl),
    description: description || undefined, publishedAt: asText(job.releasedDate ?? listing.releasedDate),
    location: asText(location?.fullLocation) ?? ([asText(location?.city), asText(location?.country)].filter(Boolean).join(", ") || undefined),
    department: asText(asObject(job.department ?? listing.department)?.label),
    employmentType: asText(asObject(job.typeOfEmployment ?? listing.typeOfEmployment)?.label),
  };
}

async function collectSmartRecruiters(source: Source, url: URL): Promise<CollectionResult> {
  const listings = new Map<string, JsonObject>();
  const vacancies: CollectedVacancy[] = [];
  const issues = new Set<string>();
  let failure: SourceResult = "parser_error";
  let expectedTotal: number | undefined;
  let offset = 0;
  let paginationComplete = false;

  for (let page = 0; page < smartMaxPages; page++) {
    url.searchParams.set("limit", String(smartPageSize));
    url.searchParams.set("offset", String(offset));
    const response = await fetchBoard(url);
    if ("result" in response) {
      failure = response.result;
      issues.add(`SmartRecruiters offset ${offset}: ${response.failureReason}`);
      break;
    }
    const data = asObject(response.data);
    const rows = data?.content;
    const total = asCount(data?.totalFound);
    if (!Array.isArray(rows) || total === undefined || rows.length > smartPageSize ||
        (data?.offset !== undefined && data.offset !== offset)) {
      issues.add(`Invalid SmartRecruiters page at offset ${offset}.`);
      break;
    }
    if (expectedTotal !== undefined && expectedTotal !== total) issues.add("SmartRecruiters total changed during the check.");
    expectedTotal = total;
    let added = 0;
    for (const entry of rows) {
      const row = asObject(entry);
      const key = asText(row?.id);
      if (!row || !key || !/^[\w-]+$/.test(key) || !asText(row.name)) {
        issues.add("SmartRecruiters returned malformed posting rows.");
        continue;
      }
      const previous = listings.get(key);
      if (previous) {
        if (previous.name !== row.name) issues.add("SmartRecruiters returned conflicting names for a posting ID.");
        continue;
      }
      listings.set(key, row);
      added++;
    }
    offset += rows.length;
    if (offset >= total) {
      paginationComplete = offset === total && listings.size === total;
      if (!paginationComplete) issues.add("SmartRecruiters unique posting count differed from totalFound.");
      break;
    }
    if (added === 0) {
      issues.add("SmartRecruiters pagination returned no new posting IDs.");
      break;
    }
  }
  if (!paginationComplete && !issues.size) issues.add(`SmartRecruiters pagination stopped at the ${smartMaxPages}-page pilot limit.`);

  const entries = [...listings];
  const detailUrlFor = (key: string) => new URL(`${url.pathname}/${key}`, url.origin);
  if (accessRestricted(failure)) {
    const partial = entries.map(([key, row]) => asVacancy(source, smartListPosting(key, row, detailUrlFor(key))));
    return incomplete(partial, failure, [...issues].join(" "));
  }
  for (let index = 0; index < entries.length; index += smartDetailConcurrency) {
    const results = await Promise.all(entries.slice(index, index + smartDetailConcurrency).map(async ([key, row]) => {
      const detailUrl = detailUrlFor(key);
      const response = await fetchBoard(detailUrl);
      if ("result" in response) return { kind: "failed" as const, key, detailUrl, row, outcome: response.result, issue: response.failureReason };
      if (asObject(response.data)?.active === false) return { kind: "inactive" as const, key };
      const posting = smartPosting(response.data, row, detailUrl);
      return posting ? { kind: "collected" as const, posting } : { kind: "failed" as const, key, detailUrl, row, outcome: "parser_error" as const, issue: "Invalid posting detail." };
    }));
    let stopDetails = false;
    for (const result of results) {
      if (result.kind === "collected") {
        if (!result.posting.applyUrl || !result.posting.description) issues.add(`SmartRecruiters posting ${result.posting.sourceKey} is missing application or description evidence.`);
        vacancies.push(asVacancy(source, result.posting));
        continue;
      }
      if (result.kind === "inactive") {
        issues.add(`SmartRecruiters posting ${result.key} became inactive during the check.`);
        continue;
      }
      issues.add(`SmartRecruiters posting ${result.key}: ${result.issue}`);
      vacancies.push(asVacancy(source, smartListPosting(result.key, result.row, result.detailUrl)));
      if (accessRestricted(result.outcome)) stopDetails = true;
    }
    if (stopDetails && index + smartDetailConcurrency < entries.length) {
      issues.add("Remaining SmartRecruiters details skipped after access restriction. Listing evidence retained.");
      for (const [key, row] of entries.slice(index + smartDetailConcurrency)) {
        vacancies.push(asVacancy(source, smartListPosting(key, row, detailUrlFor(key))));
      }
      break;
    }
  }
  return issues.size ? incomplete(vacancies, failure, [...issues].join(" ")) : complete(vacancies);
}

// Only provider-documented public JSON routes are eligible for this dispatcher.
export function collectPublicJobBoard(source: Source): Promise<CollectionResult> | undefined {
  if (source.type !== "official_ats" || source.accessMethod !== "http_json" || !URL.canParse(source.url)) return;
  const url = new URL(source.url);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return;
  if (url.hostname === "api.ashbyhq.com" && /^\/posting-api\/job-board\/[\w-]+$/.test(url.pathname)) return collectAshby(source, url);
  if (url.hostname === "api.smartrecruiters.com" && /^\/v1\/companies\/[\w-]+\/postings$/.test(url.pathname)) return collectSmartRecruiters(source, url);
}
