import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ClassificationEvidence } from "../../src/contracts/acd-v2.ts";
import type { Opportunity } from "../../src/types/index.ts";
import { monitoringResult } from "./monitoring-result.ts";
import { sources } from "./registry.ts";
import type { CollectedVacancy, Source } from "./types.ts";

type CatalogueRecord = Pick<Opportunity, "id" | "sourceUrl" | "applyUrl">;
type ApplicationCheck = "role-specific-sign-in" | "role-specific-form" | "generic-redirect" | "unverified" | "not-checked";

interface PostingCheck {
  key: string;
  url: string;
  title: string;
  location: string;
  country: string;
  requisitionId?: string;
  publishedAt?: string;
  deadline?: string;
  duties: string[];
  context: string;
  application: { check: ApplicationCheck; url?: string; note: string };
  retainPriorText?: true;
  investmentLegalReview?: boolean;
}

interface BoardCheck {
  sourceId: string;
  boardUrl: string;
  checkedAt: string;
  result: "partially_successful" | "inaccessible" | "blocked" | "parser_error";
  listed: number | null;
  boardTotal: number | null;
  detailAttempts: number;
  note: string;
  postings: PostingCheck[];
}

interface Selection {
  day: string;
  catalogueSha256: string;
  priorBatchSha256?: string;
  checks: BoardCheck[];
}

interface PriorBatch {
  day: string;
  checks: Array<{ sourceId: string; vacancies: Array<{ vacancy: CollectedVacancy }> }>;
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
// Preserve the exact reviewed 1 December rehearsal input. Later captures must supply an explicit flag per role.
const reviewedSampleHash = "d2fe1b44ad51685337ff85f770ef82249d62c850d8e1add15dfb18a03cfb0e18";
const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" });

function https(value?: string) {
  if (!value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password;
}

function dateOnly(value?: string) {
  if (value === undefined) return true;
  const time = Date.parse(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** Exports manually verified official evidence without treating a bounded check as complete source coverage. */
export function buildOfficialShadowBatch(
  selection: Selection,
  rawCatalogue: string,
  rawPriorBatch?: string,
  registry: readonly Source[] = sources,
) {
  if (hash(rawCatalogue) !== selection.catalogueSha256) throw new Error("Catalogue differs from the reviewed capture.");
  const { records } = JSON.parse(rawCatalogue) as { records: CatalogueRecord[] };
  if (!Array.isArray(records) || !records.length) throw new Error("Supply a non-empty catalogue capture.");
  if (selection.priorBatchSha256 !== (rawPriorBatch === undefined ? undefined : hash(rawPriorBatch))) {
    throw new Error("Previous handoff differs from the reviewed capture.");
  }
  const prior = rawPriorBatch === undefined ? undefined : JSON.parse(rawPriorBatch) as PriorBatch;
  if (prior && prior.day >= selection.day) throw new Error("Previous capture must precede the new observation day.");
  if (!selection.checks.length || selection.checks.length > 10 ||
      new Set(selection.checks.map(board => board.sourceId)).size !== selection.checks.length) {
    throw new Error("Use a bounded selection with one check per registered source.");
  }

  const selectionHash = hash(JSON.stringify(selection));
  const runId = `shadow-d-${selectionHash}`;
  const checks = selection.checks.map(board => {
    const source = registry.find(item => item.id === board.sourceId);
    if (!source || source.url !== board.boardUrl || !["official_ats", "official_careers"].includes(source.type)) {
      throw new Error(`Use the registered official board URL for ${board.sourceId}.`);
    }
    const checkedAt = Date.parse(board.checkedAt);
    if (!Number.isFinite(checkedAt) || !/(?:Z|[+-]\d{2}:\d{2})$/.test(board.checkedAt) ||
        localDay.format(new Date(checkedAt)) !== selection.day || !board.note.trim() ||
        !["partially_successful", "inaccessible", "blocked", "parser_error"].includes(board.result)) {
      throw new Error(`Invalid dated check for ${board.sourceId}.`);
    }
    const details = board.postings.length;
    if ((board.result === "partially_successful" ? details === 0 : details !== 0) || details > 10 ||
        new Set(board.postings.map(posting => posting.key)).size !== details ||
        new Set(board.postings.map(posting => posting.url)).size !== details ||
        ![board.listed, board.boardTotal].every(value => value === null || Number.isSafeInteger(value) && value >= 0) ||
        !Number.isSafeInteger(board.detailAttempts) || board.detailAttempts < details ||
        (board.listed !== null && board.listed < board.detailAttempts) ||
        (board.boardTotal !== null && board.listed !== null && board.boardTotal < board.listed)) {
      throw new Error(`Invalid coverage or duplicate vacancy evidence for ${board.sourceId}.`);
    }
    const vacancies = board.postings.map(posting => {
      const { application } = posting;
      if (typeof posting.investmentLegalReview !== "boolean" && selectionHash !== reviewedSampleHash) {
        throw new Error(`Resolve and record Investment Legal review explicitly before exporting ${posting.key}.`);
      }
      const available = application.check === "role-specific-sign-in" || application.check === "role-specific-form";
      if (!posting.key.trim() || !posting.title.trim() || !posting.location.trim() || !posting.country.trim() ||
          !https(posting.url) || !posting.duties.length || posting.duties.some(duty => !duty.trim()) ||
          !dateOnly(posting.deadline) || !dateOnly(posting.publishedAt) ||
          !["role-specific-sign-in", "role-specific-form", "generic-redirect", "unverified", "not-checked"].includes(application.check) ||
          !application.note.trim() || (available && !https(application.url)) ||
          (application.url !== undefined && !https(application.url))) {
        throw new Error(`Invalid official detail or application evidence for ${posting.key}.`);
      }
      const historic = posting.retainPriorText
        ? prior?.checks.find(check => check.sourceId === source.id)?.vacancies.find(item => item.vacancy.sourceKey === posting.key)?.vacancy
        : undefined;
      if (posting.retainPriorText && (!historic || historic.employerId !== source.employerId ||
          historic.sourceUrl !== posting.url || historic.title !== posting.title || historic.location !== posting.location ||
          historic.requisitionId !== posting.requisitionId ||
          !posting.duties.every(duty => historic.description?.includes(duty)))) {
        throw new Error(`Current check does not match prior vacancy evidence for ${posting.key}.`);
      }
      const description = historic?.description ?? posting.duties.join("\n\n");
      const vacancy: CollectedVacancy = {
        sourceKey: posting.key, sourceId: source.id, employerId: source.employerId, sourceType: source.type,
        title: posting.title, location: posting.location, requisitionId: posting.requisitionId,
        publishedAt: posting.publishedAt, deadline: posting.deadline, sourceUrl: posting.url,
        description, applyUrl: application.url, applicationRouteStatus: available ? "available" : "unknown",
        evidence: `${posting.url} — ${posting.context} ${application.note}`, discoveredAt: board.checkedAt,
      };
      const evidence: ClassificationEvidence = {
        summary: posting.title, aboutRole: "", responsibilities: posting.duties, requirements: [],
      };
      return {
        vacancy, evidence, captureKey: hash(JSON.stringify([runId, source.id, posting.key])), previousRevisionId: null,
        availability: available ? "available" as const : "unverified" as const, country: posting.country,
        investmentLegalReview: posting.investmentLegalReview ?? false, officialCheck: posting,
      };
    });
    const inspected = board.postings.filter(posting => posting.application.check !== "not-checked").length;
    const verified = vacancies.filter(item => item.availability === "available").length;
    const coverage = `Listings ${board.listed ?? "unknown"} of ${board.boardTotal ?? "unknown"}, details ${details} of ${board.detailAttempts} attempted, Apply checks ${inspected} of ${details} details (${verified} verified).`;
    const result = monitoringResult(runId, source, board.checkedAt, {
      result: board.result, vacancies: vacancies.map(item => item.vacancy),
      failureReason: `${coverage} ${board.note}`,
    }, records);
    return { sourceId: source.id, result, vacancies };
  });
  return { day: selection.day, checks };
}

export function officialShadowExportCli(args: string[]) {
  const [cataloguePath, selectionPath, priorPath] = args;
  if (!cataloguePath || !selectionPath || args.length > 3) {
    throw new Error("Usage: npm run acd:discover:shadow-batch -- --official <catalogue.json> <official-checks.json> [prior-handoff.json]");
  }
  const batch = buildOfficialShadowBatch(
    JSON.parse(readFileSync(selectionPath, "utf8")) as Selection,
    readFileSync(cataloguePath, "utf8"),
    priorPath && readFileSync(priorPath, "utf8"),
  );
  process.stdout.write(`${JSON.stringify(batch, null, 2)}\n`);
}
