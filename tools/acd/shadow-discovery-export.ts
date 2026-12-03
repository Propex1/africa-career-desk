import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ClassificationEvidence, MonitoringSourceResult } from "../../src/contracts/acd-v2.ts";
import type { Opportunity } from "../../src/types/index.ts";
import { replayDiscoveryReport } from "./discovery-replay.ts";
import { scatecIcimsEvidenceCli } from "./icims-evidence.ts";
import { monitoringResult } from "./monitoring-result.ts";
import { officialShadowExportCli } from "./official-shadow-discovery.ts";
import { sources } from "./registry.ts";
import { retainedShadowExportCli } from "./retained-shadow-discovery.ts";
import type { CollectedVacancy, Source } from "./types.ts";

type CatalogueRecord = Pick<Opportunity, "id" | "sourceUrl" | "applyUrl">;

interface DetailCheck {
  sourceKey: string;
  postingUrl: string;
  checkedAt: string;
  application: "available" | "unknown";
  applicationUrl?: string;
  responsibilities: string[];
  detailExcerpt?: string;
  deadline?: string;
  publishedAt?: string;
  location?: string;
  country?: string;
  note: string;
}

interface SourceSelection {
  upstreamSourceId: string;
  registeredSourceId: string;
  details: DetailCheck[];
}

interface Selection {
  reportSha256: string;
  day: string;
  sources: SourceSelection[];
}

interface VacancyHandoff {
  vacancy: CollectedVacancy;
  captureKey: string;
  previousRevisionId: null;
  evidence: ClassificationEvidence;
  availability: "available" | "unverified";
  country?: string;
  investmentLegalReview: false;
  officialCheck: DetailCheck;
  retainedListing: { sourceId: string; observedAt: string; deadline?: string; applicationUrl?: string };
}

interface ShadowSourceCheck {
  sourceId: string;
  result: MonitoringSourceResult;
  vacancies: VacancyHandoff[];
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const zurichDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" });
const at = (value: string) => Date.parse(value);

function validHttps(value?: string): value is string {
  if (!value || !URL.canParse(value)) return false;
  const parsed = new URL(value);
  return parsed.protocol === "https:" && !parsed.username && !parsed.password;
}

/** Builds Agent B's daily-shadow input using a trusted report and a bounded manual detail-check manifest. */
export function buildShadowDiscoveryBatch(
  rawReport: string,
  catalogue: readonly CatalogueRecord[],
  selection: Selection,
  registry: readonly Source[] = sources,
) {
  if (hash(rawReport) !== selection.reportSha256) throw new Error("Private report differs from the reviewed selection.");
  if (!selection.sources.length || selection.sources.length > 10 ||
      new Set(selection.sources.map(item => item.registeredSourceId)).size !== selection.sources.length ||
      new Set(selection.sources.map(item => item.upstreamSourceId)).size !== selection.sources.length) {
    throw new Error("Use a bounded selection with one check per registered source.");
  }
  const replay = replayDiscoveryReport(rawReport);
  if (zurichDay.format(new Date(replay.completedAt)) !== selection.day || !Array.isArray(catalogue) || !catalogue.length) {
    throw new Error("Use the reviewed Europe/Zurich report day and a non-empty catalogue capture.");
  }
  const runId = `shadow-d-${hash(JSON.stringify([replay.runId, selection]))}`;
  const checks: ShadowSourceCheck[] = selection.sources.map((chosen) => {
    const entry = replay.results.find(item => item.source.id === chosen.upstreamSourceId);
    const source = registry.find(item => item.id === chosen.registeredSourceId);
    if (!entry || !source || source.employerId !== entry.source.employerId || source.url !== entry.source.url ||
        !["official_ats", "official_careers"].includes(source.type)) {
      throw new Error(`Source mapping must preserve registered employer and exact board URL: ${chosen.upstreamSourceId}.`);
    }
    const failed = entry.monitoringResult.outcome === "failed";
    if (chosen.details.length > 10 || (failed ? chosen.details.length > 0 : !chosen.details.length) ||
        new Set(chosen.details.map(item => item.sourceKey)).size !== chosen.details.length) {
      throw new Error(`Invalid retained vacancy selection for ${source.id}.`);
    }
    let checkedAt = entry.monitoringResult.checkedAt;
    const vacancies: VacancyHandoff[] = chosen.details.map((detail) => {
      const original = entry.vacancies.find(item => item.sourceKey === detail.sourceKey);
      if (!original || original.sourceUrl !== detail.postingUrl || !Number.isFinite(at(detail.checkedAt)) ||
          !/(?:Z|[+-]\d{2}:\d{2})$/.test(detail.checkedAt) ||
          at(detail.checkedAt) < at(original.discoveredAt) || zurichDay.format(new Date(detail.checkedAt)) !== selection.day ||
          !["available", "unknown"].includes(detail.application) || !detail.note.trim() ||
          (detail.application === "available" && !validHttps(detail.applicationUrl)) ||
          (detail.applicationUrl !== undefined && !validHttps(detail.applicationUrl))) {
        throw new Error(`Detail check does not match retained official vacancy evidence: ${detail.sourceKey}.`);
      }
      if (at(detail.checkedAt) > at(checkedAt)) checkedAt = detail.checkedAt;
      const description = [original.description, detail.detailExcerpt].filter(Boolean).join("\n\n") || undefined;
      if (!detail.responsibilities.length || detail.responsibilities.some(duty => !duty.trim() || !description?.includes(duty))) {
        throw new Error(`Duty citation is absent from retained vacancy text: ${detail.sourceKey}.`);
      }
      const vacancy: CollectedVacancy = {
        ...original, sourceId: source.id, description, location: original.location ?? detail.location,
        deadline: detail.deadline, publishedAt: detail.publishedAt ?? original.publishedAt,
        applyUrl: detail.applicationUrl ?? original.applyUrl,
        applicationRouteStatus: detail.application, discoveredAt: detail.checkedAt,
      };
      return {
        vacancy, captureKey: hash(JSON.stringify([runId, source.id, detail.sourceKey])), previousRevisionId: null,
        evidence: { summary: original.title, aboutRole: "", responsibilities: detail.responsibilities, requirements: [] },
        availability: detail.application === "available" ? "available" : "unverified",
        country: detail.country, investmentLegalReview: false, officialCheck: detail,
        retainedListing: { sourceId: entry.source.id, observedAt: original.discoveredAt, deadline: original.deadline, applicationUrl: original.applyUrl },
      };
    });
    const result = monitoringResult(runId, source, checkedAt, {
      result: failed ? entry.result : "partially_successful", vacancies: vacancies.map(item => item.vacancy),
      failureReason: failed ? entry.failureReason : [
        `Bounded detail sample: ${vacancies.length} of ${entry.reportedCount} retained board observations; no absence inference.`,
        entry.failureReason,
      ].filter(Boolean).join(" "),
    }, catalogue);
    return { sourceId: source.id, result, vacancies };
  });
  return { day: selection.day, checks };
}

export function shadowDiscoveryExportCli(args: string[]) {
  if (args[0] === "--scatec-icims") return scatecIcimsEvidenceCli(args.slice(1));
  if (args[0] === "--official") return officialShadowExportCli(args.slice(1));
  if (args[0] === "--retained") return retainedShadowExportCli(args.slice(1));
  const [reportPath, cataloguePath, selectionPath] = args;
  if (!reportPath || !cataloguePath || !selectionPath || args.length !== 3) {
    throw new Error("Usage: npm run acd:discover:shadow-batch -- <private-report.json> <catalogue.json> <detail-checks.json>");
  }
  const catalogue = JSON.parse(readFileSync(cataloguePath, "utf8")).records as readonly CatalogueRecord[];
  const selection = JSON.parse(readFileSync(selectionPath, "utf8")) as Selection;
  const batch = buildShadowDiscoveryBatch(readFileSync(reportPath, "utf8"), catalogue, selection);
  process.stdout.write(`${JSON.stringify(batch, null, 2)}\n`);
}
