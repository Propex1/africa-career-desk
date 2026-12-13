import assert from "node:assert/strict";
import { test } from "node:test";
import { sources } from "../registry.ts";
import type { CollectedVacancy } from "../types.ts";
import { monitoredShadowBatch, verifyGreenhousePosting } from "./hosted-shadow.ts";

const vacancy: CollectedVacancy = {
  sourceId: "acumen-greenhouse-pilot", employerId: "employer-083-acumen", sourceKey: "12345", requisitionId: "12345",
  title: "Vacancy fixture", sourceUrl: "https://job-boards.greenhouse.io/acumen/jobs/12345",
  applyUrl: "https://job-boards.greenhouse.io/acumen/jobs/12345", description: "Retained duty", location: "Kenya",
  sourceType: "Official ATS", evidence: "Public detail", discoveredAt: "2026-12-12T20:41:59Z",
};

test("verification fetches only the exact registered detail and requires matching content and public form fields", async () => {
  const requestFor = (change: Record<string, unknown> = {}) => (async (url, options) => {
    assert.equal(url, "https://boards-api.greenhouse.io/v1/boards/acumen/jobs/12345?questions=true");
    assert.equal(options?.redirect, "error");
    return Response.json({ id: 12345, title: vacancy.title, absolute_url: vacancy.sourceUrl,
      content: vacancy.description, location: { name: vacancy.location },
      questions: [{ required: true, fields: ["first_name", "last_name", "email"].map(name => ({ name })) }], ...change });
  }) as typeof fetch;
  assert.equal((await verifyGreenhousePosting(vacancy, requestFor())).outcome, "verified");
  assert.equal((await verifyGreenhousePosting(vacancy, requestFor({ content: "Changed evidence" }))).outcome, "conflicting");
  assert.equal((await verifyGreenhousePosting(vacancy, requestFor({ questions: [] }))).outcome, "unknown");
  const rejectNetwork = (async () => { assert.fail("An unregistered URL must not be fetched"); }) as typeof fetch;
  assert.equal((await verifyGreenhousePosting({ ...vacancy, applyUrl: "https://localhost/" }, rejectNetwork)).outcome, "unknown");
});

test("fresh monitor intake preserves a failed source and keeps observed links unverified", () => {
  const checkedAt = "2026-12-12T20:41:59Z";
  const failed = sources.find(source => source.id === "partech-workable")!;
  const raw = JSON.stringify({ schemaVersion: 1, startedAt: checkedAt, completedAt: checkedAt,
    sources: [{ sourceId: "acumen-greenhouse", employerId: vacancy.employerId,
      sourceUrl: "https://boards-api.greenhouse.io/v1/boards/acumen/jobs?content=true", checkedAt, status: "complete", count: 1 },
    { sourceId: failed.id, employerId: failed.employerId, sourceUrl: failed.url, checkedAt, status: "parser_error", count: 0 }],
    candidates: [{ job: { id: vacancy.sourceKey, title: vacancy.title, employerId: vacancy.employerId, detailUrl: vacancy.sourceUrl,
      applicationUrl: vacancy.applyUrl, description: vacancy.description, lastSeen: checkedAt,
      sightings: { "acumen-greenhouse": { lastSeen: checkedAt, consecutiveAbsences: 0 } } } }],
  });
  const batch = monitoredShadowBatch(raw, [], new Date("2026-12-13T01:20:00Z"));
  assert.equal(batch.day, "2026-12-12");
  assert.equal(batch.checks[0].vacancies[0].vacancy.applicationRouteStatus, "unknown");
  assert.equal(batch.checks[0].sourceReviews, undefined);
  assert.equal(batch.checks[1].result.outcome, "failed");
  assert.deepEqual(batch.checks[1].vacancies, []);
  assert.throws(() => monitoredShadowBatch(raw, [], new Date("2026-12-13T09:00:00Z")), /less than 12 hours/);
});

test("the private ten-source pilot is ingested by exact registered employer and route", () => {
  const at = "2026-12-12T20:41:59Z";
  const ids = ["afreximbank-workable-retained", "verod-bamboohr", "meridiam-recruitee", "partech-workable",
    "findev-workable", "crossboundary-jazzhr", "acumen-greenhouse-pilot", "ebrd-successfactors",
    "standard-bank-smartrecruiters", "open-capital-jazzhr"];
  const rows = ids.map(id => {
    const source = sources.find(row => row.id === id)!;
    return { sourceId: id.replace(/-(?:pilot|retained)$/, ""), employerId: source.employerId, sourceUrl: source.url,
      checkedAt: at, status: "complete", count: 0 };
  });
  const batch = (rows: unknown[]) => monitoredShadowBatch(JSON.stringify({ schemaVersion: 1, startedAt: at, completedAt: at,
    sources: rows, candidates: [] }), [], new Date(at));
  assert.deepEqual(batch([...rows, { ...rows[0], sourceId: "unapproved-pilot" }]).checks.map(check => check.sourceId), ids);
  assert.throws(() => batch([{ ...rows[1], sourceUrl: rows[2].sourceUrl }]), /differs from the registered source/);
  assert.throws(() => batch([{ ...rows[8], employerId: rows[9].employerId }]), /differs from the registered source/);
});
