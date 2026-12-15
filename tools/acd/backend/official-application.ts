import { sources } from "../registry.ts";
import type { CollectedVacancy } from "../types.ts";
import { publicationDay } from "../../../src/lib/job-freshness.ts";

export const greenhouseId = "acumen-greenhouse-pilot";
const standardBankId = "standard-bank-smartrecruiters";
export const dbsaSourceId = "dbsa-erecruit";
const dbsaPosting = /^https:\/\/dbsa\.erecruit\.co\/candidateapp\/Jobs\/View\/(DBS\d{6}-\d+)$/;
const recruiteeId = "meridiam-recruitee";
const workableTenants = new Map([
  ["afreximbank-workable-retained", "afreximbank"],
  ["findev-workable", "findevcanada"],
  ["partech-workable", "partechpartners"],
]);
const jazzHrHosts = new Map([
  ["crossboundary-jazzhr", "crossboundary.applytojob.com"],
  ["open-capital-jazzhr", "opencapitaladvisors.applytojob.com"],
]);

type Outcome = "verified" | "unknown" | "conflicting" | "failed";
export type ApplicationProof = { outcome: Outcome; reason: string; at: string; applyUrl?: string; country?: string; deadline?: string;
  description?: string; location?: string; availability?: "closed" | "expired" };
export type WorkableFormReader = (url: string, title: string) => Promise<"form" | "missing" | "identity-mismatch">;
type VerifyOptions = { request?: typeof fetch; readWorkableForm?: WorkableFormReader };

function proof(outcome: Outcome, reason: string, applyUrl?: string): ApplicationProof {
  return { outcome, reason, at: new Date().toISOString(), ...(applyUrl && { applyUrl }) };
}

// Mirror the private monitor's normalization of public job descriptions before comparing evidence.
export function monitorText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&").replace(/&nbsp;|&#xa0;/gi, " ").replace(/&middot;/g, "·").replace(/&quot;/g, '"')
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, code: string) => {
      const point = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : Number(code);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
    }).replace(/\s+/g, " ").trim();
}

function matchesDescription(observed: string | undefined, official: unknown): boolean {
  return Boolean(observed?.trim()) && typeof official === "string"
    && (official === observed || monitorText(official) === observed);
}

function atRoute(value: string | undefined, expected: string): boolean {
  return value === expected || value === expected + "/";
}

function registered(vacancy: CollectedVacancy): boolean {
  return sources.some(source => source.id === vacancy.sourceId && source.employerId === vacancy.employerId && source.type === "official_ats");
}

async function readOfficial(request: typeof fetch, url: string, accept: string) {
  return request(url, { redirect: "error", headers: { accept }, signal: AbortSignal.timeout(8000) });
}

/** Read the exact DBSA vacancy and its public Apply entry without submitting the portal form. */
export async function readDbsaPosting(url: string, expectedTitle?: string, request: typeof fetch = fetch, now = new Date()) {
  const reference = dbsaPosting.exec(url)?.[1];
  if (!reference) return { proof: proof("conflicting", "DBSA posting does not match its registered tenant and exact requisition") };
  try {
    const response = await readOfficial(request, url, "text/html");
    if (!response.ok) return { proof: proof("failed", `Exact DBSA posting returned HTTP ${response.status}`) };
    const markup = visibleMarkup(await response.text());
    const fields = new Map<string, string>();
    for (const [, label, value] of markup.matchAll(/<td\b[^>]*class=["']label["'][^>]*>([\s\S]*?)<\/td>\s*<td\b[^>]*class=["']value["'][^>]*>([\s\S]*?)<\/td>/gi)) {
      const key = monitorText(label);
      if (fields.has(key)) return { proof: proof("conflicting", "DBSA posting repeats a structured vacancy field") };
      fields.set(key, value);
    }
    const field = (name: string) => monitorText(fields.get(name));
    const title = field("Job Title");
    if (!title || field("Reference Number") !== reference || (expectedTitle && monitorText(expectedTitle) !== title)) {
      return { proof: proof("conflicting", "DBSA posting did not corroborate the exact reference and title") };
    }
    const deadline = field("Closing Date").replaceAll("/", "-");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || publicationDay(deadline) === null) {
      return { proof: proof("unknown", "The exact DBSA listing has no valid closing date") };
    }
    const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg", year: "numeric",
      month: "2-digit", day: "2-digit" }).format(now);
    if (deadline < localDay) return { proof: { ...proof("unknown", "DBSA’s published closing date has passed"), availability: "expired" as const } };
    const form = [...markup.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].filter(([, attributes, body]) => {
      const action = /\baction=["']([^"']+)["']/i.exec(attributes)?.[1];
      const submit = [...body.matchAll(/<input\b[^>]*>/gi)].some(([input]) =>
        /\bname=["'][\w$]+\$btnConfirmDetails["']/i.test(input) && /\btype=["']submit["']/i.test(input)
        && /\bvalue=["']Apply["']/i.test(input) && !/\sdisabled\b/i.test(input));
      return Boolean(action && URL.canParse(action, url) && new URL(action, url).href === url
        && /\bmethod=["']post["']/i.test(attributes) && submit);
    });
    const country = field("Location - Country");
    const location = [...new Set([field("Location - Town / City"), field("Location - Province"), country].filter(Boolean))].join(", ");
    const description = `About the role:\n${fields.get("Job Description") ?? ""}\n\nResponsibilities:\n${fields.get("Key Responsibilities") ?? ""}\n\nQualifications:\n${fields.get("Expertise & Technical Competencies") ?? ""}`;
    if (form.length !== 1 || !country || monitorText(fields.get("Job Description")).length < 80) {
      return { proof: proof("unknown", "DBSA did not expose the role-bound Apply control, country and substantive duties") };
    }
    return { reference, title, proof: { ...proof("verified", "Exact DBSA reference, open deadline and public role-bound Apply form matched", url),
      country, location, deadline, description } };
  } catch {
    return { proof: proof("failed", "Exact DBSA posting was inaccessible or malformed") };
  }
}

type SmartRecruitersDetail = {
  id?: string; name?: string; active?: boolean; visibility?: string; uuid?: string; jobId?: string; jobAdId?: string;
  refNumber?: string; postingUrl?: string; applyUrl?: string; unpublishOn?: string;
  location?: { city?: string; region?: string; country?: string };
  jobAd?: { sections?: { jobDescription?: { text?: string }; qualifications?: { text?: string } } };
};
type SmartRecruitersForm = {
  publicationExternalId?: string; publicationUuid?: string; jobAdUuid?: string; internal?: boolean;
  company?: { companyIdentifier?: string };
  job?: { uuid?: string; refNumber?: string; title?: string; generalApplication?: boolean };
  features?: { fileUpload?: boolean; disableOnTheWebApplyFormSection?: boolean };
  fileUpload?: { acceptedFilesExtensions?: string };
};

async function verifySmartRecruiters(vacancy: CollectedVacancy, request: typeof fetch): Promise<ApplicationProof> {
  const tenant = "StandardBankGroup";
  const id = vacancy.requisitionId;
  if (!id || !/^\d{10,22}$/.test(id)) return proof("unknown", "No exact SmartRecruiters requisition was retained");
  const api = `https://api.smartrecruiters.com/v1/companies/${tenant}/postings/${id}`;
  const site = "https://jobs.smartrecruiters.com";
  const path = new RegExp(`^/${tenant}/${id}-[a-z0-9-]+$`, "i");
  const urlFor = (value: string | undefined) => {
    if (!value || !URL.canParse(value)) return undefined;
    const url = new URL(value);
    if (url.origin === site && !url.username && !url.password && !url.hash && path.test(url.pathname)) return url;
  };
  if (vacancy.sourceUrl !== api && !urlFor(vacancy.sourceUrl) || vacancy.applyUrl && !urlFor(vacancy.applyUrl)) {
    return proof("conflicting", "SmartRecruiters source or Apply does not belong to the exact registered posting");
  }
  try {
    const response = await readOfficial(request, api, "application/json");
    if (!response.ok) return proof("failed", `Exact SmartRecruiters posting returned HTTP ${response.status}`);
    const detail = await response.json() as SmartRecruitersDetail;
    if (detail.id !== id || monitorText(detail.name) !== monitorText(vacancy.title)) {
      return proof("conflicting", "The exact SmartRecruiters requisition or title changed");
    }
    if (detail.active === false) {
      return { ...proof("unknown", "The exact requisition is no longer open"), availability: "closed" };
    }
    if (detail.active !== true || detail.visibility !== "PUBLIC") return proof("unknown", "The exact requisition is not a public opening");
    const close = detail.unpublishOn;
    const deadline = close && publicationDay(close.slice(0, 10)) !== null ? close.slice(0, 10) : undefined;
    if (close && (!deadline || !Number.isFinite(Date.parse(close)))) return proof("unknown", "Invalid official closing time");
    if (close && Date.parse(close) <= Date.now()) {
      return { ...proof("unknown", "The exact requisition has passed its closing time"), availability: "expired" };
    }
    const posting = urlFor(detail.postingUrl), apply = urlFor(detail.applyUrl);
    if (!posting || posting.search || !apply || apply.pathname !== posting.pathname || apply.search !== "?oga=true"
      || (vacancy.sourceUrl !== api && vacancy.sourceUrl !== posting.href) || (vacancy.applyUrl && vacancy.applyUrl !== apply.href)
      || (vacancy.deadline && vacancy.deadline !== deadline)) {
      return proof("conflicting", "The public SmartRecruiters posting, Apply route or deadline changed");
    }
    const sections = detail.jobAd?.sections;
    const duties = monitorText(sections?.jobDescription?.text);
    if (!duties || !detail.location?.country || !/^[a-z]{2}$/i.test(detail.location.country)) {
      return proof("unknown", "The official SmartRecruiters detail lacks duties or location");
    }
    const country = new Intl.DisplayNames("en", { type: "region" }).of(detail.location.country.toUpperCase());
    const location = [detail.location.city, detail.location.region, country].filter(Boolean).join(", ");
    if (!country || !location || !detail.uuid || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(detail.uuid)
      || !detail.jobId || !detail.jobAdId || !detail.refNumber) {
      return proof("unknown", "The official SmartRecruiters detail lacks corroborating identity fields");
    }
    const redirect = await request(apply.href, { redirect: "manual", headers: { accept: "text/html" }, signal: AbortSignal.timeout(8000) });
    const next = redirect.headers.get("location");
    await redirect.body?.cancel();
    if (![301, 302, 303, 307, 308].includes(redirect.status) || !next || !URL.canParse(next, apply)) {
      return proof("unknown", "No role-specific SmartRecruiters candidate form redirect was returned");
    }
    const form = new URL(next, apply);
    if (form.origin !== site || form.username || form.password || form.hash
      || form.pathname !== `/oneclick-ui/company/${tenant}/publication/${detail.uuid}`) {
      return proof("conflicting", "The SmartRecruiters form redirect did not match the employer and posting");
    }
    const page = await readOfficial(request, form.href, "text/html");
    if (!page.ok) return proof("failed", `Exact SmartRecruiters application returned HTTP ${page.status}`);
    const contexts = [...(await page.text()).matchAll(/<script\b[^>]*>\s*window\.__OC_CONTEXT__\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/g)];
    if (contexts.length !== 1) return proof("unknown", "No unique public SmartRecruiters application configuration was returned");
    const context = JSON.parse(contexts[0][1]) as SmartRecruitersForm;
    if (context.publicationExternalId !== id || context.publicationUuid !== detail.uuid || context.jobAdUuid !== detail.jobAdId
      || context.company?.companyIdentifier !== tenant || context.job?.uuid !== detail.jobId
      || context.job?.refNumber !== detail.refNumber || monitorText(context.job?.title) !== monitorText(vacancy.title)) {
      return proof("conflicting", "The public SmartRecruiters form configuration did not match the exact vacancy");
    }
    if (context.internal !== false || context.job?.generalApplication !== false ||
      context.features?.disableOnTheWebApplyFormSection !== false || context.features?.fileUpload !== true
      || !context.fileUpload?.acceptedFilesExtensions?.split(",").includes(".pdf")) {
      return proof("unknown", "The exact SmartRecruiters page did not confirm an enabled public application with CV upload");
    }
    const requirements = monitorText(sections?.qualifications?.text);
    return { ...proof("verified", "Exact public SmartRecruiters posting and vacancy-bound application configuration matched", apply.href),
      country, location, deadline, description: [`Responsibilities: ${duties}`, requirements && `Qualifications: ${requirements}`].filter(Boolean).join("\n\n") };
  } catch {
    return proof("failed", "Exact SmartRecruiters detail or application configuration was inaccessible or malformed");
  }
}

/** Agent B's exact Acumen requisition and public form schema check, including the monitor's text representation. */
export async function verifyGreenhousePosting(vacancy: CollectedVacancy, request: typeof fetch = fetch): Promise<ApplicationProof> {
  const id = vacancy.requisitionId;
  if (vacancy.sourceId !== greenhouseId || !registered(vacancy) || !id || !/^\d{4,15}$/.test(id)
    || !vacancy.description?.trim() || vacancy.descriptionTruncated || !vacancy.location?.trim()) {
    return proof("unknown", "The registered Greenhouse requisition requires a location and a full retained description");
  }
  const expected = `https://job-boards.greenhouse.io/acumen/jobs/${id}`;
  if (vacancy.sourceUrl !== expected || (vacancy.applyUrl && vacancy.applyUrl !== expected)) {
    return proof("conflicting", "Posting or Apply links differ from the canonical registered requisition");
  }
  try {
    const response = await readOfficial(request, `https://boards-api.greenhouse.io/v1/boards/acumen/jobs/${id}?questions=true`, "application/json");
    if (!response.ok) return proof("failed", `Exact ATS detail returned HTTP ${response.status}`);
    const detail: { id?: unknown; absolute_url?: unknown; title?: unknown; content?: unknown; location?: { name?: unknown }; questions?: unknown } =
      await response.json();
    if (String(detail.id) !== id || detail.absolute_url !== expected || monitorText(detail.title) !== monitorText(vacancy.title)
      || !matchesDescription(vacancy.description, detail.content) || detail.location?.name !== vacancy.location) {
      return proof("conflicting", "Exact title, detail URL, location or source description changed");
    }
    const requiredNames = new Set<string>();
    if (Array.isArray(detail.questions)) for (const question of detail.questions) {
      if (question?.required !== true || !Array.isArray(question.fields)) continue;
      for (const field of question.fields) if (typeof field?.name === "string") requiredNames.add(field.name);
    }
    if (!["first_name", "last_name", "email"].every(name => requiredNames.has(name))) {
      return proof("unknown", "The ATS did not expose the required form fields for this requisition");
    }
    return proof("verified", "Exact official detail and its public ATS form schema matched", expected);
  } catch {
    return proof("failed", "Exact ATS check was inaccessible or malformed");
  }
}

type JazzPosting = {
  title?: unknown; url?: unknown; description?: unknown; validThrough?: unknown;
  jobLocation?: { address?: { addressLocality?: string; addressRegion?: string; addressCountry?: string | { name?: string } } }[];
};

function jazzPosting(html: string): JazzPosting | undefined {
  const postings = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
    .flatMap(([, value]) => {
      try {
        const data = JSON.parse(value);
        return data?.["@type"] === "JobPosting" ? [data as JazzPosting] : [];
      } catch { return []; }
    });
  if (postings.length === 1) return postings[0];
}

function jazzLocation(posting: JazzPosting): string {
  return [posting.jobLocation].flat().filter(Boolean).map(location => {
    const address = location?.address;
    const country = address?.addressCountry;
    return [address?.addressLocality, address?.addressRegion, typeof country === "string" ? country : country?.name].filter(Boolean).join(", ");
  }).join("; ");
}

const unambiguousRoleCities = new Map([["Nairobi", "Kenya"], ["Kampala", "Uganda"], ["Accra", "Ghana"],
  ["Dakar", "Senegal"], ["Kigali", "Rwanda"], ["Abidjan", "Côte d’Ivoire"], ["Maputo", "Mozambique"]]);

function jazzCountry(posting: JazzPosting) {
  const locations = [posting.jobLocation].flat().filter(Boolean);
  if (locations.length !== 1) return undefined;
  const address = locations[0]?.address;
  const stated = typeof address?.addressCountry === "string" ? address.addressCountry : address?.addressCountry?.name;
  if (stated && /^[A-Z]{2}$/.test(stated)) return new Intl.DisplayNames("en", { type: "region" }).of(stated);
  return stated || unambiguousRoleCities.get(address?.addressLocality ?? "");
}

function visibleMarkup(html: string): string {
  return html.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
}

function candidateForms(markup: string) {
  return [...markup.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].filter(([, , fields]) =>
    /<input\b[^>]*\btype=["']email["']/i.test(fields) && /<input\b[^>]*\btype=["']file["']/i.test(fields));
}

function embeddedJazzForm(html: string, sourceUrl: string, id: string): boolean {
  return candidateForms(visibleMarkup(html)).some(([, attributes]) => {
    const action = /\baction=["']([^"']+)["']/i.exec(attributes)?.[1];
    if (!action || !URL.canParse(action, sourceUrl)) return false;
    const target = new URL(action, sourceUrl);
    return target.origin === new URL(sourceUrl).origin && !target.username && !target.password
      && target.pathname.split("/").slice(1, 3).join("/") === `apply/${id}`;
  });
}

async function verifyJazzHr(vacancy: CollectedVacancy, host: string, request: typeof fetch): Promise<ApplicationProof> {
  const id = vacancy.requisitionId;
  if (!id || !/^[A-Za-z0-9]{6,32}$/.test(id) || !URL.canParse(vacancy.sourceUrl)) {
    return proof("unknown", "No exact JazzHR requisition route was retained");
  }
  const url = new URL(vacancy.sourceUrl);
  if (url.origin !== `https://${host}` || url.username || url.password || url.search || url.hash
    || !new RegExp(`^/apply/${id}/[A-Za-z0-9_-]+/?$`).test(url.pathname)
    || (vacancy.applyUrl && !atRoute(vacancy.applyUrl, url.href.replace(/\/$/, "")))) {
    return proof("conflicting", "JazzHR posting or Apply route differs from the registered employer and requisition");
  }
  const expected = url.href.replace(/\/$/, "");
  try {
    const response = await readOfficial(request, expected, "text/html");
    if (!response.ok) return proof("failed", `Exact JazzHR posting returned HTTP ${response.status}`);
    const html = await response.text();
    const posting = jazzPosting(html);
    if (!posting) return proof("unknown", "The exact JazzHR page did not expose a unique JobPosting record");
    if (!atRoute(typeof posting.url === "string" ? posting.url : undefined, expected)
      || monitorText(posting.title) !== monitorText(vacancy.title)
      || !matchesDescription(vacancy.description, posting.description)
      || (vacancy.location && monitorText(jazzLocation(posting)) !== monitorText(vacancy.location))) {
      return proof("conflicting", "JazzHR requisition, title, location or retained description changed");
    }
    if (!embeddedJazzForm(html, expected, id)) {
      return proof("unknown", "No embedded email and CV form for the exact JazzHR requisition");
    }
    const candidateDeadline = typeof posting.validThrough === "string" && Number.isFinite(Date.parse(posting.validThrough))
      ? posting.validThrough.slice(0, 10) : undefined;
    const deadline = publicationDay(candidateDeadline) !== null ? candidateDeadline : undefined;
    if (vacancy.deadline && deadline !== vacancy.deadline) {
      return proof("conflicting", "The official closing date differs from the retained vacancy");
    }
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    if (deadline && deadline < today) return proof("unknown", "The exact posting has passed its official closing date");
    return { ...proof("verified", "Exact JazzHR posting and its embedded candidate form matched", vacancy.applyUrl ?? expected),
      country: vacancy.location ? jazzCountry(posting) : undefined, deadline };
  } catch {
    return proof("failed", "Exact JazzHR check was inaccessible or malformed");
  }
}

async function readStaticWorkableForm(request: typeof fetch, url: string, title: string): Promise<boolean> {
  try {
    const response = await readOfficial(request, url, "text/html");
    if (!response.ok || (response.url && !atRoute(response.url, url))) return false;
    const html = visibleMarkup(await response.text());
    const named = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)]
      .some(([, value]) => monitorText(value) === monitorText(title));
    return named && candidateForms(html).some(([, attributes]) => {
      const action = /(?:^|\s)action\s*=\s*["']([^"']+)["']/i.exec(attributes)?.[1];
      return Boolean(action && URL.canParse(action, url) && atRoute(new URL(action, url).href, url));
    });
  } catch {
    return false;
  }
}

async function verifyWorkable(vacancy: CollectedVacancy, tenant: string, options: VerifyOptions): Promise<ApplicationProof> {
  const id = vacancy.requisitionId;
  if (!id || !/^[A-Za-z0-9_-]{4,64}$/.test(id)) return proof("unknown", "No exact Workable requisition was retained");
  const origin = `https://apply.workable.com/${tenant}`;
  const posting = `${origin}/j/${id}`;
  const markdown = `${origin}/jobs/view/${id}.md`;
  const expected = `${posting}/apply`;
  if ((!atRoute(vacancy.sourceUrl, posting) && vacancy.sourceUrl !== markdown) || !atRoute(vacancy.applyUrl, expected)) {
    return proof("conflicting", "Workable posting and observed Apply must both match the registered tenant and requisition");
  }
  try {
    const response = await readOfficial(options.request ?? fetch, markdown, "text/markdown");
    if (!response.ok) return proof("failed", `Exact Workable posting returned HTTP ${response.status}`);
    const detail = await response.text();
    const apply = [...detail.matchAll(/\[Apply[^\]]*\]\((https:\/\/apply\.workable\.com\/[^\s)]+)\)/gi)];
    if (apply.length !== 1 || !atRoute(apply[0][1], expected) || !matchesDescription(vacancy.description, detail)) {
      return proof("conflicting", "Observed Workable description or exact Apply link changed");
    }
    if (options.readWorkableForm) {
      const result = await options.readWorkableForm(expected, vacancy.title).catch(() => "missing");
      if (result === "identity-mismatch") return proof("conflicting", "Rendered Workable application did not match the exact vacancy");
      if (result === "form") return proof("verified", "Exact Workable posting and rendered candidate form matched", vacancy.applyUrl);
    }
    if (await readStaticWorkableForm(options.request ?? fetch, expected, vacancy.title)) {
      return proof("verified", "Exact Workable posting and role-bound public candidate form matched", vacancy.applyUrl);
    }
    return proof("unknown", "The exact Workable page did not confirm a named candidate form");
  } catch {
    return proof("failed", "Exact Workable check was inaccessible or malformed");
  }
}

type RecruiteeOffer = {
  id?: unknown; title?: unknown; careers_url?: unknown; careers_apply_url?: unknown;
  description?: string; requirements?: string; location?: string; city?: string; country?: string;
};

async function verifyRecruitee(vacancy: CollectedVacancy, request: typeof fetch): Promise<ApplicationProof> {
  const origin = "https://careers.meridiam.com";
  const posting = vacancy.sourceUrl.replace(/\/$/, "");
  const expected = `${posting}/c/new`;
  const id = vacancy.requisitionId;
  if (!id || !/^\d{3,16}$/.test(id) || !/^https:\/\/careers\.meridiam\.com\/o\/[\w-]+$/.test(posting)
    || !atRoute(vacancy.applyUrl, expected)) {
    return proof("conflicting", "Recruitee posting and observed application must match the registered tenant and exact offer");
  }
  try {
    const feed = await readOfficial(request, `${origin}/api/offers/`, "application/json");
    if (!feed.ok) return proof("failed", `Recruitee offers returned HTTP ${feed.status}`);
    const { offers }: { offers?: RecruiteeOffer[] } = await feed.json();
    if (!Array.isArray(offers)) return proof("failed", "Recruitee offers did not return its public offer list");
    const matches = offers.filter(offer => String(offer?.id) === id);
    const offer = matches[0];
    const place = offer?.location || [offer?.city, offer?.country].filter(Boolean).join(", ");
    if (matches.length !== 1 || !atRoute(typeof offer.careers_url === "string" ? offer.careers_url : undefined, posting)
      || !atRoute(typeof offer.careers_apply_url === "string" ? offer.careers_apply_url : undefined, expected)
      || monitorText(offer.title) !== monitorText(vacancy.title)
      || !matchesDescription(vacancy.description, `${offer.description ?? ""}\n${offer.requirements ?? ""}`)
      || (vacancy.location && monitorText(place) !== monitorText(vacancy.location))) {
      return proof("conflicting", "Recruitee offer identity, location, description or Apply destination changed");
    }
    const page = await readOfficial(request, expected, "text/html");
    if (!page.ok) return proof("failed", `Exact Recruitee application returned HTTP ${page.status}`);
    const html = visibleMarkup(await page.text());
    const title = monitorText(vacancy.title);
    const names = new Set([title, `Meridiam - ${title}`, `${title} - Meridiam`, `Apply for ${title}`]);
    const named = [...html.matchAll(/<(h1|title)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
      .some(([, , value]) => names.has(monitorText(value)));
    const form = candidateForms(html).some(([, attributes]) => {
      const action = /\baction=["']([^"']+)["']/i.exec(attributes)?.[1];
      return !action || (URL.canParse(action, expected) && atRoute(new URL(action, expected).href, expected));
    });
    if (!named || !form) return proof("unknown", "The exact Recruitee page did not confirm the named candidate form");
    return proof("verified", "Exact Recruitee offer and its public application form matched", vacancy.applyUrl);
  } catch {
    return proof("failed", "Exact Recruitee check was inaccessible or malformed");
  }
}

export function supportsOfficialApplication(sourceId: string): boolean {
  return sourceId === dbsaSourceId || sourceId === standardBankId || sourceId === greenhouseId
    || sourceId === recruiteeId || jazzHrHosts.has(sourceId) || workableTenants.has(sourceId);
}

export async function verifyOfficialApplication(vacancy: CollectedVacancy, options: VerifyOptions = {}): Promise<ApplicationProof> {
  const request = options.request ?? fetch;
  if (vacancy.sourceId === dbsaSourceId && registered(vacancy)) {
    if (vacancy.applyUrl && vacancy.applyUrl !== vacancy.sourceUrl) return proof("conflicting", "DBSA Apply does not match its official posting");
    return (await readDbsaPosting(vacancy.sourceUrl, vacancy.title, request)).proof;
  }
  if (vacancy.sourceId === standardBankId && registered(vacancy)) return verifySmartRecruiters(vacancy, request);
  if (!registered(vacancy) || !vacancy.description?.trim() || vacancy.descriptionTruncated) {
    return proof("unknown", "A registered source and a full retained description are required for verification");
  }
  if (vacancy.sourceId === greenhouseId) return verifyGreenhousePosting(vacancy, request);
  if (vacancy.sourceId === recruiteeId) return verifyRecruitee(vacancy, request);
  const jazzHost = jazzHrHosts.get(vacancy.sourceId);
  if (jazzHost) return verifyJazzHr(vacancy, jazzHost, request);
  const workableTenant = workableTenants.get(vacancy.sourceId);
  if (workableTenant) return verifyWorkable(vacancy, workableTenant, options);
  return proof("unknown", "This source has no proven application verifier");
}
