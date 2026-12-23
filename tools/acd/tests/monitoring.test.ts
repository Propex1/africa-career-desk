import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { MonitoringSourceResult } from "../../../src/contracts/acd-v2.ts";
import { collectSource } from "../collectors.ts";
import { monitoringResult } from "../monitoring-result.ts";
import { sources } from "../registry.ts";
import type { Source } from "../types.ts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const handoffs = fixture("monitoring-source-results") as MonitoringSourceResult[];
const ashby = fixture("ashby-public-board");
const board: Source = {
  id: "ashby-fixture", employerId: "employer-fixture", type: "official_ats", accessMethod: "http_json", active: false,
  priority: 1, required: false, lastVerified: "", expectedCoverage: "Fixture board", notes: "Synthetic",
  url: "https://api.ashbyhq.com/posting-api/job-board/acd-fixture",
};
const checkedAt = "2026-11-29T10:00:00.000Z";

test("Ashby preserves original-language evidence, URLs and stable source keys in the backend handoff", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json(ashby));
  const result = await collectSource(board);
  assert.equal(result.result, "successful");
  assert.equal(result.vacancies.length, 1);
  const vacancy = result.vacancies[0];
  vacancy.discoveredAt = checkedAt;
  assert.equal(vacancy.applyUrl, ashby.jobs[0].applyUrl);
  const catalogue = [{ id: "ACD-FIXTURE-1", applyUrl: vacancy.applyUrl!, sourceUrl: "https://example.com/postings/other" }];
  assert.deepEqual(monitoringResult("acd-fixture", board, checkedAt, result, catalogue), handoffs[0]);
  assert.equal(monitoringResult("acd-fixture", board, checkedAt, result, [...catalogue, {
    id: "ACD-FIXTURE-2", sourceUrl: vacancy.sourceUrl, applyUrl: vacancy.sourceUrl,
  }]).observations[0].existingOpportunityId, undefined);
});

test("Ashby reports empty success separately from a restricted or malformed feed", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
  const failed = await collectSource(board);
  assert.deepEqual(monitoringResult("acd-fixture", board, checkedAt, failed), handoffs[1]);
  fetch.mock.mockImplementation(async () => Response.json({ jobs: [] }));
  assert.deepEqual(monitoringResult("acd-fixture", board, checkedAt, await collectSource(board)), handoffs[2]);
  fetch.mock.mockImplementation(async () => Response.json({ jobs: [ashby.jobs[0], ashby.jobs[0], { id: "broken" }] }));
  const partial = await collectSource(board);
  assert.equal(partial.result, "partially_successful");
  assert.equal(partial.vacancies.length, 1);
  assert.equal(monitoringResult("acd-fixture", board, checkedAt, partial).outcome, "partial");
});

function smartSource() {
  return { ...board, id: "smart-fixture", url: "https://api.smartrecruiters.com/v1/companies/fixture/postings?country=ke" };
}
const smartRow = (n: number) => ({ id: String(n), name: `Chargé d’investissement ${n}`, location: { country: "KE", city: "Nairobi" } });

test("SmartRecruiters follows public offset pagination and preserves official posting and apply URLs", async (t) => {
  const offsets: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    const n = input.pathname.split("/").at(-1);
    if (n === "postings") {
      assert.equal(input.searchParams.get("country"), "ke");
      assert.equal(input.searchParams.get("limit"), "25");
      const offset = input.searchParams.get("offset")!;
      offsets.push(offset);
      return Response.json({ offset: Number(offset), totalFound: 26, content: offset === "0" ?
        Array.from({ length: 25 }, (_, index) => smartRow(index + 1)) : [smartRow(26)] });
    }
    assert.equal(input.search, "");
    return Response.json({
      ...smartRow(Number(n)), postingUrl: `https://jobs.smartrecruiters.com/fixture/${n}-posting`,
      applyUrl: `https://careers.smartrecruiters.com/fixture/${n}-apply?lang=fr`,
      jobAd: { sections: { jobDescription: { text: "Analyser les dossiers d’investissement." } } },
    });
  });
  const result = await collectSource(smartSource());
  assert.deepEqual(offsets, ["0", "25"]);
  assert.equal(result.result, "successful");
  assert.equal(result.vacancies.length, 26);
  const last = result.vacancies.at(-1)!;
  assert.equal(last.sourceKey, "26");
  assert.equal(last.sourceUrl, "https://jobs.smartrecruiters.com/fixture/26-posting");
  assert.equal(last.applyUrl, "https://careers.smartrecruiters.com/fixture/26-apply?lang=fr");
  assert.equal(last.description, "Analyser les dossiers d’investissement.");
});

test("SmartRecruiters preserves earlier observations and stops requests after rate limit", async (t) => {
  const source = smartSource();
  const fetch = t.mock.method(globalThis, "fetch", async (input: URL) => {
    if (input.searchParams.get("offset") === "0") return Response.json({ totalFound: 26, content: [smartRow(1), smartRow(1)] });
    return new Response(null, { status: 429 });
  });
  const result = await collectSource(source);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.result, "partially_successful");
  assert.equal(result.vacancies.length, 1);
  assert.equal(result.vacancies[0].applyUrl, undefined);
  assert.match(result.failureReason!, /429/);
});

test("SmartRecruiters treats unstable lists and unavailable details as partial", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    if (input.searchParams.get("offset") === "0") return Response.json({ totalFound: 3, content: [smartRow(1), smartRow(2)] });
    if (input.searchParams.get("offset") === "2") return Response.json({ totalFound: 3, content: [smartRow(2)] });
    if (input.pathname.endsWith("/1")) return new Response(null, { status: 404 });
    return Response.json({ ...smartRow(2), active: false });
  });
  const result = await collectSource(smartSource());
  assert.equal(result.result, "partially_successful");
  assert.deepEqual(result.vacancies.map((item) => item.sourceKey), ["1"]);
  assert.match(result.failureReason!, /unique posting count/);
  assert.match(result.failureReason!, /became inactive/);
});

test("Phase 2 automated pilot sources stay inactive and unsupported sources require manual review", async () => {
  const ids = ["acumen-greenhouse-pilot", "m-kopa-ashby-pilot", "standard-bank-ke-smartrecruiters-pilot"];
  for (const id of ids) assert.equal(sources.find((entry) => entry.id === id)?.active, false);
  const source = { ...board, url: "https://example.com/careers", accessMethod: "web_page" as const };
  const result = await collectSource(source);
  assert.equal(monitoringResult("acd-fixture", source, checkedAt, result).outcome, "manual-review-required");
});
