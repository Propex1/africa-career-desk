import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { sources } from "./registry.ts";

const indexUrl = "https://www.scatec.com/en/career/vacant-positions/";
const atsOrigin = "https://careers-scatec.icims.com";
const maxPages = 10;
const maxDetails = 10;
const maxTextLength = 200_000;

interface RenderedPage {
  url: string;
  text: string;
}

interface CheckedPage extends RenderedPage {
  checkedAt: string;
}

interface SelectedPosting {
  sourceKey: string;
  detail: CheckedPage;
  apply?: CheckedPage & { requestedUrl: string };
}

interface Capture {
  index: RenderedPage;
  listingPages: RenderedPage[];
  postings: SelectedPosting[];
}

interface RetainedObservation {
  sourceVacancyKey: string;
  sourceUrl: string;
  sourceText: string;
  contentHash: string;
}

interface RetainedCheck {
  sourceId: string;
  result: { observations: RetainedObservation[] };
  vacancies: Array<{ vacancy: {
    sourceKey: string;
    title: string;
    location?: string;
    description?: string;
    sourceUrl: string;
    applyUrl?: string;
    requisitionId?: string;
    deadline?: string;
  } }>;
}

function pageLines(page: RenderedPage | undefined) {
  if (!page || typeof page.text !== "string" || page.text.length > maxTextLength) return [];
  return page.text.split(/\r?\n/).map(line => line.replace(/^L\d+:\s?/, "").trim());
}

function atsUrl(value?: string) {
  if (typeof value !== "string" || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.origin !== atsOrigin || url.username || url.password || url.hash) return;
  return url;
}

function postingPath(value?: string) {
  const url = atsUrl(value);
  const route = url && /^\/jobs\/(\d+)\/([^/]+)\/(job|login)\/?$/.exec(url.pathname);
  if (!url || !route) return;
  try {
    return { url, id: route[1], slug: decodeURIComponent(route[2]), step: route[3] };
  } catch {
    return;
  }
}

function time(value: string) {
  return typeof value === "string" && /T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
}

function nextValue(lines: string[], label: string) {
  const at = lines.indexOf(label);
  return at === -1 ? undefined : lines.slice(at + 1).find(Boolean);
}

function collectListings(capture: Capture) {
  const issues = new Set<string>();
  const listings = new Map<string, { requisitionId: string; title: string }>();
  const repeated = new Set<string>();
  const visited = new Set<number>();
  let announcedPages: number | undefined;

  const indexLines = capture.index?.url === indexUrl ? pageLines(capture.index) : [];
  const indexCount = indexLines.filter(line => /^【\d+†.+†careers-scatec\.icims\.com】$/.test(line)).length;
  if (!indexCount) issues.add("Official career index has no readable iCIMS vacancy links.");
  const indexHasMore = indexLines.some(line => /\bload more\b/i.test(line));

  for (const page of capture.listingPages) {
    const url = atsUrl(page.url);
    const lines = pageLines(page);
    const heading = lines.find(line => /^## Search Results Page \d+ of \d+$/i.test(line));
    const [, number, total] = heading?.match(/(\d+) of (\d+)$/) ?? [];
    const current = Number(number);
    const count = Number(total);
    const offset = url?.searchParams.get("pr") ?? "0";
    if (!url || url.pathname !== "/jobs/search" || !/^\d+$/.test(offset) || Number(offset) !== current - 1 ||
        !Number.isInteger(current) || current < 1 || count < current || count > maxPages ||
        (announcedPages !== undefined && count !== announcedPages) || visited.has(current)) {
      issues.add("A search page has an invalid, repeated or inconsistent page number.");
      continue;
    }
    announcedPages = count;
    visited.add(current);
    const rows = lines.join("\n").split(/(?=^\* 【\d+†Job Title )/m).slice(1);
    if (!rows.length) issues.add(`Page ${current} has no readable job rows.`);
    for (const row of rows) {
      const title = /^\* 【\d+†Job Title (.+?)】/.exec(row)?.[1];
      const requisition = /^ID\s*\n(\d{4}-(\d+))$/m.exec(row);
      if (!title?.trim() || !requisition) {
        issues.add(`Page ${current} has a missing requisition or title.`);
        continue;
      }
      const [, requisitionId, key] = requisition;
      if (listings.has(key) || repeated.has(key)) {
        issues.add(`Page ${current} has a repeated requisition.`);
        listings.delete(key);
        repeated.add(key);
        continue;
      }
      listings.set(key, { requisitionId, title });
    }
  }

  if (!announcedPages || visited.size !== announcedPages) issues.add("The iCIMS page sequence is incomplete.");
  if (indexCount && indexCount !== listings.size) issues.add("Employer-index count and unique iCIMS requisition count differ.");
  return {
    listings,
    issues: [...issues],
    index: { linksVisible: indexCount, loadMoreVisible: indexHasMore },
    pagination: { checked: [...visited].sort((first, second) => first - second), reported: announcedPages ?? null },
  };
}

function readPosting(posting: SelectedPosting, listing?: { requisitionId: string }) {
  const { sourceKey, detail, apply } = posting;
  const source = postingPath(detail.url);
  const lines = pageLines(detail);
  const requisitionId = nextValue(lines, "Job ID");
  const title = lines.find(line => /^# \S/.test(line))?.slice(2);
  const location = nextValue(lines, "Location : City");
  const hasApply = lines.some(line => /【\d+†Apply for this job online Apply】/.test(line));
  const detailAt = time(detail.checkedAt);
  if (source?.step !== "job" || source.id !== sourceKey || !requisitionId ||
      !/^\d{4}-\d+$/.test(requisitionId) || !requisitionId.endsWith(`-${sourceKey}`) || !title || !Number.isFinite(detailAt)) {
    return { sourceKey, source: "unknown" as const, application: "unknown" as const, listed: false,
      applicationEntryVisible: false, reason: "Official detail is missing, unreadable or does not show the selected requisition." };
  }

  const requested = postingPath(apply?.requestedUrl);
  const destination = postingPath(apply?.url);
  const entry = pageLines(apply);
  const applyAt = apply ? time(apply.checkedAt) : NaN;
  const applicationEntryVisible = Boolean(apply && hasApply && applyAt >= detailAt && requested?.id === sourceKey &&
    requested.slug === source.slug && requested.step === "job" && requested.url.searchParams.get("apply") === "yes" &&
    requested.url.searchParams.get("mode") === "apply" && destination?.step === "login" && destination.id === sourceKey &&
    destination.slug === source.slug && entry.includes("# Enter Your Information") && entry.includes("Email [Input]"));
  const listed = listing?.requisitionId === requisitionId;
  const verified = listed && applicationEntryVisible;
  return {
    sourceKey, source: "visible" as const, requisitionId, title, location, sourceUrl: detail.url,
    listed, applicationEntryVisible,
    application: verified ? "requisition-specific-sign-in" as const : "unknown" as const,
    applyUrl: verified ? apply?.url : undefined,
    reason: !listed ? "The detail's requisition was absent or inconsistent in the paginated iCIMS listing."
      : verified ? "The public Apply action led to the same requisition's sign-in or email entry page."
      : "The public Apply action did not establish same-requisition application access.",
  };
}

function attest(posting: SelectedPosting, reading: ReturnType<typeof readPosting>, retained?: RetainedCheck) {
  if (reading.source !== "visible" || reading.application !== "requisition-specific-sign-in" || !posting.apply) return;
  const previous = retained?.vacancies.find(item => item.vacancy.sourceKey === reading.sourceKey)?.vacancy;
  const observation = retained?.result.observations.find(item => item.sourceVacancyKey === reading.sourceKey);
  const lines = pageLines(posting.detail);
  if (!previous?.description || !observation || previous.title !== reading.title || previous.location !== reading.location ||
      previous.sourceUrl !== reading.sourceUrl || observation.sourceUrl !== reading.sourceUrl ||
      previous.requisitionId !== reading.requisitionId || previous.applyUrl !== reading.applyUrl || previous.deadline ||
      /\b(?:closing date|application deadline|apply by)\b/i.test(lines.join(" ")) ||
      !lines.join(" ").includes(previous.description)) return;
  const sourceText = [reading.title, reading.location, previous.description].filter(Boolean).join("\n\n");
  const contentHash = createHash("sha256").update(sourceText).digest("hex");
  if (sourceText !== observation.sourceText || contentHash !== observation.contentHash) return;

  return {
    sourceKey: reading.sourceKey,
    sourceCheckedAt: posting.detail.checkedAt,
    applyCheckedAt: posting.apply.checkedAt,
    sourceUrl: reading.sourceUrl,
    applyUrl: reading.applyUrl,
    requisitionId: reading.requisitionId,
    contentHash,
    deadline: null,
  };
}

/** Reads a bounded public-page capture. This collector neither fetches URLs nor emits an editorial decision. */
export function collectScatecIcims(capture: Capture, prior?: { checks: RetainedCheck[] }) {
  const source = sources.find(item => item.url === indexUrl && item.id === "registry-employer-309-scatec-careers");
  if (!source) throw new Error("The registered Scatec source is missing.");
  if (!Array.isArray(capture.listingPages) || capture.listingPages.length > maxPages ||
      !Array.isArray(capture.postings) || capture.postings.length > maxDetails ||
      new Set(capture.postings.map(posting => posting.sourceKey)).size !== capture.postings.length) {
    throw new Error("Provide a bounded capture with distinct detail checks.");
  }
  const board = collectListings(capture);
  const retained = prior?.checks.find(check => check.sourceId === source.id);
  const details = capture.postings.map(posting => readPosting(posting, board.listings.get(posting.sourceKey)));
  const attestations = capture.postings.flatMap((posting, index) => attest(posting, details[index], retained) ?? []);
  const counts = {
    uniqueListings: board.listings.size,
    detailAttempted: details.length,
    detailVisible: details.filter(detail => detail.source === "visible").length,
    listedDetailMatches: details.filter(detail => detail.listed).length,
    applyFollowed: capture.postings.filter(posting => posting.apply).length,
    applyEntryVisible: details.filter(detail => detail.applicationEntryVisible).length,
    applyVerified: details.filter(detail => detail.application === "requisition-specific-sign-in").length,
  };
  const issues = [...board.issues];
  if (board.index.loadMoreVisible) issues.push("The employer index has an independent Load more control.");
  if (counts.detailVisible !== counts.uniqueListings || counts.applyVerified !== counts.uniqueListings) {
    issues.push("Detail and Apply coverage are limited to the selected observations.");
  }
  if (!counts.uniqueListings) issues.push("Unavailable listings do not establish closure.");
  return {
    sourceId: source.id,
    outcome: counts.uniqueListings ? "partial" : "failed",
    index: board.index,
    pagination: board.pagination,
    listings: [...board.listings].map(([sourceKey, listing]) => ({ sourceKey, ...listing })),
    counts, issues, details, attestations,
  };
}

export function scatecIcimsEvidenceCli(args: string[]) {
  const [capturePath, retainedPath] = args;
  if (!capturePath || args.length > 2) {
    throw new Error("Usage: npm run acd:discover:shadow-batch -- --scatec-icims <public-page-capture.json> [private-retained-batch.json]");
  }
  const capture = JSON.parse(readFileSync(capturePath, "utf8")) as Capture;
  const prior = retainedPath ? JSON.parse(readFileSync(retainedPath, "utf8")) as { checks: RetainedCheck[] } : undefined;
  const output = collectScatecIcims(capture, prior);
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  if (output.outcome === "failed") process.exitCode = 1;
}
