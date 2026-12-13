import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "pg";
import { ACD_V2_CONTRACT_VERSION, ACD_V2_TAXONOMY_VERSION } from "../../../src/contracts/acd-v2.ts";
import { digest } from "../editorial-reference/evaluate-holdout-v11.mjs";
import { compareAutonomousDiscovery } from "./autonomous-discovery-comparison.ts";
import { simulateAutonomousPublication } from "./autonomous-publication-simulation.ts";

const at = "2026-12-14T07:00:00Z";
const snapshot = { schemaVersion: 1 as const, sourceRef: "fixture", observedAt: at };
const official = "https://example.invalid/jobs/";

test("discovery comparison distinguishes exact identity, complete-source misses, limited coverage and unconfirmed additions", () => {
  const employers = ["bank-1", "bank-2"];
  const rows = [
    { id: "observed", employerId: employers[0], requisitionId: "R123", sourceUrl: official + "r123" },
    { id: "extra", employerId: employers[0], requisitionId: "R124", sourceUrl: official + "r124" },
    { id: "unknown-new", employerId: employers[0], requisitionId: "R125", sourceUrl: official + "r125" },
  ];
  const run = JSON.stringify({ schemaVersion: 1, startedAt: at, completedAt: at, sources: [
    { sourceId: "s1", employerId: employers[0], sourceUrl: official, checkedAt: at, status: "complete", count: 3 },
    { sourceId: "s2", employerId: employers[1], sourceUrl: official, checkedAt: at, status: "inaccessible", count: 0 },
  ], candidates: rows.map(row => ({ job: { ...row, title: row.id, detailUrl: row.sourceUrl,
    lastSeen: at, sightings: { s1: { lastSeen: at, consecutiveAbsences: 0 } } } })) });
  const catalogue = { ...snapshot, records: [{ ...rows[0], id: "old-id", sourceUrl: rows[0].sourceUrl + "?utm_source=fixture" }] };
  const research = { ...snapshot, checkedEmployerIds: employers, records: [
    { ...rows[1], id: "research-extra", eligibility: "in-scope" as const, availability: "active" as const },
    { id: "missed", employerId: employers[0], requisitionId: "missing", eligibility: "in-scope" as const, availability: "active" as const },
    { id: "out-of-coverage", employerId: employers[1], requisitionId: "unknown", eligibility: "in-scope" as const, availability: "active" as const },
  ] };
  const result = compareAutonomousDiscovery(run, catalogue, research);
  assert.equal(result.coverage.employersAttempted, 2);
  assert.equal(result.coverage.employersWithCompleteSource, 1);
  assert.equal(result.catalogue.rows[0].kind, "exact");
  assert.equal(result.independent?.missedWithCompleteSource, 1);
  assert.equal(result.independent?.absentWithLimitedCoverage, 1);
  assert.deepEqual(result.independent?.additions, [
    { id: "extra", assessment: "independently-relevant" }, { id: "unknown-new", assessment: "unconfirmed" },
  ]);
  assert.equal(compareAutonomousDiscovery(run, catalogue).independent, null);
});

test("publication simulation uses only the fresh binding and current source facts, and has no write path", async () => {
  const sourceUrl = official + "fixture";
  const applyUrl = sourceUrl + "/apply";
  const id = "discovery:00000000-0000-4000-8000-000000000001";
  const version = "a".repeat(64);
  const duty = "Lead independent credit assessment for infrastructure projects.";
  const binding = {
    id, observedRevisionId: "fixture", revisionId: "fixture", sourceRevision: version, evidenceRevision: version,
    recordRevision: version, inferenceKey: version, availability: "active",
    verifiedApplyDigest: digest(applyUrl), sourceUrlDigest: digest(sourceUrl),
  };
  const preApproval = { cohort: "fresh", day: "2026-12-14", inputHash: version, cases: [binding] };
  const manifest = { ...preApproval, approvalDigest: digest(preApproval) };
  const proposal = {
    id: "fixture", envelope: {
      evidenceRevision: version, investmentLegalReview: false,
      proposal: {
        opportunityId: id, sourceRevision: version, contractVersion: ACD_V2_CONTRACT_VERSION,
        taxonomyVersion: ACD_V2_TAXONOMY_VERSION, scopeRecommendation: "in-scope",
        result: { kind: "mapped", classification: { areaId: "banking-structured-finance", subcategoryId: "project-structured-finance",
          jobFunction: "Risk & Underwriting", sourceUrl } },
      },
      citations: { eligibility: [{ ref: "duty:1", quote: duty }], geography: [{ ref: "country", quote: "Kenya" }],
        classification: [{ ref: "duty:1", quote: duty }], legal: [] },
    },
  };
  const sourceReview = { sourceUrl, verifiedApplyUrl: applyUrl, checkedAt: at, availability: "active",
    identity: "confirmed", africa: { basis: "african-location", citation: { ref: "country", quote: "Kenya" } } };
  const fixture = { id, source_id: "acumen-greenhouse-pilot", current: true, blocked_reason: null,
    sourceReview, proposal, sourceUrl, applyUrl, availability: "available", boardSection: "Jobs",
    excerpts: { "duty:1": duty, country: "Kenya" }, legalRequired: false, conflicting: false };
  const simulate = (row: typeof fixture) => simulateAutonomousPublication({ query: async (sql: string) => {
    assert.match(sql.trim(), /^SELECT\b/);
    return { rows: sql.includes("SELECT latest.case_id") ? [] : [row] };
  } } as unknown as Pool, manifest, new Date("2026-12-14T09:30:00Z"));
  const report = await simulate(fixture);
  assert.equal(report.publicWrites, 0);
  assert.equal(report.liveInferenceRequests, 0);
  assert.equal(report.separatePublicationApproval, 1);
  assert.equal((await simulate({ ...fixture, legalRequired: true })).routes[0].reason, "mandatory-investment-legal");
  assert.equal((await simulate({ ...fixture, current: false })).routes[0].reason, "stale-manifest-binding");
  assert.equal((await simulate({ ...fixture, sourceReview: { ...sourceReview, checkedAt: "2026-12-13T07:00:00Z" } })).routes[0].reason,
    "verify-current-official-source");
});
