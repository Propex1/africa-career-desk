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
  checkedAt?: string;
  status?: number;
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
  index: RenderedPage & { visiblePostingUrls?: string[] };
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
  if (!page || typeof page.text !== "string" || page.text.length > maxTextLength ||
      (page.status !== undefined && (page.status < 200 || page.status >= 300))) return [];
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

function time(value?: string) {
  return typeof value === "string" && /T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
}

function provenance(page: RenderedPage) {
  return {
    checkedAt: Number.isFinite(time(page.checkedAt)) ? page.checkedAt ?? null : null,
    readerCrawlLabel: /Crawled: ([^;\n]+);/.exec(page.text)?.[1] ?? null,
  };
}

function titleKey(value: string) {
  return value.normalize("NFKC").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
}

function dutySection(page: RenderedPage) {
  const lines = pageLines(page);
  const heading = (line: string) => line.replace(/^#+\s*/, "").replace(/[’‘]/g, "'").toLowerCase();
  const start = lines.findIndex(line => /^(?:what you'll be doing|key responsibilities|main responsibilities)$/.test(heading(line)));
  const end = lines.findIndex((line, index) => index > start && /^(?:what you'll (?:gain|bring)|experience and qualifications|options)$/.test(heading(line)));
  if (start < 0 || end <= start + 1) return;
  const slice = page.text.split(/\r?\n/).slice(start, end + 1);
  const numbered = slice.flatMap(line => /^L(\d+):/.exec(line)?.[1] ?? []).map(Number);
  if (numbered.length && (numbered.length !== slice.length || numbered.some((value, index) => value !== numbered[0] + index))) return;
  const duties = lines.slice(start + 1, end).filter(Boolean).map(line => line.replace(/^[-*]\s+/, "").replace(/\s+/g, " "));
  if (!duties.length) return;
  const text = duties.join("\n");
  return { scope: "full-visible-duties-section" as const, duties, text, hash: createHash("sha256").update(text).digest("hex") };
}

function nextValue(lines: string[], label: string) {
  const at = lines.indexOf(label);
  return at === -1 ? undefined : lines.slice(at + 1).find(Boolean);
}

function collectListings(capture: Capture) {
  const issues = new Set<string>();
  const listings = new Map<string, { requisitionId: string; title: string; checkedAt: string | null }>();
  const repeated = new Set<string>();
  const visited = new Map<number, { url: string } & ReturnType<typeof provenance>>();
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
    const pageEvidence = provenance(page);
    visited.set(current, { url: page.url, ...pageEvidence });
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
      listings.set(key, { requisitionId, title, checkedAt: pageEvidence.checkedAt });
    }
  }

  const complete = Boolean(announcedPages && visited.size === announcedPages && !issues.size);
  if (!announcedPages || visited.size !== announcedPages) issues.add("The iCIMS page sequence is incomplete.");
  if (indexCount && indexCount !== listings.size) issues.add("Employer-index count and unique iCIMS requisition count differ.");
  const indexRoutes = capture.index?.visiblePostingUrls?.map(postingPath) ?? [];
  const indexKeys = new Set(indexRoutes.flatMap(route => route?.step === "job" ? [route.id] : []));
  const hasIndexIdentities = indexCount > 0 && indexRoutes.length === indexCount && indexKeys.size === indexCount;
  const indexOnly = hasIndexIdentities ? [...indexKeys].filter(key => !listings.has(key)) : [];
  const atsOnly = hasIndexIdentities ? [...listings.keys()].filter(key => !indexKeys.has(key)) : [];
  const indexEvidence = capture.index?.url === indexUrl ? provenance(capture.index) : { checkedAt: null, readerCrawlLabel: null };
  return {
    listings,
    complete,
    issues: [...issues],
    index: { linksVisible: indexCount, loadMoreVisible: indexHasMore, ...indexEvidence },
    pagination: { checked: [...visited.keys()].sort((first, second) => first - second), reported: announcedPages ?? null },
    listingPages: [...visited.entries()].sort(([first], [second]) => first - second).map(([page, evidence]) => ({ page, ...evidence })),
    parity: {
      counts: indexCount && complete ? indexCount === listings.size ? "equal" : "different" : "unknown",
      identities: hasIndexIdentities && complete ? indexOnly.length || atsOnly.length ? "different" : "equal" : "unknown",
      indexOnly, atsOnly,
    },
  };
}

function readPosting(posting: SelectedPosting, listing?: { requisitionId: string; title: string; checkedAt: string | null }) {
  const { sourceKey, detail, apply } = posting;
  const source = postingPath(detail.url);
  const lines = pageLines(detail);
  const requisitionId = nextValue(lines, "Job ID");
  const title = lines.find(line => /^# \S/.test(line))?.slice(2);
  const location = nextValue(lines, "Location : City");
  const hasApply = lines.some(line => /【\d+†Apply for this job online Apply】/.test(line));
  const detailAt = time(detail.checkedAt);
  const onExpectedPath = source?.step === "job" && source.id === sourceKey && Number.isFinite(detailAt);
  const closedDetail = onExpectedPath && (detail.status === 410 || lines.some(line =>
    /^(?:#+\s*)?(?:this (?:job|position|vacancy)(?: posting)? is no longer (?:available|accepting applications)|this position has been filled)[.!]?$/i.test(line)));
  if (closedDetail) {
    return { sourceKey, source: "closed-detail" as const, application: "unknown" as const, listed: Boolean(listing),
      listingIdentity: listing ? "conflicting" as const : "absent" as const, applicationEntryVisible: false,
      reason: listing ? "The ATS list still includes the requisition, but the detail has a closure indicator." : "The selected detail has a closure indicator." };
  }
  if (!onExpectedPath || (detail.status !== undefined && (detail.status < 200 || detail.status >= 300)) || !requisitionId ||
      !/^\d{4}-\d+$/.test(requisitionId) || !requisitionId.endsWith(`-${sourceKey}`) || !title || !Number.isFinite(detailAt)) {
    return { sourceKey, source: "unknown" as const, application: "unknown" as const, listed: false,
      listingIdentity: "unknown" as const, applicationEntryVisible: false,
      reason: "Official detail is missing, unreadable or does not show the selected requisition." };
  }

  const requested = postingPath(apply?.requestedUrl);
  const destination = postingPath(apply?.url);
  const entry = pageLines(apply);
  const applyAt = apply ? time(apply.checkedAt) : NaN;
  const applicationEntryVisible = Boolean(apply && (apply.status === undefined || apply.status >= 200 && apply.status < 300) &&
    hasApply && applyAt >= detailAt && requested?.id === sourceKey &&
    requested.slug === source.slug && requested.step === "job" && requested.url.searchParams.get("apply") === "yes" &&
    requested.url.searchParams.get("mode") === "apply" && destination?.step === "login" && destination.id === sourceKey &&
    destination.slug === source.slug && entry.includes("# Enter Your Information") && entry.includes("Email [Input]"));
  const listed = listing?.requisitionId === requisitionId;
  const listingIdentity = !listing ? "absent" as const
    : listed && titleKey(title) === titleKey(listing.title) ? "matched" as const : "conflicting" as const;
  const verified = listingIdentity === "matched" && applicationEntryVisible;
  return {
    sourceKey, source: "visible" as const, requisitionId, title, location, sourceUrl: detail.url,
    listed, listingIdentity, listingCheckedAt: listing?.checkedAt ?? null, applicationEntryVisible,
    application: verified ? "requisition-specific-sign-in" as const : "unknown" as const,
    applyUrl: verified ? apply?.url : undefined,
    reason: listingIdentity !== "matched" ? "The detail's requisition was absent or inconsistent in the paginated iCIMS listing."
      : verified ? "The public Apply action led to the same requisition's sign-in or email entry page."
      : "The public Apply action did not establish same-requisition application access.",
  };
}

function recheckEvidence(posting: SelectedPosting, reading: ReturnType<typeof readPosting>, retained?: RetainedCheck, earlier?: Capture) {
  const previous = retained?.vacancies.find(item => item.vacancy.sourceKey === reading.sourceKey)?.vacancy;
  const observation = retained?.result.observations.find(item => item.sourceVacancyKey === reading.sourceKey);
  const current = reading.source === "visible" ? dutySection(posting.detail) : undefined;
  const earlierPage = earlier?.postings.find(item => item.sourceKey === posting.sourceKey)?.detail;
  const baseline = earlierPage && earlierPage.url === posting.detail.url && time(earlierPage.checkedAt) < time(posting.detail.checkedAt) &&
    nextValue(pageLines(earlierPage), "Job ID") === reading.requisitionId ? dutySection(earlierPage) : undefined;
  const comparison = current && baseline ? current.hash === baseline.hash ? "same-visible-duties" : "visible-duties-changed" : "unknown";
  const retainedScope = !current || !previous?.description ? "unknown"
    : previous.description === current.text ? "matches-full-visible-duties"
    : current.text.replace(/\n/g, " ").includes(previous.description) ? "retained-excerpt-present" : "different";
  const sourceText = [reading.title, reading.location, current?.text].filter(Boolean).join("\n\n");
  const contentHash = createHash("sha256").update(sourceText).digest("hex");
  const detailText = pageLines(posting.detail).join(" ");
  const attestation = current && reading.source === "visible" && reading.application === "requisition-specific-sign-in" &&
    reading.listingCheckedAt && time(reading.listingCheckedAt) <= time(posting.detail.checkedAt) && posting.apply && previous && observation &&
    retainedScope === "matches-full-visible-duties" && comparison !== "visible-duties-changed" &&
    previous.title === reading.title && previous.location === reading.location && previous.sourceUrl === reading.sourceUrl &&
    observation.sourceUrl === reading.sourceUrl && previous.requisitionId === reading.requisitionId && previous.applyUrl === reading.applyUrl &&
    !previous.deadline && !/\b(?:closing date|application deadline|apply by)\b/i.test(detailText) &&
    sourceText === observation.sourceText && contentHash === observation.contentHash ? {
      sourceKey: reading.sourceKey,
      sourceCheckedAt: posting.detail.checkedAt,
      applyCheckedAt: posting.apply.checkedAt,
      sourceUrl: reading.sourceUrl,
      applyUrl: reading.applyUrl,
      requisitionId: reading.requisitionId,
      contentHash,
      deadline: null,
    } : undefined;
  const nextAction = attestation ? "ready-for-exact-binding"
    : reading.source !== "visible" || reading.listingIdentity !== "matched" || reading.application === "unknown"
      ? "hold-for-source-review" : "hold-for-current-editorial-evidence";
  return { attestation, recheck: {
    sourceKey: reading.sourceKey,
    sourceCheckedAt: posting.detail.checkedAt,
    applyCheckedAt: posting.apply?.checkedAt ?? null,
    dutyEvidence: current ? { scope: current.scope, duties: current.duties, hash: current.hash } : { scope: "missing-or-incomplete" },
    earlierDutyEvidence: baseline && earlierPage ? { checkedAt: earlierPage.checkedAt, hash: baseline.hash } : null,
    comparison, retainedScope, nextAction,
  } };
}

/** Parses a bounded public-page capture with optional earlier evidence. All network acquisition is external. */
export function collectScatecIcims(capture: Capture, prior?: { checks: RetainedCheck[] }, earlier?: Capture) {
  const source = sources.find(item => item.url === indexUrl && item.id === "registry-employer-309-scatec-careers");
  if (!source) throw new Error("The registered Scatec source is missing.");
  if (!Array.isArray(capture.listingPages) || capture.listingPages.length > maxPages ||
      !Array.isArray(capture.postings) || capture.postings.length > maxDetails ||
      new Set(capture.postings.map(posting => posting.sourceKey)).size !== capture.postings.length) {
    throw new Error("Provide a bounded capture with distinct detail checks.");
  }
  const board = collectListings(capture);
  const priorBoard = earlier && collectListings(earlier);
  const listingChanges = board.complete && priorBoard?.complete ? {
    onlyInCurrentCapture: [...board.listings.keys()].filter(key => !priorBoard.listings.has(key)),
    onlyInEarlierCapture: [...priorBoard.listings.keys()].filter(key => !board.listings.has(key)),
  } : null;
  const retained = prior?.checks.find(check => check.sourceId === source.id);
  const details = capture.postings.map(posting => readPosting(posting, board.listings.get(posting.sourceKey)));
  const evidence = capture.postings.map((posting, index) => recheckEvidence(posting, details[index], retained, earlier));
  const counts = {
    uniqueListings: board.listings.size,
    detailAttempted: details.length,
    detailVisible: details.filter(detail => detail.source === "visible").length,
    listedDetailMatches: details.filter(detail => detail.listingIdentity === "matched").length,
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
    listingPages: board.listingPages,
    parity: board.parity,
    listingChanges,
    listings: [...board.listings].map(([sourceKey, listing]) => ({ sourceKey, ...listing })),
    counts, issues, details,
    rechecks: evidence.map(item => item.recheck),
    attestations: evidence.flatMap(item => item.attestation ?? []),
  };
}

export function scatecIcimsEvidenceCli(args: string[]) {
  const [capturePath, retainedPath, earlierPath] = args;
  if (!capturePath || args.length > 3) {
    throw new Error("Usage: npm run acd:discover:shadow-batch -- --scatec-icims <public-page-capture.json> [private-retained-batch.json] [earlier-public-page-capture.json]");
  }
  const capture = JSON.parse(readFileSync(capturePath, "utf8")) as Capture;
  const prior = retainedPath ? JSON.parse(readFileSync(retainedPath, "utf8")) as { checks: RetainedCheck[] } : undefined;
  const earlier = earlierPath ? JSON.parse(readFileSync(earlierPath, "utf8")) as Capture : undefined;
  const output = collectScatecIcims(capture, prior, earlier);
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  if (output.outcome === "failed") process.exitCode = 1;
}
