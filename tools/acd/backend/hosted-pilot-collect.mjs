import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { sources } from "../registry.ts";
import { monitorText } from "./official-application.ts";

const [destination, ...extra] = process.argv.slice(2);
if (!destination || extra.length) throw new Error("Usage: hosted-pilot-collect.mjs OUTPUT_JSON");

const startedAt = new Date().toISOString();
const monitorSources = [];
const candidates = [];

async function read(url) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Official source returned HTTP ${response.status}`);
  return response;
}

// Use the bounded sample proven in Agent D's hosted run. A sample never asserts full board coverage.
async function collect(id, listing, sample) {
  const source = sources.find(entry => entry.id === id && entry.type === "official_ats" && entry.url === listing);
  if (!source) throw new Error(`Unexpected registered source ${id}`);
  const sourceId = id.replace(/-(?:pilot|retained)$/, "");
  let rows = [];
  let status = "partial";
  const issues = ["Bounded public sample, with no full-board coverage claim."];
  try {
    rows = await sample(await read(source.url));
  } catch {
    status = "inaccessible";
    issues.push("Could not collect or validate the official source in this run.");
  }
  const checkedAt = new Date().toISOString();
  monitorSources.push({ sourceId, employerId: source.employerId, sourceUrl: source.url, checkedAt,
    status, count: rows.length, issues });
  for (const row of rows) {
    const id = createHash("sha256").update(JSON.stringify([source.employerId, `req:${row.requisitionId}`])).digest("hex");
    candidates.push({ job: { ...row, id, employerId: source.employerId, lastSeen: checkedAt,
      sightings: { [sourceId]: { lastSeen: checkedAt, consecutiveAbsences: 0 } } } });
  }
}

await collect("acumen-greenhouse-pilot", "https://boards-api.greenhouse.io/v1/boards/acumen/jobs?content=true", async response => {
  const board = await response.json();
  return board.jobs.slice(0, 3).map(row => ({ requisitionId: String(row.id), detailUrl: row.absolute_url,
    title: monitorText(row.title), location: row.location.name, description: monitorText(row.content) }));
});

for (const [id, host] of [["crossboundary-jazzhr", "crossboundary.applytojob.com"], ["open-capital-jazzhr", "opencapitaladvisors.applytojob.com"]]) {
  const origin = `https://${host}`;
  await collect(id, `${origin}/apply/`, async response => {
    const html = await response.text();
    const details = [...new Set([...html.matchAll(/href=["']([^"']*\/apply\/[A-Za-z0-9]+\/[^"']+)["']/gi)]
      .map(([, href]) => new URL(href, origin))
      .filter(url => url.origin === origin && !url.search && !url.hash && /^\/apply\/[A-Za-z0-9]+\/[\w-]+\/?$/.test(url.pathname))
      .map(url => url.href))].slice(0, 3);
    const rows = [];
    for (const detailUrl of details) {
      const detail = await (await read(detailUrl)).text();
      const job = [...detail.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
        .flatMap(([, data]) => { try { return [JSON.parse(data)]; } catch { return []; } })
        .find(value => value?.["@type"] === "JobPosting");
      if (!job?.description) continue;
      const requisitionId = new URL(detailUrl).pathname.split("/")[2];
      const location = [job.jobLocation].flat().filter(Boolean).map(({ address }) => [address?.addressLocality,
        address?.addressRegion, typeof address?.addressCountry === "string" ? address.addressCountry : address?.addressCountry?.name]
        .filter(Boolean).join(", ")).join("; ");
      rows.push({ requisitionId, detailUrl, title: monitorText(job.title), location, description: monitorText(job.description) });
    }
    return rows;
  });
}

for (const [id, tenant] of [["afreximbank-workable-retained", "afreximbank"], ["findev-workable", "findevcanada"]]) {
  await collect(id, `https://apply.workable.com/${tenant}/jobs.md`, async response => {
    const list = await response.text();
    const rows = [];
    for (const line of list.split("\n").filter(value => value.includes("/jobs/view/")).slice(0, 2)) {
      const posting = /https:\/\/apply\.workable\.com\/([\w-]+)\/jobs\/view\/([\w-]+)\.md/.exec(line);
      if (!posting || posting[1] !== tenant) continue;
      const [, title, , location] = line.split("|").map(value => value.trim());
      const detail = await (await read(posting[0])).text();
      const applicationUrl = /\[Apply[^\]]*\]\((https:\/\/apply\.workable\.com\/[^)]+\/apply)\)/i.exec(detail)?.[1];
      rows.push({ requisitionId: posting[2], detailUrl: posting[0], applicationUrl,
        title: monitorText(title), location, description: monitorText(detail) });
    }
    return rows;
  });
}

await collect("meridiam-recruitee", "https://careers.meridiam.com/api/offers/", async response => {
  const { offers } = await response.json();
  return offers.slice(0, 3).map(job => ({ requisitionId: String(job.id), detailUrl: job.careers_url,
    applicationUrl: job.careers_apply_url, title: monitorText(job.title),
    location: job.location || [job.city, job.country].filter(Boolean).join(", "),
    description: monitorText(`${job.description ?? ""}\n${job.requirements ?? ""}`) }));
});

if (!candidates.length) throw new Error("The official source sample was empty. The hosted day remains open for retry.");
await writeFile(destination, JSON.stringify({ schemaVersion: 1, startedAt, completedAt: new Date().toISOString(),
  sources: monitorSources, candidates }), { mode: 0o600, flag: "wx" });
