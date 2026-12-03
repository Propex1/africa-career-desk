import assert from "node:assert/strict";
import test from "node:test";
import { collectSource } from "../collectors.ts";
import { replayDiscoveryReport } from "../discovery-replay.ts";
import { sources } from "../registry.ts";
import { pulaList } from "./fixtures.ts";

const check = "2026-11-30T12:00:01.000Z";
const skippedAt = "2026-11-29T12:00:00.000Z";
const source = { sourceId: "employer-board", employerId: "employer-fixture", count: 1, status: "complete",
  sourceUrl: "https://example.test/jobs", checkedAt: check, issues: [] };
const role = { id: "stable-vacancy", employerId: "employer-fixture", title: "Analyste financement",
  description: "Financement de projets en Côte d’Ivoire.", detailUrl: "https://example.test/jobs/role-one",
  applicationUrl: "https://example.test/forms/role-one", lastSeen: check,
  sightings: { "employer-board": { lastSeen: check, consecutiveAbsences: 0 } } };
const report = (sources: object[], jobs: object[]) => JSON.stringify({
  schemaVersion: 1, startedAt: "2026-11-30T12:00:00.000Z", completedAt: "2026-11-30T12:00:02.000Z", sources,
  candidates: jobs.map(job => ({ job, editorial: { note: "private editorial test metadata" } })),
});

test("replays only source-specific current sightings, retaining stable IDs and evidence", () => {
  const input = report([source, { ...source, sourceId: "not-due", checkedAt: skippedAt, skipped: true }],
    [role, { ...role, id: "old", lastSeen: skippedAt }]);
  const output = replayDiscoveryReport(input);
  const [result] = output.results;
  assert.equal(result.result, "successful");
  assert.deepEqual(output.skipped, [{ sourceId: "not-due", checkedAt: skippedAt, reason: "not-scanned" }]);
  assert.equal(result.monitoringResult.observations[0].sourceVacancyKey, role.id);
  assert.equal(result.monitoringResult.observations[0].sourceUrl, role.detailUrl);
  assert.match(result.monitoringResult.observations[0].sourceText, /Côte d’Ivoire/);
  assert.equal(result.vacancies[0].applyUrl, role.applicationUrl);
  assert.equal(result.vacancies[0].applicationRouteStatus, "unknown");
  assert.equal(replayDiscoveryReport(input).runId, output.runId);
  assert.doesNotMatch(JSON.stringify(output), /private editorial test metadata/);
});

test("does not convert failed, partial, empty or skipped coverage into a false success", () => {
  const output = replayDiscoveryReport(report([
    { ...source, count: 2 },
    { ...source, sourceId: "limited", count: 0, issues: ["Detail cap"] },
    { ...source, sourceId: "failed", count: 0, status: "parser_error" },
    { ...source, sourceId: "checked-empty", count: 0 },
  ], [role]));
  assert.deepEqual(output.results.map(row => row.monitoringResult.outcome), ["partial", "partial", "failed", "success"]);
  assert.equal(output.results[3].result, "no_vacancies_found");
  assert.match(output.results[0].monitoringResult.issues.join(" "), /2 postings; 1 have/);
  assert.throws(() => replayDiscoveryReport(report([source, source], [])), /repeated source/);
  assert.throws(() => replayDiscoveryReport(report([{ ...source, checkedAt: skippedAt }], [])), /outside/);
});

test("legacy boards keep unrecognised empty and failed detail coverage visible", async (t) => {
  const workable = sources.find(x => x.id === "afreximbank-workable")!;
  const pula = sources.find(x => x.id === "pula-bamboohr")!;
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("| Title | Department | Location | Details |"));
  assert.equal((await collectSource(workable)).result, "parser_error");
  fetch.mock.mockImplementation(async () => new Response("No open jobs."));
  assert.equal((await collectSource(workable)).result, "no_vacancies_found");
  fetch.mock.mockImplementation(async () => Response.json({ unexpected: [] }));
  assert.equal((await collectSource(pula)).result, "parser_error");
  fetch.mock.mockImplementation(async (url) => String(url).endsWith("/list") ? Response.json(pulaList) : new Response(null, { status: 403 }));
  const partial = await collectSource(pula);
  assert.equal(partial.result, "partially_successful");
  assert.equal(partial.vacancies.length, 1);
  assert.equal(partial.vacancies[0].applicationRouteStatus, "unknown");
});
