import { createHash } from "node:crypto";
import type { MonitoringSourceResult } from "../../src/contracts/acd-v2.ts";
import type { Opportunity } from "../../src/types/index.ts";
import type { CollectionResult } from "./collectors.ts";
import { atsRequisitionUrlKey, normalizeUrl } from "./normalize.ts";
import type { CollectedVacancy, Source, SourceResult } from "./types.ts";

type CatalogueRecord = Pick<Opportunity, "id" | "sourceUrl" | "applyUrl">;

const outcomes: Record<SourceResult, MonitoringSourceResult["outcome"]> = {
  successful: "success",
  no_vacancies_found: "success",
  partially_successful: "partial",
  attempted: "failed",
  inaccessible: "failed",
  login_required: "failed",
  rate_limited: "failed",
  blocked: "failed",
  parser_error: "failed",
  unsupported: "manual-review-required",
};

export function vacancyUrlKey(value?: string): string | undefined {
  const url = normalizeUrl(value);
  if (!url) return undefined;
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.pathname === "/") return;
  const requisition = atsRequisitionUrlKey(value);
  if (requisition) return requisition;
  const generic = /\/(?:careers?|apply|jobs?|postings|vacancies|openings|opportunities|recruitment|contact(?:-us)?)(?:\.php|\.html?)?\/?$/i.test(parsed.pathname);
  const hasRequisition = parsed.searchParams.has("career_job_req_id") || /\/jobs\/\d+\/.+\/job$/i.test(parsed.pathname);
  return !generic || hasRequisition ? url : undefined;
}

function catalogueUrlIndex(catalogue: readonly CatalogueRecord[]) {
  const index = new Map<string, Set<string>>();
  for (const record of catalogue) {
    for (const value of [record.sourceUrl, record.applyUrl]) {
      const key = vacancyUrlKey(value);
      if (!key) continue;
      const ids = index.get(key) ?? new Set<string>();
      ids.add(record.id);
      index.set(key, ids);
    }
  }
  return index;
}

function exactCatalogueId(vacancy: CollectedVacancy, index: ReturnType<typeof catalogueUrlIndex>) {
  const matches = new Set([vacancy.sourceUrl, vacancy.applyUrl].flatMap((value) => {
    const url = vacancyUrlKey(value);
    return url ? [...(index.get(url) ?? [])] : [];
  }));
  if (matches.size === 1) return [...matches][0];
}

/** Converts read-only collection evidence to the existing backend handoff DTO. */
export function monitoringResult(
  runId: string,
  source: Source,
  checkedAt: string,
  collection: CollectionResult,
  catalogue: readonly CatalogueRecord[] = [],
): MonitoringSourceResult {
  const index = catalogueUrlIndex(catalogue);
  const outcome = outcomes[collection.result];
  const issues = outcome === "success" ? [] : [`${collection.result}: ${collection.failureReason ?? "Source coverage is incomplete."}`];
  return {
    runId, employerId: source.employerId, sourceUrl: source.url, checkedAt, outcome, issues,
    observations: collection.vacancies.map((vacancy) => {
      const sourceText = [vacancy.title, vacancy.location, vacancy.description].filter(Boolean).join("\n\n");
      const existingOpportunityId = exactCatalogueId(vacancy, index);
      return {
        sourceVacancyKey: vacancy.sourceKey, sourceUrl: vacancy.sourceUrl, fetchedAt: vacancy.discoveredAt,
        contentHash: createHash("sha256").update(sourceText, "utf8").digest("hex"),
        sourceText, ...(existingOpportunityId ? { existingOpportunityId } : {}),
      };
    }),
  };
}
