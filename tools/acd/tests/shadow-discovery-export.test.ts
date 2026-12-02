import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { buildOfficialShadowBatch } from "../official-shadow-discovery.ts";
import { buildRetainedShadowBatch } from "../retained-shadow-discovery.ts";
import { buildShadowDiscoveryBatch } from "../shadow-discovery-export.ts";
import type { Source } from "../types.ts";

const day = "2026-11-30";
const checkedAt = `${day}T17:01:00.000Z`;
const detailAt = `${day}T18:00:00.000Z`;
const vacancyUrl = "https://example.test/roles/1";
const sourceId = "registered-board";
const makeSource = (id: string): Source => ({
  id, employerId: "employer-fixture", type: "official_ats", url: `https://example.test/boards/${id}`,
  priority: 1, active: false, required: false, accessMethod: "manual_review",
  lastVerified: "", expectedCoverage: "Synthetic fixture", notes: "",
});
const board = makeSource(sourceId);
const failed = makeSource("failed-board");
const catalogue = [{ id: "ACD-FIXTURE", sourceUrl: vacancyUrl, applyUrl: vacancyUrl }];
const raw = JSON.stringify({
  schemaVersion: 1, startedAt: `${day}T17:00:00.000Z`, completedAt: `${day}T17:02:00.000Z`,
  sources: [
    { sourceId: "upstream-board", checkedAt, employerId: board.employerId, sourceUrl: board.url, count: 20, status: "complete", issues: [] },
    { sourceId: failed.id, checkedAt, employerId: failed.employerId, sourceUrl: failed.url, count: 0, status: "parser_error", issues: ["No explicit empty marker"] },
  ],
  candidates: [{ job: {
    id: "official-key", employerId: board.employerId, title: "Investment Analyst",
    detailUrl: vacancyUrl, lastSeen: checkedAt, deadline: "2026-12-30",
    sightings: { "upstream-board": { lastSeen: checkedAt, consecutiveAbsences: 0 } },
  } }],
});
const duty = "Build project finance models.";
const selection = {
  day, reportSha256: createHash("sha256").update(raw).digest("hex"),
  sources: [
    { upstreamSourceId: "upstream-board", registeredSourceId: sourceId, details: [{
      sourceKey: "official-key", postingUrl: vacancyUrl, checkedAt: detailAt,
      application: "unknown" as const, applicationUrl: vacancyUrl, detailExcerpt: duty, responsibilities: [duty],
      location: "Nairobi", note: "Apply redirected to a generic board.",
    }] },
    { upstreamSourceId: failed.id, registeredSourceId: failed.id, details: [] },
  ],
};

test("builds a deterministic daily-shadow batch with bounded and failed checks", () => {
  const output = buildShadowDiscoveryBatch(raw, catalogue, selection, [board, failed]);
  assert.deepEqual(output, buildShadowDiscoveryBatch(raw, catalogue, selection, [board, failed]));
  const [check, failure] = output.checks;
  assert.equal(check.result.outcome, "partial");
  assert.equal(check.result.checkedAt, detailAt);
  assert.equal(check.result.observations[0].existingOpportunityId, "ACD-FIXTURE");
  assert.equal(check.result.observations[0].sourceText, `Investment Analyst\n\nNairobi\n\n${duty}`);
  assert.equal(check.vacancies[0].vacancy.sourceId, sourceId);
  assert.equal(check.vacancies[0].vacancy.applicationRouteStatus, "unknown");
  assert.equal(check.vacancies[0].vacancy.deadline, undefined);
  assert.equal(check.vacancies[0].retainedListing.deadline, "2026-12-30");
  assert.equal(check.vacancies[0].retainedListing.observedAt, checkedAt);
  assert.deepEqual(check.vacancies[0].evidence.responsibilities, [duty]);
  assert.equal(failure.result.outcome, "failed");
  assert.equal(failure.vacancies.length, 0);
  assert.match(failure.result.issues[0], /No explicit empty marker/);
});

test("rejects a mismatched feed, missing duty citation, or unbound private export", () => {
  assert.throws(() => buildShadowDiscoveryBatch(raw + " ", catalogue, selection, [board, failed]), /differs/);
  assert.throws(() => buildShadowDiscoveryBatch(raw, catalogue, selection, [{ ...board, url: vacancyUrl }, failed]), /exact board URL/);
  const invalid = structuredClone(selection);
  invalid.sources[0].details[0].responsibilities = ["No such duty in the detail."];
  assert.throws(() => buildShadowDiscoveryBatch(raw, catalogue, invalid, [board, failed]), /absent from retained vacancy text/);
});

test("retained intake preserves feed observations, provenance and unverified Apply routes", () => {
  const report = JSON.parse(raw);
  const job = report.candidates[0].job;
  const applyUrl = "https://example.test/roles/1/apply";
  report.candidates[0].event = "new";
  Object.assign(job, { firstSeen: checkedAt, requisitionId: "REQ-1", applicationUrl: applyUrl, description: duty });
  report.sources[0].count = 1;
  const snapshot = JSON.stringify(report);
  const retained = {
    day, reportSha256: createHash("sha256").update(snapshot).digest("hex"), expectedNewIdentities: 1,
    sources: [{ upstreamSourceId: "upstream-board", registeredSourceId: sourceId, expectedListings: 1, investmentLegalRequisitions: ["REQ-1"] }],
  };
  const inputCatalogue = JSON.stringify({ records: catalogue });
  const output = buildRetainedShadowBatch(snapshot, inputCatalogue, retained, [board]);
  assert.deepEqual(output, buildRetainedShadowBatch(snapshot, inputCatalogue, retained, [board]));
  const [check] = output.checks;
  const [handoff] = check.vacancies;
  assert.equal(check.result.checkedAt, checkedAt);
  assert.equal(check.result.outcome, "success");
  assert.equal(handoff.vacancy.sourceId, sourceId);
  assert.equal(handoff.vacancy.description, duty);
  assert.equal(handoff.vacancy.applicationRouteStatus, "unknown");
  assert.equal(handoff.vacancy.applyUrl, applyUrl);
  assert.equal(handoff.vacancy.deadline, undefined);
  assert.equal(handoff.retainedListing.deadline, "2026-12-30");
  assert.equal(handoff.availability, "unverified");
  assert.equal(handoff.retainedListing.sourceId, "upstream-board");
  assert.equal(handoff.investmentLegalReview, true);
  assert.deepEqual(handoff.evidence.responsibilities, []);
  assert.deepEqual(output.manifest.privateNewIdentities[0].exactCatalogueIds, ["ACD-FIXTURE"]);
  assert.equal(output.manifest.results[1].outcome, "failed");
  assert.throws(() => buildRetainedShadowBatch(snapshot, inputCatalogue, retained, [{ ...board, active: true }]), /inactive official/);
  assert.throws(() => buildRetainedShadowBatch(snapshot, inputCatalogue, { ...retained, expectedNewIdentities: 2 }, [board]), /new identities/);
});

test("private-new intake keeps selected source denominators, partial evidence and the parser failure", () => {
  const report = JSON.parse(raw);
  report.candidates[0].event = "new";
  report.candidates[0].job.firstSeen = checkedAt;
  report.sources[0].count = 2;
  report.candidates.push({
    event: "unchanged", job: {
      ...report.candidates[0].job, id: "unchanged-key", title: "Other retained vacancy", detailUrl: "https://example.test/roles/2",
    },
  });
  const snapshot = JSON.stringify(report);
  const retained = {
    day, reportSha256: createHash("sha256").update(snapshot).digest("hex"), expectedNewIdentities: 1,
    cohort: "private-new" as const,
    sources: [
      { upstreamSourceId: "upstream-board", registeredSourceId: sourceId, expectedListings: 2, expectedSelectedListings: 1, investmentLegalRequisitions: [] },
      { upstreamSourceId: failed.id, registeredSourceId: failed.id, expectedListings: 0, expectedSelectedListings: 0, investmentLegalRequisitions: [] },
    ],
  };
  const inputCatalogue = JSON.stringify({ records: catalogue });
  const output = buildRetainedShadowBatch(snapshot, inputCatalogue, retained, [board, failed]);
  const [check, failure] = output.checks;
  assert.equal(check.result.outcome, "partial");
  assert.match(check.result.issues.at(-1)!, /selected 1 of 2/);
  assert.deepEqual(check.result.observations.map(item => item.sourceVacancyKey), ["official-key"]);
  assert.equal(check.result.observations[0].sourceText, "Investment Analyst");
  assert.equal(check.vacancies[0].vacancy.description, undefined);
  assert.equal(check.vacancies[0].retainedListing.deadline, "2026-12-30");
  assert.equal(failure.result.outcome, "failed");
  assert.match(failure.result.issues[0], /No explicit empty marker/);
  assert.deepEqual(failure.vacancies, []);
  assert.equal(output.manifest.results[0].outcome, "success");
  assert.equal(output.manifest.intake?.[0].reportedCount, 2);
  assert.equal(output.manifest.intake?.[0].selectedCount, 1);

  assert.throws(() => buildRetainedShadowBatch(snapshot, inputCatalogue, { ...retained, sources: retained.sources.slice(1) }, [board, failed]), /every reported new identity/);
  const wrongCount = structuredClone(retained);
  wrongCount.sources[0].expectedSelectedListings = 2;
  assert.throws(() => buildRetainedShadowBatch(snapshot, inputCatalogue, wrongCount, [board, failed]), /Selected listing count/);
});

test("exports a dated official recheck without inventing a content revision or source coverage", () => {
  const rawCatalogue = JSON.stringify({ records: catalogue });
  const previous = buildShadowDiscoveryBatch(raw, catalogue, selection, [board, failed]);
  const rawPrevious = JSON.stringify(previous);
  const checkedAt = "2026-11-30T23:01:00Z";
  const input: Parameters<typeof buildOfficialShadowBatch>[0] = {
    day: "2026-12-01",
    catalogueSha256: createHash("sha256").update(rawCatalogue).digest("hex"),
    priorBatchSha256: createHash("sha256").update(rawPrevious).digest("hex"),
    checks: [{ sourceId, boardUrl: board.url, checkedAt, result: "partially_successful", listed: 10, boardTotal: 20,
      detailAttempts: 1, note: "Bounded sample.", postings: [{ key: "official-key", url: vacancyUrl,
        title: "Investment Analyst", location: "Nairobi", country: "Kenya", duties: [duty], context: "Role detail.",
        retainPriorText: true, investmentLegalReview: true,
        application: { check: "role-specific-sign-in", url: "https://example.test/roles/1/login", note: "Same role ID." } }] },
    { sourceId: failed.id, boardUrl: failed.url, checkedAt, result: "blocked", listed: null, boardTotal: null,
      detailAttempts: 0, note: "Public monitor blocked.", postings: [] }],
  };
  const exported = buildOfficialShadowBatch(input, rawCatalogue, rawPrevious, [board, failed]);
  const [partial, failure] = exported.checks;
  assert.equal(partial.result.outcome, "partial");
  assert.equal(partial.result.observations[0].existingOpportunityId, "ACD-FIXTURE");
  assert.equal(partial.result.observations[0].contentHash, previous.checks[0].result.observations[0].contentHash);
  assert.equal(partial.vacancies[0].availability, "available");
  assert.equal(partial.vacancies[0].investmentLegalReview, true);
  assert.match(partial.result.issues[0], /10 of 20.*1 verified/);
  assert.equal(failure.result.outcome, "failed");
  assert.deepEqual(failure.vacancies, []);

  assert.throws(() => buildOfficialShadowBatch(input, rawCatalogue + " ", rawPrevious, [board, failed]), /Catalogue differs/);
  assert.throws(() => buildOfficialShadowBatch(input, rawCatalogue, rawPrevious + " ", [board, failed]), /Previous handoff differs/);
  assert.throws(() => buildOfficialShadowBatch(input, rawCatalogue, rawPrevious, [{ ...board, url: vacancyUrl }, failed]), /registered official board/);
  const wrongLocation = structuredClone(input);
  wrongLocation.checks[0].postings[0].location = "Kampala";
  assert.throws(() => buildOfficialShadowBatch(wrongLocation, rawCatalogue, rawPrevious, [board, failed]), /does not match prior/);
  const unresolvedLegalReview = structuredClone(input);
  delete unresolvedLegalReview.checks[0].postings[0].investmentLegalReview;
  assert.throws(() => buildOfficialShadowBatch(unresolvedLegalReview, rawCatalogue, rawPrevious, [board, failed]), /Investment Legal review explicitly/);
  input.checks[0].checkedAt = "2026-11-30T22:59:00Z";
  assert.throws(() => buildOfficialShadowBatch(input, rawCatalogue, rawPrevious, [board, failed]), /Invalid dated check/);
});
