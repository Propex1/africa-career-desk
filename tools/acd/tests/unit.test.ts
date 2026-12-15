import assert from "node:assert/strict";
import test from "node:test";
import { classify } from "../classifier.ts";
import { findDuplicates } from "../dedupe.ts";
import { monitoringResult, vacancyUrlKey } from "../monitoring-result.ts";
import { atsRequisitionUrlKey, duplicateKey, normalizeText, normalizeUrl } from "../normalize.ts";
import { AcdDatabase } from "../db.ts";
import { collectSource, workableHumanUrl } from "../collectors.ts";
import { sources } from "../registry.ts";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Script } from "node:vm";
import { pulaDetail, pulaList, workableFeed } from "./fixtures.ts";
import { reviewHtml } from "../server.ts";
import { batchesHtml } from "../batches-page.ts";
import { normalizeLocation } from "../location.ts";
import { assessFreshness, confirmationIsValid, isGenuineRepost } from "../freshness.ts";
import { assessReadiness } from "../readiness.ts";
import { isNewlyPublished, sortByFirstPublication, withFirstPublicationDate } from "../../../src/lib/opportunity-publication.ts";
import { BATCH_SIZE, batches, employerRegistry, validateBatches } from "../batches.ts";
import { exportHostedResearchBatch, prepareResearchBatch, readResearchTask, saveEmployerResearchResult, validateEmployerResearchResult, validateResearchBatch } from "../research.ts";
import { previewResearchImport } from "../import-preview.ts";
import { importResearchRun } from "../research-import.ts";
import { EMPLOYER_RESEARCH_RESULT_SCHEMA_VERSION, EMPLOYER_RESEARCH_RESULT_STRUCTURED_SCHEMA_VERSION, type EmployerResearchResult, type EmployerResearchResultV1_1, type ResearchTaskEmployer } from "../types.ts";

function removeTemp(root: string) {
  try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  catch (error) { if (process.platform !== "win32") throw error; }
}

test("normalizes URLs and cautious duplicate keys", () => {
  assert.equal(normalizeUrl("https://x.example/jobs/1/?utm_source=test#top"), "https://x.example/jobs/1");
  assert.equal(duplicateKey("pula", "Investment Manager", "Nairobi"), duplicateKey("pula", " investment-manager ", " Nairobi "));
});

test("recognizes a JazzHR slug change as the same requisition throughout intake", () => {
  const oldUrl = "https://crossboundary.applytojob.com/apply/XwOeUO2FLt/associate-gambia";
  const sourceUrl = "https://crossboundary.applytojob.com/apply/XwOeUO2FLt/Associate-The-Gambia";
  const candidate = {
    sourceKey: "gambia", sourceId: "crossboundary-jazzhr", employerId: "employer-091-crossboundary-group",
    sourceUrl, title: "Associate - The Gambia", sourceType: "Official ATS", evidence: "fixture",
    discoveredAt: "2026-12-15T00:30:00Z",
  };
  const catalogue = [{ id: "ACD-0323", sourceUrl: oldUrl, applyUrl: oldUrl }];
  const existing = { employerId: candidate.employerId, title: "Associate — Gambia", sourceUrl: oldUrl };
  assert.equal(findDuplicates(candidate, [existing])[0]?.basis, "requisition_id");
  assert.equal(findDuplicates({ ...candidate, requisitionId: "first" },
    [{ ...existing, requisitionId: "second" }]).some(match => match.kind === "exact"), false);
  assert.equal(vacancyUrlKey(oldUrl), vacancyUrlKey(sourceUrl));
  assert.notEqual(vacancyUrlKey(oldUrl), vacancyUrlKey(oldUrl.replace("crossboundary", "opencapitaladvisors")));
  assert.notEqual(vacancyUrlKey(oldUrl), vacancyUrlKey(oldUrl.replace("XwOeUO2FLt", "XwOeUO2FLx")));
  const source = sources.find(entry => entry.id === candidate.sourceId)!;
  const observation = monitoringResult("gambia-requisition-alias", source, candidate.discoveredAt,
    { result: "successful", vacancies: [candidate] }, catalogue).observations[0];
  assert.equal(observation.existingOpportunityId, "ACD-0323");
  assert.equal(observation.sourceUrl, sourceUrl);
});

test("bounds ATS requisition matching to exact provider and tenant routes", () => {
  assert.equal(atsRequisitionUrlKey("https://apply.workable.com/afreximbank/jobs/view/878EE60088.md"),
    atsRequisitionUrlKey("https://apply.workable.com/afreximbank/j/878EE60088/apply"));
  assert.equal(atsRequisitionUrlKey("https://boards-api.greenhouse.io/v1/boards/acumen/jobs/8960167002?questions=true"),
    atsRequisitionUrlKey("https://job-boards.greenhouse.io/acumen/jobs/8960167002"));
  assert.equal(atsRequisitionUrlKey("https://apply.workable.com/afreximbank/jobs.md"), undefined);
  assert.equal(atsRequisitionUrlKey("https://crossboundary.applytojob.com.example.test/apply/XwOeUO2FLt/associate-gambia"), undefined);
  assert.equal(atsRequisitionUrlKey("http://crossboundary.applytojob.com/apply/XwOeUO2FLt/associate-gambia"), undefined);
});

test("included employers have stable explicit batches without reshuffling", () => {
  assert.equal(employerRegistry.employers.length, 418);
  assert.deepEqual(batches.map((batch) => batch.employerIds.length), [20, 20, 20, 20, 20, 20, 20, 23, 20, 23, 7, 20, 16, 20, 5, 20, 20, 20, 20, 18, 18, 20, 8]);
  assert.equal(new Set(batches.flatMap((batch) => batch.employerIds)).size, employerRegistry.employers.length);
  assert.equal(BATCH_SIZE, 20);
  assert.deepEqual(batches.find((batch) => batch.id === "batch-08")?.employerIds.slice(0, 2), [
    "employer-154-nigeria-sovereign-investment-authority-nsia",
    "employer-155-ghana-infrastructure-investment-fund-giif",
  ]);
});

test("Batch 11 prepares manual ATS handoffs without enabling unattended discovery", () => {
  const prepared = prepareResearchBatch(process.cwd(), { batchId: "batch-11", dryRun: true });
  assert.equal(prepared.task.employers.length, 7);
  const ecobank = prepared.task.employers.find((employer) => employer.displayName.startsWith("Ecobank"));
  assert.ok(ecobank?.sources.some((source) => source.type === "official_ats" && source.required && source.url?.includes("CX_1004")));
  assert.ok(ecobank?.sources.some((source) => source.type === "official_ats" && !source.required && source.url?.includes("CX_1010")));
  const ids = new Set(prepared.task.selectedEmployerIds);
  assert.ok(sources.every((source) => !ids.has(source.employerId) || !source.active));
  const norfund = employerRegistry.employers.find((employer) => employer.workbookId === 52)!;
  assert.equal(norfund.otherVerifiedSources.find((source) => source.id === "norfund-careers")?.required, false);
  assert.ok(norfund.otherVerifiedSources.some((source) => source.url === norfund.careersUrl && source.required));
});

test("Batch 21 prepares the Fedgroup ATS and preserves the catalogue's Vodafone Egypt identity", () => {
  const { task } = prepareResearchBatch(process.cwd(), { batchId: "batch-21", dryRun: true });
  const fedgroup = task.employers.find((employer) => employer.id === "employer-440-fedgroup-financial-holdings");
  const vodacom = task.employers.find((employer) => employer.id === "employer-222-vodacom");
  assert.ok(fedgroup?.sources.some((source) => source.type === "official_ats" && source.url === "https://applybe.com/fedgroup/search/results/all/1"));
  assert.ok(vodacom?.aliases.includes("Vodafone Egypt"));
  assert.ok(vodacom?.sources.some((source) => source.type === "official_ats" && source.url && new URL(source.url).searchParams.get("filter_country") === "Egypt"));
  const ids = new Set(task.selectedEmployerIds);
  assert.ok(sources.filter((source) => ids.has(source.employerId)).every((source) => !source.active));
});

test("new group coverage preserves Ninety One history and distinguishes the Bridge affiliates", () => {
  const ninetyOne = employerRegistry.employers.find((employer) => employer.id === "employer-045-ninety-one");
  assert.ok(ninetyOne?.otherVerifiedSources.some((source) => source.id === "ninety-one-official"));
  assert.deepEqual(ninetyOne?.otherVerifiedSources.filter((source) => source.type === "official_ats").map((source) => source.url), [
    "https://externalcareers.ninetyone.com/experienced-hires/",
    "https://externalcareers.ninetyone.com/graduates/",
  ]);
  const bridge = employerRegistry.employers.find((employer) => employer.id === "employer-453-bridge-securities-cote-divoire");
  const bridgeAssetManagement = employerRegistry.employers.find((employer) => employer.id === "employer-372-bridge-asset-management-cote-divoire");
  assert.equal(bridge?.workbookId, 179);
  assert.equal(bridge?.careersUrl, "https://www.bridge-securities.com/carrieres/offres-demplois");
  assert.equal(bridgeAssetManagement?.careersUrl, "https://www.bridge-am.com/carrieres");
  for (const employer of [ninetyOne, bridge, bridgeAssetManagement]) {
    assert.ok(employer);
    assert.ok(sources.filter((source) => source.employerId === employer.id).every((source) => !source.active));
  }
});

test("Phase 2 reuses catalogue IDs and keeps Enko's related entities under one research record", () => {
  const expanded = employerRegistry.employers.slice(213, 274);
  assert.equal(expanded.length, 61);
  assert.ok(expanded.some((employer) => employer.id === "employer-220-mtn-group"));
  assert.ok(expanded.some((employer) => employer.id === "employer-278-aruwa-capital-management"));
  const enko = expanded.filter((employer) => employer.displayName.startsWith("Enko Capital"));
  assert.equal(enko.length, 1);
  const task = prepareResearchBatch(process.cwd(), { batchId: "batch-14", dryRun: true }).task;
  const watch = task.employers.find((employer) => employer.id === enko[0].id);
  assert.ok(watch?.sources.some((source) => source.url === "https://enkocapital.ci/enko-capital/" && !source.required));
  assert.ok(watch?.sources.every((source) => source.accessMethod !== "http_json"));
  assert.ok(sources.every((source) => !expanded.some((employer) => employer.id === source.employerId) || !source.active));
});

test("Greenhouse pilot preserves posting IDs and distinguishes empty, partial and failed coverage", async (t) => {
  const source = sources.find((entry) => entry.id === "acumen-greenhouse-pilot")!;
  assert.equal(source.active, false);
  const job = { id: 8960167002, title: "Investment Readiness", absolute_url: "https://job-boards.greenhouse.io/acumen/jobs/8960167002", location: { name: "Nairobi, Kenya" }, content: "Official role evidence" };
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [job, job, { id: 2 }] }));
  const partial = await collectSource(source);
  assert.equal(partial.result, "partially_successful");
  assert.equal(partial.vacancies.length, 1);
  assert.equal(partial.vacancies[0].sourceKey, "8960167002");
  assert.equal(partial.vacancies[0].location, "Nairobi, Kenya");
  assert.equal(partial.vacancies[0].applicationRouteStatus, "unknown");
  fetch.mock.mockImplementation(async () => Response.json({ jobs: [] }));
  assert.equal((await collectSource(source)).result, "no_vacancies_found");
  fetch.mock.mockImplementation(async () => Response.json({}));
  assert.equal((await collectSource(source)).result, "parser_error");
  fetch.mock.mockImplementation(async () => new Response(null, { status: 429 }));
  assert.equal((await collectSource(source)).result, "rate_limited");
  fetch.mock.mockImplementation(async () => { throw new Error("connection refused"); });
  assert.equal((await collectSource(source)).result, "inaccessible");
});

test("Batch 8 adds only the approved Nigeria identities and prepares all 23 without research", () => {
  const expected = [
    "Bank of Industry (BOI)", "Development Bank of Nigeria (DBN)", "Nigerian Export-Import Bank (NEXIM)",
    "Ministry of Finance Incorporated (MOFI)", "Family Homes Funds (FHFL)", "Afrinvest", "United Capital",
    "Vetiva", "Quest Merchant Bank", "First Asset Management", "AVA Capital", "Argentil Group", "Meristem",
    "Cordros Capital", "Parthian Partners", "Zedcrest Group", "FSDH Group / FSDH Capital", "Norrenberger",
    "AIICO Capital", "FCMB Capital Markets", "All On",
  ];
  const added = employerRegistry.employers.filter((employer) => Number(employer.id.split("-")[1]) >= 188 && Number(employer.id.split("-")[1]) <= 208);
  assert.deepEqual(added.map((employer) => employer.displayName), expected);
  assert.deepEqual(added.map((employer) => Number(employer.id.split("-")[1])), Array.from({ length: 21 }, (_, i) => 188 + i));
  assert.doesNotThrow(validateBatches);
  const normalizeAlias = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const normalize of [normalizeText, normalizeAlias]) {
    for (const employer of added) {
      const others = new Set(employerRegistry.employers.filter((other) => other.id !== employer.id).flatMap((other) => [other.displayName, ...other.aliases]).map(normalize));
      assert.ok(employer.aliases.every((alias) => !others.has(normalize(alias))), employer.displayName);
    }
  }
  const byName = (name: string) => added.find((employer) => employer.displayName === name)!;
  assert.ok(byName("Quest Merchant Bank").aliases.includes("FBNQuest Merchant Bank"));
  assert.ok(byName("First Asset Management").aliases.includes("FBNQuest Asset Management"));
  assert.ok(byName("AVA Capital").aliases.includes("AVA Global Asset Managers"));
  for (const alias of ["Argentil Capital", "Argentil Capital Management"]) assert.ok(byName("Argentil Group").aliases.includes(alias));
  for (const alias of ["FSDH Merchant Bank", "FSDH Asset Management"]) assert.ok(byName("FSDH Group / FSDH Capital").aliases.includes(alias));
  const names = new Set(employerRegistry.employers.flatMap((employer) => [employer.displayName, ...employer.aliases]).map(normalizeAlias));
  for (const held of ["NIRSAL Plc", "Consonance Investment Managers", "EchoVC", "Greenhouse Capital", "Microtraction", "Synergy Capital Managers", "Comercio Partners"]) assert.ok(!names.has(normalizeAlias(held)));
  for (const employer of added) {
    assert.equal(employer.batchId, "batch-08");
    assert.equal(employer.sourceStatus, "Not researched");
    assert.equal(employer.inclusionDecision, "Include");
    assert.equal(employer.priority, undefined);
    assert.equal(employer.workbookId, undefined);
    assert.deepEqual(employer.otherVerifiedSources, []);
    assert.equal(employer.careersUrl, "");
  }
  const root = mkdtempSync(join(tmpdir(), "acd-batch08-preview-"));
  try {
    const preview = prepareResearchBatch(root, { batchId: "batch-08", batchRunId: "batch-08-expanded-preview", dryRun: true });
    assert.equal(preview.task.employers.length, 23);
    assert.equal(preview.task.scope, "full_batch");
    assert.deepEqual(preview.task.employers.slice(2).map((employer) => employer.displayName), expected);
    assert.equal(preview.created, false);
    assert.equal(existsSync(join(root, "data")), false);
  } finally { removeTemp(root); }
});

// Preserve the original two-employer full-batch fixtures for historical-run validation/import tests.
// These snapshots are written only under each test's temporary root, never into repository history.
function prepareHistoricalBatch8Fixture(root: string, options: Parameters<typeof prepareResearchBatch>[1]) {
  const preview = prepareResearchBatch(root, { ...options, dryRun: true });
  const task = { ...preview.task, employers: preview.task.employers.slice(0, 2), selectedEmployerIds: preview.task.selectedEmployerIds.slice(0, 2) };
  mkdirSync(join(preview.taskPath, "..", "results"), { recursive: true });
  writeFileSync(preview.taskPath, `${JSON.stringify(task, null, 2)}\n`, { flag: "wx" });
  return { ...preview, task, created: true };
}

test("historical Batch 8 snapshots retain two employers after the registry expansion", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-batch08-history-"));
  try {
    const options = { batchId: "batch-08", batchRunId: "batch-08-historical-fixture" };
    const historical = prepareHistoricalBatch8Fixture(root, options);
    const before = readFileSync(historical.taskPath, "utf8");
    assert.equal(readResearchTask(root, options.batchRunId).employers.length, 2);
    assert.equal(validateResearchBatch(root, options.batchRunId).expected, 2);
    assert.throws(() => prepareResearchBatch(root, options), /different immutable employer selection/);
    assert.equal(readFileSync(historical.taskPath, "utf8"), before);
  } finally { removeTemp(root); }
});

test("Batch 9 includes the requested employers equally and prepares without starting research", () => {
  const expected = [
    "Globeleq", "InfraCredit", "Chapel Hill Denham", "EFG Hermes / EFG Holding",
    "Public Investment Corporation (PIC)", "Standard Chartered CIB", "ATIDI",
    "FSD Africa / FSD Africa Investments", "Norsad Capital", "TLG Capital", "FONSIS",
    "The Sovereign Fund of Egypt", "Fonds Mohammed VI pour l’Investissement",
    "Ithmar Capital", "Apis Partners", "Alta Semper", "EXEO Capital",
    "Acre Impact Capital", "MCB Group / Corporate & Investment Banking",
    "Shelter Afrique Development Bank",
  ];
  const employers = employerRegistry.employers.filter((employer) => employer.batchId === "batch-09");
  assert.deepEqual(employers.map((employer) => employer.displayName), expected);
  for (const employer of employers) {
    assert.equal(employer.inclusionDecision, "Include");
    assert.equal(employer.priority, undefined);
    assert.equal(employer.workbookId, undefined);
    assert.equal(employer.workbookSource, undefined);
    if (["employer-158-chapel-hill-denham", "employer-159-efg-hermes-efg-holding", "employer-161-standard-chartered-cib", "employer-165-tlg-capital", "employer-163-fsd-africa-fsd-africa-investments"].includes(employer.id)) continue;
    assert.equal(employer.sourceStatus, "Not researched");
    assert.deepEqual(employer.otherVerifiedSources, []);
  }
  const root = mkdtempSync(join(tmpdir(), "acd-batch09-preview-"));
  try {
    const preview = prepareResearchBatch(root, { batchId: "batch-09", batchRunId: "batch-09-fixture-preview", dryRun: true });
    assert.equal(preview.task.scope, "full_batch");
    assert.deepEqual(preview.task.employers.map((employer) => employer.displayName), expected);
    assert.deepEqual(preview.task.selectedEmployerIds, employers.map((employer) => employer.id));
    assert.equal(preview.created, false);
    assert.equal(existsSync(join(root, "data")), false);
  } finally { removeTemp(root); }
});

test("Batch 10 preserves the original twelve employers' scope and leads in the expanded task preview", () => {
  const expected = [
    "RMBV", "CDG Invest Growth", "Ekuity Capital", "Al Ahly Capital Holding",
    "Hassan Allam Utilities", "Infinity Power", "CFG Bank / CFG Finance",
    "Attijari Finances Corp", "BMCE Capital", "CI Capital", "Beltone Holding", "NI Capital",
  ];
  const added = employerRegistry.employers.filter((employer) => employer.batchId === "batch-10").slice(0, 12);
  assert.deepEqual(added.map((employer) => employer.displayName), expected);
  const normalizeAlias = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const previousAliases = new Set(employerRegistry.employers.filter((employer) => employer.batchId !== "batch-10").flatMap((employer) => [employer.displayName, ...employer.aliases]).map(normalizeAlias));
  for (const employer of added) {
    assert.equal(employer.priority, undefined);
    assert.equal(employer.sourceStatus, "Not researched");
    assert.ok(employer.aliases.every((alias) => !previousAliases.has(normalizeAlias(alias))));
    assert.ok(employer.otherVerifiedSources.length > 0);
    assert.ok(employer.otherVerifiedSources.every((source) => new URL(source.url).protocol === "https:"));
  }
  const root = mkdtempSync(join(tmpdir(), "acd-batch10-preview-"));
  try {
    const preview = prepareResearchBatch(root, { batchId: "batch-10", batchRunId: "batch-10-fixture-preview", dryRun: true });
    assert.deepEqual(preview.task.employers.slice(0, 12).map((employer) => employer.displayName), expected);
    assert.equal(preview.task.employers.length, 23);
    assert.equal(preview.task.scope, "full_batch");
    assert.equal(preview.created, false);
    assert.equal(existsSync(join(root, "data")), false);
    const employer = (name: string) => preview.task.employers.find((item) => item.displayName === name)!;
    for (const item of added) assert.equal(employer(item.displayName).inclusionRule, item.inclusionRule);
    assert.match(employer("RMBV").manualReviewNotes, /distinct from RMB \/ Rand Merchant Bank/);
    assert.match(employer("Beltone Holding").manualReviewNotes, /distinct from BPE Partners/);
    assert.match(employer("Al Ahly Capital Holding").inclusionRule, /Al Ahly Pharos.*actual hiring entity/);
    assert.ok(employer("Al Ahly Capital Holding").sources.some((source) => source.id.includes("al-ahly-pharos-related-source")));
    assert.match(employer("Hassan Allam Utilities").inclusionRule, /Exclude.*general construction recruitment/);
    assert.match(employer("Infinity Power").inclusionRule, /actual location.*do not automatically classify/);
    assert.match(employer("CFG Bank / CFG Finance").inclusionRule, /Exclude retail banking/);
    const cfgNotes = employer("CFG Bank / CFG Finance").manualReviewNotes;
    assert.match(cfgNotes, /UNVERIFIED RESEARCH LEADS/);
    assert.match(cfgNotes, /Associate, Finance d’Entreprise/);
    assert.match(cfgNotes, /Directeur Finance d’Entreprise/);
    assert.match(cfgNotes, /live vacancy, application-route and duplicate checks/);
    for (const name of ["Ekuity Capital", "NI Capital"]) {
      assert.match(employer(name).manualReviewNotes, /UNVERIFIED RESEARCH LEAD/);
      assert.match(employer(name).manualReviewNotes, /Open Applications, not a named Job/);
      assert.match(employer(name).manualReviewNotes, /do not create a publication-ready record or decision card/);
    }
  } finally { removeTemp(root); }
});

test("Batch 10 adds exactly eleven Egypt identities with no new collisions and preserves the two inherited collisions", () => {
  const expected = [
    ["HC Securities & Investment", "employer-209-hc-securities-investment"],
    ["Prime Holding", "employer-210-prime-holding"],
    ["NAEEM Holding", "employer-211-naeem-holding"],
    ["Qalaa Holdings", "employer-212-qalaa-holdings"],
    ["Compass Capital", "employer-213-compass-capital"],
    ["Egypt Ventures", "employer-214-egypt-ventures"],
    ["DisrupTech Ventures", "employer-215-disruptech-ventures"],
    ["Camel Ventures", "employer-216-camel-ventures"],
    ["Foundation Ventures", "employer-217-foundation-ventures"],
    ["Falak Startups", "employer-218-falak-startups"],
    ["A15", "employer-219-a15"],
  ];
  const added = employerRegistry.employers.filter((employer) => expected.some(([, id]) => id === employer.id));
  assert.deepEqual(added.map((employer) => [employer.displayName, employer.id]), expected);
  assert.deepEqual(employerRegistry.employers.slice(195, 206), added);
  const batch = batches.find((item) => item.id === "batch-10")!;
  assert.equal(batch.employerIds.length, 23);
  assert.deepEqual(batch.employerIds.slice(12), added.map((employer) => employer.id));
  assert.doesNotThrow(validateBatches);
  assert.equal(new Set(employerRegistry.employers.map((employer) => employer.id)).size, 418);
  assert.equal(new Set(employerRegistry.employers.map((employer) => employer.id.split("-")[1])).size, 418);
  const normalizeAlias = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  // Explicitly accepted baseline identities; Egypt must introduce no additional collision.
  const inherited = [
    ["globeleq", ["employer-123-globeleq", "employer-156-globeleq"]],
    ["infracredit", ["employer-124-infracredit", "employer-157-infracredit"]],
  ];
  for (const normalize of [normalizeText, normalizeAlias]) {
    const owners = new Map<string, Set<string>>();
    for (const employer of employerRegistry.employers) {
      for (const alias of [employer.displayName, ...employer.aliases]) {
        const key = normalize(alias);
        if (!owners.has(key)) owners.set(key, new Set());
        owners.get(key)!.add(employer.id);
      }
    }
    const collisions = [...owners].filter(([, ids]) => ids.size > 1).map(([key, ids]) => [key, [...ids]]);
    assert.deepEqual(collisions, inherited);
    for (const employer of added) {
      for (const alias of [employer.displayName, ...employer.aliases]) assert.deepEqual([...owners.get(normalize(alias))!], [employer.id]);
    }
  }
  const aliasOwner = (alias: string) => employerRegistry.employers.find((employer) => employer.aliases.some((name) => normalizeText(name) === normalizeText(alias)))?.id;
  assert.equal(aliasOwner("Citadel Capital"), "employer-212-qalaa-holdings");
  assert.equal(aliasOwner("Egypt Ventures"), "employer-214-egypt-ventures");
  assert.equal(aliasOwner("Falak Startups"), "employer-218-falak-startups");
  for (const held of ["B Investments Holding", "B Investments", "Acasia Ventures", "EdVentures", "Catalyst Partners Middle East", "Catalyst Capital Egypt", "Endure Capital"]) assert.equal(aliasOwner(held), undefined);
  for (const employer of added) {
    assert.equal(employer.batchId, "batch-10");
    assert.equal(employer.inclusionDecision, "Include");
    assert.equal(employer.sourceStatus, "Not researched");
    assert.equal(employer.priority, undefined);
    assert.equal(employer.workbookId, undefined);
    assert.equal(employer.workbookSource, undefined);
    assert.deepEqual(employer.otherVerifiedSources, []);
    assert.equal(employer.careersUrl, "");
  }
  const root = mkdtempSync(join(tmpdir(), "acd-batch10-egypt-preview-"));
  try {
    const preview = prepareResearchBatch(root, { batchId: "batch-10", batchRunId: "batch-10-egypt-preview", dryRun: true });
    assert.equal(preview.task.scope, "full_batch");
    assert.deepEqual(preview.task.selectedEmployerIds, batch.employerIds);
    assert.deepEqual(preview.task.employers.slice(12).map((employer) => [employer.displayName, employer.id]), expected);
    assert.equal(preview.created, false);
    assert.equal(existsSync(join(root, "data")), false);
  } finally { removeTemp(root); }
});

test("historical Batch 10 snapshots retain twelve employers after the Egypt expansion", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-batch10-history-"));
  try {
    const options = { batchId: "batch-10", batchRunId: "batch-10-historical-fixture" };
    const preview = prepareResearchBatch(root, { ...options, dryRun: true });
    const task = { ...preview.task, employers: preview.task.employers.slice(0, 12), selectedEmployerIds: preview.task.selectedEmployerIds.slice(0, 12) };
    // Model the earlier roster only in a temporary fixture; repository history is never touched.
    mkdirSync(join(preview.taskPath, "..", "results"), { recursive: true });
    writeFileSync(preview.taskPath, `${JSON.stringify(task, null, 2)}\n`, { flag: "wx" });
    const before = readFileSync(preview.taskPath, "utf8");
    assert.equal(readResearchTask(root, options.batchRunId).employers.length, 12);
    const validation = validateResearchBatch(root, options.batchRunId);
    assert.equal(validation.expected, 12);
    assert.deepEqual(validation.pendingEmployerIds, task.selectedEmployerIds);
    assert.throws(() => prepareResearchBatch(root, options), /different immutable employer selection/);
    assert.equal(readFileSync(preview.taskPath, "utf8"), before);
  } finally { removeTemp(root); }
});

test("Batch 10 registration stays unresearched and completion requires all 23 actual members", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-batch10-dashboard-"));
  try {
    mkdirSync(join(root, "tools/acd/migrations"), { recursive: true });
    for (const id of ["001_initial", "002_add_department", "003_add_freshness", "004_batches", "005_research_imports"]) writeFileSync(join(root, `tools/acd/migrations/${id}.sql`), readFileSync(join(import.meta.dirname, `../migrations/${id}.sql`)));
    const database = new AcdDatabase(root);
    try {
      const overview = database.researchBatchesOverview();
      const northAfrica = overview.batches.find((batch) => batch.id === "batch-10")!;
      assert.equal(employerRegistry.batchNames?.["batch-10"], "Batch 10 — North Africa");
      assert.equal(northAfrica.employerCount, 23);
      assert.equal(northAfrica.firmsExpected, 23);
      assert.equal(northAfrica.firmsChecked, 0);
      assert.equal(northAfrica.researchStatus, "Not researched");
      assert.equal(northAfrica.runId, null);
      assert.equal(northAfrica.lastResearchedAt, null);
      assert.equal(northAfrica.activeOpportunities, 0);
      assert.equal(northAfrica.reviewable, 0);
      assert.ok(northAfrica.employers.every((employer) => employer.status === "Not researched" && employer.lastChecked === null));
      assert.deepEqual(overview.batches.slice(0, 9).map((batch) => batch.name), Array.from({ length: 9 }, (_, i) => `Research batch ${i + 1}`));
      for (const table of ["runs", "research_imports", "vacancies", "decisions", "source_checks", "publication_manifests"]) {
        assert.equal(Number((database.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count), 0);
      }
      assert.throws(() => database.completeBatch("batch-10"), /23 employer source-coverage/);
      const ids = batches.find((batch) => batch.id === "batch-10")!.employerIds;
      const complete = database.db.prepare("UPDATE employer_research SET status='Complete' WHERE batch_id='batch-10' AND employer_id=?");
      for (const id of ids.slice(0, 12)) complete.run(id);
      assert.throws(() => database.completeBatch("batch-10"), /11 employer source-coverage/);
      for (const id of ids.slice(12, 22)) complete.run(id);
      assert.throws(() => database.completeBatch("batch-10"), /1 employer source-coverage/);
      complete.run(ids[22]);
      assert.doesNotThrow(() => database.completeBatch("batch-10"));
    } finally { database.close(); }
  } finally { removeTemp(root); }
});

function limitedResearchResult(batchRunId: string, taskId: string, employer: ResearchTaskEmployer): EmployerResearchResult {
  return {
    schemaVersion: EMPLOYER_RESEARCH_RESULT_SCHEMA_VERSION,
    taskId,
    batchRunId,
    employerId: employer.id,
    completedAt: "2026-08-29T12:00:00.000Z",
    status: "completed_with_limitations",
    coverageStatus: "limited",
    limitationSummary: "Fixture only: no employer research was performed.",
    sourceObservations: employer.sources.map((source) => ({ sourceId: source.id, outcome: "not_checked", note: "Fixture dry-run observation." })),
    opportunities: [],
  };
}

function structuredResearchResult(batchRunId: string, taskId: string, employer: ResearchTaskEmployer): EmployerResearchResultV1_1 {
  const checkedAt = "2026-08-29T12:00:00.000Z";
  return {
    schemaVersion: EMPLOYER_RESEARCH_RESULT_STRUCTURED_SCHEMA_VERSION,
    taskId,
    batchRunId,
    employerId: employer.id,
    completedAt: checkedAt,
    status: "completed_with_limitations",
    coverage: {
      overallStatus: "limited",
      overallReason: "LinkedIn coverage was inaccessible and is not evidence of zero vacancies.",
      paginationCompleted: true,
      dimensions: [
        { dimension: "critical_official_sources", status: "complete", reason: "Required official sources were checked.", sourceIds: employer.sources.filter((source) => source.required).map((source) => source.id) },
        { dimension: "ats_application_platform", status: "not_applicable", reason: "No separate ATS was available in this fixture.", sourceIds: [] },
        { dimension: "google_public_web", status: "complete", reason: "Configured Google discovery checks were completed.", sourceIds: employer.sources.filter((source) => source.type === "google_query").map((source) => source.id) },
        { dimension: "linkedin_discovery", status: "inaccessible", reason: "The public LinkedIn check was inaccessible; no zero-vacancy conclusion was made.", sourceIds: ["linkedin-discovery"] },
        { dimension: "other_configured_sources", status: "complete", reason: "Other configured sources were checked.", sourceIds: employer.sources.filter((source) => !source.required && source.type !== "google_query").map((source) => source.id) },
      ],
    },
    sourceObservations: [
      ...employer.sources.map((source) => ({ sourceId: source.id, scope: "task" as const, sourceType: source.type, outcome: "checked_no_openings" as const, checkedAt, evidenceUrl: source.url ?? "https://example.test/search", note: "Fixture source check." })),
      { sourceId: "linkedin-discovery", scope: "additional", sourceType: "linkedin_jobs", sourceUrl: "https://www.linkedin.com/jobs/", outcome: "inaccessible", note: "Fixture limitation; it does not mean zero jobs." },
    ],
    activeCandidates: [{ title: "Open application", opportunityType: "Open Application", location: "Lome, Togo", requisitionId: null, officialPostingDate: null, officialDeadline: null, applicationUrl: "https://example.test/apply", applicationRouteStatus: "available", evidenceUrl: "https://example.test/apply", evidenceQuality: "official", evidenceSummary: "Official fixture channel.", editorialClassification: "borderline_review", classificationReason: "No role details were supplied.", freshnessStatus: "check_freshness", freshnessReason: "No date was available.", missingFields: ["official_deadline", "role_description"], duplicateEvidence: [] }],
    expiredFindings: [{ title: "Expired programme", employer: employer.displayName, sourceUrl: "https://example.test/expired", applicationUrl: null, officialPostingDate: null, officialDeadline: "2026-07-10", closureEvidence: "The deadline passed before the fixture check.", checkedAt, exclusionReason: "Expired and excluded from active candidates." }],
    discoveredSources: [{ sourceType: "official_ats", url: "https://example.test/ats", provider: null, officialEvidenceUrl: "https://example.test/careers", recommendedRegistryAction: "review_registry_source", confidence: "medium", discoveredAt: checkedAt }],
  };
}

test("research handoff snapshots are immutable, results resume independently, and validation never imports vacancies", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-research-"));
  try {
    const preview = prepareResearchBatch(root, { batchId: "batch-08", batchRunId: "fixture-preview", dryRun: true, now: new Date("2026-08-29T12:00:00Z") });
    assert.equal(preview.task.employers.length, 23);
    assert.equal(existsSync(preview.taskPath), false);
    const prepared = prepareResearchBatch(root, { batchId: "batch-08", batchRunId: "fixture-batch-run", now: new Date("2026-08-29T12:00:00Z") });
    assert.equal(prepared.created, true);
    assert.equal(prepareResearchBatch(root, { batchId: "batch-08", batchRunId: "fixture-batch-run" }).created, false);
    const first = limitedResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[0]);
    saveEmployerResearchResult(root, first);
    let validation = validateResearchBatch(root, prepared.task.batchRunId);
    assert.equal(validation.completed, 1);
    assert.deepEqual(validation.pendingEmployerIds, prepared.task.employers.slice(1).map((employer) => employer.id));
    assert.throws(() => saveEmployerResearchResult(root, { ...first, limitationSummary: "Changed result." }), /immutable/);
    for (const employer of prepared.task.employers.slice(1)) saveEmployerResearchResult(root, limitedResearchResult(prepared.task.batchRunId, prepared.task.taskId, employer));
    validation = validateResearchBatch(root, prepared.task.batchRunId);
    assert.equal(validation.valid, true);
    assert.equal(validation.completed, 23);
    assert.equal(validation.summary.schemaVersions["1.0.0"], 23);
    assert.equal(validation.summary.structurallyReadyForFutureImport, false);
  } finally { removeTemp(root); }
});

test("research results cannot claim complete coverage with unchecked required sources", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-research-coverage-"));
  try {
    const prepared = prepareResearchBatch(root, { batchId: "batch-01", batchRunId: "fixture-coverage" });
    const employer = prepared.task.employers.find((item) => item.sources.some((source) => source.required));
    assert.ok(employer);
    const result = limitedResearchResult(prepared.task.batchRunId, prepared.task.taskId, employer);
    assert.throws(() => saveEmployerResearchResult(root, { ...result, status: "completed", coverageStatus: "complete", limitationSummary: undefined }), /Complete coverage/);
  } finally { removeTemp(root); }
});

test("research result v1.1 keeps structured editorial, freshness, source, and closure evidence import-ready", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-research-v11-"));
  try {
    const prepared = prepareHistoricalBatch8Fixture(root, { batchId: "batch-08", batchRunId: "fixture-v11" });
    const first = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[0]);
    assert.equal(first.schemaVersion, "1.1.0");
    assert.equal(first.activeCandidates[0].location, "Lome, Togo");
    assert.deepEqual(first.activeCandidates[0].missingFields, ["official_deadline", "role_description"]);
    assert.equal(first.expiredFindings.length, 1);
    assert.equal(first.discoveredSources.length, 1);
    assert.equal(first.sourceObservations.at(-1)?.scope, "additional");
    assert.doesNotThrow(() => validateEmployerResearchResult(prepared.task, first));
    assert.throws(() => validateEmployerResearchResult(prepared.task, { ...first, status: "completed", coverage: { ...first.coverage, overallStatus: "complete" } }), /Complete structured coverage/);
    saveEmployerResearchResult(root, first);
    saveEmployerResearchResult(root, structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[1]));
    const validation = validateResearchBatch(root, prepared.task.batchRunId);
    assert.equal(validation.valid, true);
    assert.equal(validation.summary.structurallyReadyForFutureImport, true);
    assert.deepEqual(validation.summary.activeCandidatesByClassification, { borderline_review: 2 });
    assert.deepEqual(validation.summary.activeCandidatesByFreshness, { check_freshness: 2 });
    assert.equal(validation.summary.expiredFindings, 2);
    assert.equal(validation.summary.discoveredSources, 2);
    assert.equal(validation.summary.coverageLimitations.length, 2);
    assert.equal(validation.summary.missingFields.official_deadline, 2);
  } finally { removeTemp(root); }
});

test("exports completed same-day research as an immutable private handoff", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-hosted-research-"));
  try {
    const prepared = prepareHistoricalBatch8Fixture(root, { batchId: "batch-08", batchRunId: "hosted-export" });
    const output = join(root, "research.json");
    const now = new Date("2026-08-29T23:59:00Z");
    assert.throws(() => exportHostedResearchBatch(root, prepared.task.batchRunId, output, now), /Missing research result/);
    const models = prepared.task.employers.map(employer => ({
      ...structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, employer),
      completedAt: "2026-08-29T23:10:00Z",
    }));
    for (const result of models) saveEmployerResearchResult(root, result);
    const report = exportHostedResearchBatch(root, prepared.task.batchRunId, output, now);
    assert.deepEqual(JSON.parse(readFileSync(output, "utf8")), { task: prepared.task, results: models });
    assert.equal(report.observationDay, "2026-08-30");
    assert.match(report.taskSha256, /^[0-9a-f]{64}$/);
    assert.match(report.researchSha256, /^[0-9a-f]{64}$/);
    assert.throws(() => exportHostedResearchBatch(root, prepared.task.batchRunId, output, now), { code: "EEXIST" });
    assert.throws(() => exportHostedResearchBatch(root, prepared.task.batchRunId, join(root, "tomorrow.json"),
      new Date("2026-08-30T23:00:00Z")), /outside the current Zurich day/);
  } finally { removeTemp(root); }
});

test("research import preview rejects legacy results and never creates a SQLite database", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-preview-legacy-"));
  try {
    const prepared = prepareHistoricalBatch8Fixture(root, { batchId: "batch-08", batchRunId: "preview-legacy" });
    for (const employer of prepared.task.employers) saveEmployerResearchResult(root, limitedResearchResult(prepared.task.batchRunId, prepared.task.taskId, employer));
    assert.throws(() => previewResearchImport(root, prepared.task.batchRunId), /v1.1 or newer/);
    assert.equal(existsSync(join(root, "data/acd-runtime/acd.sqlite")), false);
  } finally { removeTemp(root); }
});

test("research import preview is deterministic, read-only, and distinguishes duplicate and readiness outcomes", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-preview-"));
  const createRun = (id: string, mutate?: (result: EmployerResearchResultV1_1) => void) => {
    const prepared = prepareHistoricalBatch8Fixture(root, { batchId: "batch-08", batchRunId: id });
    const first = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[0]);
    mutate?.(first);
    const second = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[1]);
    second.activeCandidates = []; second.expiredFindings = []; second.discoveredSources = [];
    saveEmployerResearchResult(root, first); saveEmployerResearchResult(root, second);
    return prepared;
  };
  try {
    mkdirSync(join(root, "tools/acd"), { recursive: true });
    const registryPath = join(root, "tools/acd/employer-registry.json");
    writeFileSync(registryPath, "registry sentinel\n");
    const generic = createRun("preview-generic");
    const publishedGeneric = [{ employerId: generic.task.employers[0].id, title: "Open application", applyUrl: "https://example.test/apply", evidence: "Official fixture channel." }];
    const first = previewResearchImport(root, generic.task.batchRunId, { publishedComparables: publishedGeneric, localComparables: [], writeReport: true });
    const second = previewResearchImport(root, generic.task.batchRunId, { publishedComparables: publishedGeneric, localComparables: [], writeReport: true });
    assert.deepEqual(first.preview, second.preview);
    assert.equal(first.preview.candidates[0].outcome, "ready_for_review_import");
    assert.equal(first.preview.candidates[0].freshnessWarning, "No date was available.");
    assert.equal(first.preview.candidates[0].eligibleForPublication, false);
    assert.equal(first.preview.expiredFindings.length, 1);
    assert.equal(first.preview.discoveredSourceProposals.length, 1);
    assert.ok(first.path && existsSync(first.path));
    assert.equal(existsSync(join(root, "data/acd-runtime/acd.sqlite")), false);
    assert.equal(readFileSync(registryPath, "utf8"), "registry sentinel\n");

    const exact = createRun("preview-exact", (result) => { result.activeCandidates[0] = { ...result.activeCandidates[0], title: "Investment Manager", opportunityType: "Job", requisitionId: "REQ-1", applicationUrl: "https://example.test/jobs/req-1" }; });
    assert.equal(previewResearchImport(root, exact.task.batchRunId, { publishedComparables: [{ employerId: exact.task.employers[0].id, title: "Other", requisitionId: "REQ-1", applyUrl: "https://example.test/jobs/req-1" }], localComparables: [] }).preview.candidates[0].outcome, "confirmed_published_duplicate");

    const possible = createRun("preview-possible", (result) => { result.activeCandidates[0] = { ...result.activeCandidates[0], title: "Investment Manager", opportunityType: "Job", location: "Nairobi", requisitionId: null, applicationUrl: "https://example.test/jobs/new", evidenceSummary: "Direct investment portfolio management" }; });
    assert.equal(previewResearchImport(root, possible.task.batchRunId, { publishedComparables: [{ employerId: possible.task.employers[0].id, title: "Investment Manager", location: "Nairobi", evidence: "Direct investment portfolio management" }], localComparables: [] }).preview.candidates[0].outcome, "possible_published_duplicate");
    assert.equal(previewResearchImport(root, possible.task.batchRunId, { publishedComparables: [], localComparables: [{ id: 7, employerId: possible.task.employers[0].id, title: "Other", applyUrl: "https://example.test/jobs/new" }] }).preview.candidates[0].outcome, "possible_local_duplicate");

    const sharedIndex = createRun("preview-shared-index", (result) => { result.activeCandidates[0] = { ...result.activeCandidates[0], title: "Investment Manager", opportunityType: "Job", location: "Nairobi", requisitionId: null, applicationUrl: "https://example.test/recruitment", evidenceSummary: "Official recruitment index." }; });
    const sibling = structuredResearchResult(sharedIndex.task.batchRunId, sharedIndex.task.taskId, sharedIndex.task.employers[1]);
    sibling.activeCandidates[0] = { ...sibling.activeCandidates[0], title: "Portfolio Manager", opportunityType: "Job", location: "Nairobi", requisitionId: null, applicationUrl: "https://example.test/recruitment", evidenceSummary: "Official recruitment index." };
    // The immutable fixture already exists, so validate shared-URL behaviour through a comparable instead.
    assert.equal(previewResearchImport(root, sharedIndex.task.batchRunId, { publishedComparables: [], localComparables: [{ id: 8, employerId: sharedIndex.task.employers[0].id, title: "Other role", applyUrl: "https://example.test/recruitment" }] }).preview.candidates[0].outcome, "ready_for_review_import");

    const missing = createRun("preview-missing", (result) => { result.activeCandidates[0] = { ...result.activeCandidates[0], opportunityType: "Job", applicationUrl: null, applicationRouteStatus: "unknown" }; });
    assert.equal(previewResearchImport(root, missing.task.batchRunId, { publishedComparables: [], localComparables: [] }).preview.candidates[0].outcome, "blocked_missing_fields");
  } finally { removeTemp(root); }
});

test("research import is explicit, transactional, idempotent, and preserves existing review decisions", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-import-"));
  try {
    mkdirSync(join(root, "tools/acd/migrations"), { recursive: true });
    for (const id of ["001_initial", "002_add_department", "003_add_freshness", "004_batches", "005_research_imports"]) writeFileSync(join(root, `tools/acd/migrations/${id}.sql`), readFileSync(join(import.meta.dirname, `../migrations/${id}.sql`)));
    const db = new AcdDatabase(root); const existingRun = db.createRun();
    const existingVacancy = db.addVacancy(existingRun, { sourceKey: "preserved", employerId: "pula", sourceId: "pula-bamboohr", title: "Preserved review", applicationRouteStatus: "available", sourceUrl: "https://example.test", sourceType: "fixture", evidence: "fixture", discoveredAt: "2026-08-29T12:00:00.000Z" }, { outcome: "borderline", section: "Job", confidence: 0.5, reasons: ["fixture"], missingFields: [], blocking: false });
    db.completeRun(existingRun); db.decide(existingVacancy, "deferred", {}); db.close();
    const prepared = prepareHistoricalBatch8Fixture(root, { batchId: "batch-08", batchRunId: "import-fixture" });
    const first = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[0]);
    const second = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[1]); second.activeCandidates = []; second.expiredFindings = []; second.discoveredSources = [];
    saveEmployerResearchResult(root, first); saveEmployerResearchResult(root, second); previewResearchImport(root, prepared.task.batchRunId, { writeReport: true });
    assert.equal(importResearchRun(root, prepared.task.batchRunId).applied, false);
    assert.throws(() => importResearchRun(root, prepared.task.batchRunId, { apply: true, failAfterVacancy: true }), /Forced import failure/);
    const afterRollback = new AcdDatabase(root); assert.equal(Number((afterRollback.db.prepare("SELECT COUNT(*) AS count FROM research_imports").get() as { count: number }).count), 0); assert.equal((afterRollback.dashboard(undefined, existingRun).vacancies[0] as unknown as { action: string }).action, "deferred"); afterRollback.close();
    const applied = importResearchRun(root, prepared.task.batchRunId, { apply: true });
    const repeated = importResearchRun(root, prepared.task.batchRunId, { apply: true });
    assert.equal(applied.applied, true); assert.equal(applied.idempotent, false); assert.equal(repeated.idempotent, true); assert.equal(repeated.runId, applied.runId);
    const imported = new AcdDatabase(root); const dashboard = imported.dashboard(undefined, applied.runId);
    assert.equal(dashboard.vacancies.length, 1); assert.equal((dashboard.vacancies[0] as unknown as { title: string }).title, "Open application");
    assert.equal(dashboard.checks.length, 2); assert.equal(Number((imported.db.prepare("SELECT COUNT(*) AS count FROM research_import_expired_findings").get() as { count: number }).count), 1);
    assert.equal(Number((imported.db.prepare("SELECT COUNT(*) AS count FROM research_import_lineage").get() as { count: number }).count), 1);
    const importedVacancyId = (dashboard.vacancies[0] as unknown as { id: number }).id;
    assert.throws(() => imported.decide(importedVacancyId, "approved", {}), /Freshness must be confirmed/);
    imported.confirmFreshness(importedVacancyId);
    assert.equal((imported.dashboard(undefined, applied.runId).vacancies[0] as unknown as { freshness_status: string }).freshness_status, "verified_active");
    imported.decide(importedVacancyId, "approved", {});
    assert.equal((imported.dashboard(undefined, applied.runId).vacancies[0] as unknown as { action: string }).action, "approved");
    assert.throws(() => imported.createManifest(), /required publication fields/);
    imported.close();
    const reloaded = new AcdDatabase(root);
    assert.equal((reloaded.dashboard(undefined, applied.runId).vacancies[0] as unknown as { action: string }).action, "approved");
    assert.equal((reloaded.dashboard(undefined, existingRun).vacancies[0] as unknown as { action: string }).action, "deferred"); reloaded.close();
  } finally { removeTemp(root); }
});

test("research import retains exact cross-run duplicate evidence without claiming it is published", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-import-duplicate-"));
  try {
    mkdirSync(join(root, "tools/acd/migrations"), { recursive: true });
    for (const id of ["001_initial", "002_add_department", "003_add_freshness", "004_batches", "005_research_imports"]) writeFileSync(join(root, `tools/acd/migrations/${id}.sql`), readFileSync(join(import.meta.dirname, `../migrations/${id}.sql`)));
    const prepared = prepareHistoricalBatch8Fixture(root, { batchId: "batch-08", batchRunId: "import-duplicate" });
    const db = new AcdDatabase(root); const existingRun = db.createRun();
    db.addVacancy(existingRun, { sourceKey: "existing-requisition", employerId: prepared.task.employers[0].id, sourceId: "pula-bamboohr", title: "Existing role", requisitionId: "REQ-DUP", applicationRouteStatus: "available", applyUrl: "https://example.test/jobs/req-dup", sourceUrl: "https://example.test/jobs/req-dup", sourceType: "fixture", evidence: "fixture", discoveredAt: "2026-08-29T12:00:00.000Z" }, { outcome: "borderline", section: "Job", confidence: 0.5, reasons: ["fixture"], missingFields: [], blocking: false });
    db.completeRun(existingRun); db.close();
    const first = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[0]);
    first.activeCandidates[0] = { ...first.activeCandidates[0], title: "Existing role", opportunityType: "Job", requisitionId: "REQ-DUP", applicationUrl: "https://example.test/jobs/req-dup" };
    const second = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[1]); second.activeCandidates = []; second.expiredFindings = []; second.discoveredSources = [];
    saveEmployerResearchResult(root, first); saveEmployerResearchResult(root, second);
    const preview = previewResearchImport(root, prepared.task.batchRunId, { writeReport: true }).preview;
    assert.equal(preview.candidates[0].outcome, "possible_local_duplicate"); assert.equal(preview.summary.importReady, true);
    const imported = importResearchRun(root, prepared.task.batchRunId, { apply: true });
    const importedDb = new AcdDatabase(root); const row = importedDb.dashboard(undefined, imported.runId).vacancies[0] as unknown as { classification_json: string; duplicateMatches: unknown[] };
    assert.equal(JSON.parse(row.classification_json).outcome, "possible_duplicate"); assert.equal(row.duplicateMatches.length, 1); importedDb.close();
  } finally { removeTemp(root); }
});

test("expired import corrections preserve decision and lineage while removing the vacancy from review and publication", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-expiry-correction-"));
  try {
    mkdirSync(join(root, "tools/acd/migrations"), { recursive: true });
    for (const id of ["001_initial", "002_add_department", "003_add_freshness", "004_batches", "005_research_imports"]) writeFileSync(join(root, `tools/acd/migrations/${id}.sql`), readFileSync(join(import.meta.dirname, `../migrations/${id}.sql`)));
    const prepared = prepareHistoricalBatch8Fixture(root, { batchId: "batch-08", batchRunId: "expiry-correction" });
    const first = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[0]);
    first.activeCandidates[0] = { ...first.activeCandidates[0], title: "Responsable Amor\u00e7age - Madagascar", opportunityType: "Job", applicationUrl: "https://example.test/jobs/amorcage", evidenceUrl: "https://example.test/jobs/amorcage", officialDeadline: "2099-01-01", freshnessStatus: "verified_active", freshnessReason: "Fixture current." };
    const second = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[1]); second.activeCandidates = []; second.expiredFindings = []; second.discoveredSources = [];
    saveEmployerResearchResult(root, first); saveEmployerResearchResult(root, second); previewResearchImport(root, prepared.task.batchRunId, { writeReport: true });
    const imported = importResearchRun(root, prepared.task.batchRunId, { apply: true });
    const db = new AcdDatabase(root); const vacancy = db.dashboard(undefined, imported.runId).vacancies[0] as unknown as { id: number };
    db.correctImportedVacancy(vacancy.id, { title: "Responsable Amor\u00e7age - Madagascar", sourceUrl: "https://example.test/jobs/amorcage", applicationUrl: "https://example.test/jobs/amorcage", postedAt: "2026-02-20", deadline: "2026-03-20", freshnessStatus: "verified_active", freshnessReason: "Fixture audit correction.", applicationRouteStatus: "available" });
    const corrected = db.db.prepare("SELECT title,apply_url,published_at,deadline FROM vacancies WHERE id=?").get(vacancy.id) as { title: string; apply_url: string; published_at: string; deadline: string };
    assert.equal(corrected.title, "Responsable Amor\u00e7age - Madagascar"); assert.equal(corrected.apply_url, "https://example.test/jobs/amorcage"); assert.equal(corrected.published_at, "2026-02-20"); assert.equal(corrected.deadline, "2026-03-20");
    db.decide(vacancy.id, "approved", {});
    db.archiveImportedVacancyAsExpired(vacancy.id, "The official deadline was 20 March 2026.", "Official deadline passed before the audit date.");
    assert.equal(db.dashboard(undefined, imported.runId).vacancies.length, 0);
    assert.equal(db.reviewCompletion(imported.runId!).reviewable, 0);
    assert.equal(Number((db.db.prepare("SELECT COUNT(*) AS count FROM decisions WHERE vacancy_id=?").get(vacancy.id) as { count: number }).count), 1);
    assert.equal(Number((db.db.prepare("SELECT COUNT(*) AS count FROM research_import_lineage WHERE vacancy_id=?").get(vacancy.id) as { count: number }).count), 1);
    assert.equal(Number((db.db.prepare("SELECT COUNT(*) AS count FROM research_import_expired_findings WHERE batch_run_id=?").get(prepared.task.batchRunId) as { count: number }).count), 2);
    db.close();
  } finally { removeTemp(root); }
});

test("research batches overview is read-only and shows pilot metrics with honest fallbacks", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-batches-overview-"));
  const dfc = "employer-128-u-s-international-development-finance-corporation-dfc";
  const boad = "employer-132-west-african-development-bank-boad";
  try {
    mkdirSync(join(root, "tools/acd/migrations"), { recursive: true });
    for (const id of ["001_initial", "002_add_department", "003_add_freshness", "004_batches", "005_research_imports"]) writeFileSync(join(root, `tools/acd/migrations/${id}.sql`), readFileSync(join(import.meta.dirname, `../migrations/${id}.sql`)));
    const baseline = new AcdDatabase(root); const baselineRun = baseline.createRun();
    const preserved = baseline.addVacancy(baselineRun, { sourceKey: "preserved", employerId: "pula", sourceId: "pula-bamboohr", title: "Preserved review", applicationRouteStatus: "available", sourceUrl: "https://example.test", sourceType: "fixture", evidence: "fixture", discoveredAt: "2026-08-29T12:00:00.000Z" }, { outcome: "borderline", section: "Job", confidence: 0.5, reasons: ["fixture"], missingFields: [], blocking: false });
    baseline.completeRun(baselineRun); baseline.decide(preserved, "deferred", {});
    const empty = baseline.researchBatchesOverview();
    assert.equal(empty.totalEmployers, 418); assert.equal(empty.totalBatches, 23); assert.equal(empty.batches.length, batches.length);
    const newBatch = empty.batches.find((batch) => batch.id === "batch-09");
    assert.ok(newBatch);
    assert.equal(newBatch.employerCount, 20); assert.equal(newBatch.firmsExpected, 20); assert.equal(newBatch.firmsChecked, 0);
    assert.equal(newBatch.researchStatus, "Not researched"); assert.equal(newBatch.runId, null); assert.equal(newBatch.lastResearchedAt, null);
    assert.equal(empty.batches.find((batch) => batch.id === "batch-07")?.researchStatus, "Not researched");
    assert.equal(empty.batches.find((batch) => batch.id === "batch-07")?.lastResearchedAt, null);
    assert.equal(empty.lastPublicationAt, null); baseline.close();
    const prepared = prepareResearchBatch(root, { batchId: "batch-07", pilot: true, employerIds: [dfc, boad], batchRunId: "pilot-batch-07-dfc-boad-overview" });
    const first = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[0]);
    const second = structuredResearchResult(prepared.task.batchRunId, prepared.task.taskId, prepared.task.employers[1]); second.activeCandidates = []; second.expiredFindings = []; second.discoveredSources = [];
    saveEmployerResearchResult(root, first); saveEmployerResearchResult(root, second); previewResearchImport(root, prepared.task.batchRunId, { writeReport: true });
    const imported = importResearchRun(root, prepared.task.batchRunId, { apply: true });
    const afterImport = new AcdDatabase(root); const importedVacancy = afterImport.dashboard(undefined, imported.runId).vacancies[0] as unknown as { id: number };
    afterImport.confirmFreshness(importedVacancy.id); afterImport.decide(importedVacancy.id, "approved", {});
    const overview = afterImport.researchBatchesOverview(); const pilot = overview.batches.find((batch) => batch.id === "batch-07");
    assert.ok(pilot); assert.equal(pilot.name, "Batch 7 Pilot - DFC and BOAD"); assert.equal(pilot.firmsChecked, 2); assert.equal(pilot.firmsExpected, 2); assert.equal(pilot.activeOpportunities, 1); assert.equal(pilot.reviewed, 1); assert.equal(pilot.reviewable, 1); assert.equal(pilot.expiredExcluded, 1); assert.equal(pilot.limitations, true); assert.equal(pilot.reviewStatus, "Review complete - Ready for Codex"); assert.equal(pilot.lastPublishedAt, null);
    const completion = afterImport.reviewCompletion(imported.runId!); const preview = afterImport.codexManifestPreview(imported.runId!);
    assert.equal(completion.decisionsCompleted, 1); assert.equal(completion.approved, 1); assert.equal(completion.readyForCodex, 1); assert.equal(completion.blockedApproved.length, 0);
    assert.equal(preview.readyOpportunities.length, 1); assert.equal(preview.blockedApprovedOpportunities.length, 0); assert.deepEqual(afterImport.codexManifestPreview(imported.runId!), preview); const manifest = afterImport.createCodexManifest(imported.runId!); assert.deepEqual(afterImport.createCodexManifest(imported.runId!), manifest);
    assert.equal((afterImport.dashboard(undefined, baselineRun).vacancies[0] as unknown as { action: string }).action, "deferred");
    assert.equal(Number((afterImport.db.prepare("SELECT COUNT(*) AS count FROM publication_manifests").get() as { count: number }).count), 0); afterImport.close();
  } finally { removeTemp(root); }
});

test("readiness policy is opportunity-type aware and factual edits persist without changing decisions", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-readiness-"));
  try {
    mkdirSync(join(root, "tools/acd/migrations"), { recursive: true });
    for (const id of ["001_initial", "002_add_department", "003_add_freshness", "004_batches", "005_research_imports"]) writeFileSync(join(root, `tools/acd/migrations/${id}.sql`), readFileSync(join(import.meta.dirname, `../migrations/${id}.sql`)));
    const db = new AcdDatabase(root); const run = db.createRun();
    const add = (key: string, section: "Job" | "Programme" | "Open Application", item: Record<string, unknown> = {}, missingFields: string[] = []) => db.addVacancy(run, { sourceKey: key, employerId: "pula", sourceId: "pula-bamboohr", title: `${section} fixture`, location: "Nairobi, Kenya", applicationRouteStatus: "available", applyUrl: "https://example.test/apply", sourceUrl: "https://example.test/source", sourceType: "fixture", evidence: "Official evidence", discoveredAt: "2026-08-29T12:00:00.000Z", ...item }, { outcome: "borderline", section, confidence: 0.5, reasons: ["fixture"], missingFields, blocking: false });
    const open = add("open", "Open Application", { description: "Official channel description" }, ["requisition_id", "official_posting_date", "official_deadline", "direct_application_form_url", "role_description"]);
    const job = add("job", "Job", {}, ["role_description"]);
    const programme = add("programme", "Programme", { description: "The official programme combines structured learning, supervised project work and practical exposure to finance operations. Participants receive role-specific support while contributing to the employer's investment and development mandate.", applyUrl: undefined, applicationRouteStatus: "unknown" });
    db.completeRun(run); for (const id of [open, job, programme]) { db.confirmFreshness(id); db.decide(id, "approved", {}); }
    let completion = db.reviewCompletion(run); const blocked = completion.blockedApproved as unknown as Array<{ id: number; missingFields: string[] }>; assert.equal(completion.readyForCodex, 1); assert.equal(blocked.length, 2); assert.ok(blocked.some((row) => row.id === job && row.missingFields.includes("description"))); assert.ok(blocked.some((row) => row.id === programme && row.missingFields.includes("application_url")));
    assert.throws(() => db.saveReadiness(job, { description: "Verified role description" }, "not-a-url"), /official evidence URL/);
    assert.throws(() => db.saveReadiness(programme, { applicationUrl: "not-a-url" }, "https://example.test/source"), /Application URL/);
    db.saveReadiness(job, { description: "The official role description confirms responsibility for portfolio reporting, operational analysis and preparation of financial information. It also requires collaboration with the investment team and clear written communication with stakeholders." }, "https://example.test/job-evidence"); db.saveReadiness(programme, { applicationUrl: "https://example.test/programme-apply" }, "https://example.test/programme-evidence");
    completion = db.reviewCompletion(run); assert.equal(completion.readyForCodex, 3); assert.equal(completion.blockedApproved.length, 0); assert.equal((db.dashboard(undefined, run).vacancies.find((row) => (row as unknown as { id: number }).id === job) as unknown as { action: string }).action, "approved"); const manifest = db.createCodexManifest(run); assert.deepEqual(db.createCodexManifest(run), manifest); db.close();
    const reloaded = new AcdDatabase(root); assert.equal(reloaded.reviewCompletion(run).readyForCodex, 3); assert.equal((reloaded.dashboard(undefined, run).vacancies.find((row) => (row as unknown as { id: number }).id === job) as unknown as { action: string }).action, "approved"); reloaded.close();
  } finally { removeTemp(root); }
});

test("publication readiness requires detailed copy for jobs and programmes but permits concise open-application copy", () => {
  const classification = { outcome: "borderline" as const, section: "Job" as const, confidence: 0.5, reasons: ["fixture"], missingFields: [], blocking: false };
  const common = { employerName: "Fixture employer", title: "Fixture title", location: "Nairobi, Kenya", applicationUrl: "https://example.test/apply", freshnessStatus: "verified_active", applicationRouteStatus: "available", classification };
  assert.ok(assessReadiness({ ...common, opportunityType: "Job", description: "Official listing." }).missingFields.includes("description"));
  assert.equal(assessReadiness({ ...common, opportunityType: "Job", description: "The official listing describes a finance role supporting portfolio reporting, investment operations and stakeholder updates. It requires demonstrated analytical judgement and experience working with financial information." }).ready, true);
  assert.ok(assessReadiness({ ...common, opportunityType: "Job", description: "The official listing describes a finance role supporting portfolio reporting, investment operations and stakeholder updates. It requires demonstrated analytical judgement and experience working with financial information.", applicationUrl: "https://example.test/careers/" }).missingFields.includes("application_url"));
  assert.equal(assessReadiness({ ...common, opportunityType: "Open Application", description: "Official channel for future applications." }).ready, true);
  assert.equal(assessReadiness({ ...common, opportunityType: "Open Application", description: "Official channel for future applications.", applicationUrl: "https://example.test/careers/" }).ready, true);
  assert.ok(assessReadiness({ ...common, opportunityType: "Open Application", description: "Official channel for future applications.", applicationUrl: "mailto:careers@example.test" }).missingFields.includes("application_url"));
});

test("public opportunities keep immutable first-publication dates, sort newest first, and expire New after seven calendar days", () => {
  const historical = { id: "historic" };
  const sameDateFirst = { id: "same-first", publishedAt: "2026-08-30" };
  const newer = { id: "newer", publishedAt: "2026-08-31" };
  const sameDateSecond = { id: "same-second", publishedAt: "2026-08-30" };
  const historicalSecond = { id: "historic-second" };
  assert.deepEqual(sortByFirstPublication([historical, sameDateFirst, newer, sameDateSecond, historicalSecond]).map((item) => item.id), ["newer", "same-first", "same-second", "historic", "historic-second"]);
  assert.deepEqual(sortByFirstPublication([{ id: "relationship" }, { id: "green", publishedAt: "2026-08-30" }, { id: "ip", publishedAt: "2026-08-30" }].reverse()).map((item) => item.id), ["ip", "green", "relationship"]);
  assert.equal(withFirstPublicationDate({ id: "entry", publishedAt: "2026-08-30" }, { publishedAt: "2026-08-12" }, new Date(2026, 7, 30)).publishedAt, "2026-08-12");
  assert.equal(withFirstPublicationDate({ id: "entry" }, undefined, new Date(2026, 7, 30)).publishedAt, "2026-08-30");
  assert.equal(isNewlyPublished({ publishedAt: "2026-08-30" }, new Date(2026, 7, 30)), true);
  assert.equal(isNewlyPublished({ publishedAt: "2026-08-30" }, new Date(2026, 8, 5)), true);
  assert.equal(isNewlyPublished({ publishedAt: "2026-08-30" }, new Date(2026, 8, 6)), false);
  assert.equal(isNewlyPublished({ publishedAt: undefined }, new Date(2026, 7, 30)), false);
  const rechecked = { publishedAt: "2026-08-30", lastChecked: "2026-09-06" };
  assert.equal(isNewlyPublished(rechecked, new Date(2026, 8, 6)), false);
  assert.equal(isNewlyPublished({ publishedAt: "2026-03-25" }, new Date(2026, 2, 31)), true);
  assert.equal(isNewlyPublished({ publishedAt: "2026-03-25" }, new Date(2026, 3, 1)), false);
});

test("pilot research selection is explicit, batch-constrained, immutable, and leaves batch storage untouched", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-research-pilot-"));
  const dfc = "employer-128-u-s-international-development-finance-corporation-dfc";
  const boad = "employer-132-west-african-development-bank-boad";
  try {
    assert.throws(() => prepareResearchBatch(root, { batchId: "batch-07", employerIds: [dfc] }), /explicit pilot mode/);
    assert.throws(() => prepareResearchBatch(root, { batchId: "batch-07", pilot: true }), /at least one/);
    assert.throws(() => prepareResearchBatch(root, { batchId: "batch-07", pilot: true, employerIds: ["unknown-employer"] }), /Unknown employer/);
    assert.throws(() => prepareResearchBatch(root, { batchId: "batch-07", pilot: true, employerIds: ["employer-030-africa50"] }), /does not belong/);
    assert.throws(() => prepareResearchBatch(root, { batchId: "batch-07", pilot: true, employerIds: [dfc, dfc] }), /duplicate/);
    const preview = prepareResearchBatch(root, { batchId: "batch-07", pilot: true, employerIds: [dfc, boad], batchRunId: "pilot-batch-07-dfc-boad-preview", dryRun: true });
    assert.equal(preview.task.scope, "pilot");
    assert.deepEqual(preview.task.selectedEmployerIds, [dfc, boad]);
    assert.equal(existsSync(preview.taskPath), false);
    const fullBatch = prepareResearchBatch(root, { batchId: "batch-08", batchRunId: "batch-08-full-preview", dryRun: true });
    assert.equal(fullBatch.task.scope, "full_batch");
    assert.deepEqual(fullBatch.task.selectedEmployerIds, batches.find((batch) => batch.id === "batch-08")?.employerIds);
    const prepared = prepareResearchBatch(root, { batchId: "batch-07", pilot: true, employerIds: [dfc, boad], batchRunId: "pilot-batch-07-dfc-boad-fixture" });
    assert.equal(existsSync(join(root, "data/acd-runtime/acd.sqlite")), false);
    assert.equal(prepared.task.employers.length, 2);
    assert.deepEqual(readResearchTask(root, prepared.task.batchRunId).selectedEmployerIds, [dfc, boad]);
    assert.equal(prepareResearchBatch(root, { batchId: "batch-07", pilot: true, employerIds: [dfc, boad], batchRunId: prepared.task.batchRunId }).created, false);
    assert.throws(() => prepareResearchBatch(root, { batchId: "batch-07", pilot: true, employerIds: [boad, dfc], batchRunId: prepared.task.batchRunId }), /different immutable employer selection/);
  } finally { removeTemp(root); }
});
test("same employer and same requisition is an existing entry", () => {
  const vacancy = { sourceKey: "1", employerId: "pula", sourceId: "p", title: "Investment Manager", requisitionId: "42", sourceUrl: "https://example.test", sourceType: "Official ATS", evidence: "fixture", discoveredAt: "2026-01-01" };
  const matches = findDuplicates(vacancy, [{ id: 1, employerId: "pula", title: "Different role", requisitionId: "42" }]);
  assert.deepEqual(matches.map((match) => match.kind), ["exact"]);
  assert.equal(matches[0].basis, "requisition_id");
});

test("distinct requisitions with the same employer, title and role evidence stay cautious", () => {
  const vacancy = { sourceKey: "1", employerId: "afreximbank", sourceId: "p", title: "Investment Manager", location: "Kigali, Rwanda", requisitionId: "878EE60088", description: "Lead direct investment portfolio management", sourceUrl: "https://example.test", sourceType: "Official ATS", evidence: "fixture", discoveredAt: "2026-01-01" };
  const matches = findDuplicates(vacancy, [{ employerId: "afreximbank", title: "investment-manager", location: "Kigali, Rwanda", requisitionId: "1518D569F4", evidence: "Direct investment portfolio management" }]);
  assert.deepEqual(matches.map((match) => match.kind), ["cautious"]);
});

test("distinct requisitions with different mandates are not duplicates", () => {
  const vacancy = { sourceKey: "1", employerId: "afreximbank", sourceId: "p", title: "Director Treasury Resource Mobilisation", location: "Cairo", requisitionId: "CDC5C2F331", sourceUrl: "https://example.test", sourceType: "Official ATS", evidence: "Treasury resource mobilisation", discoveredAt: "2026-01-01" };
  const matches = findDuplicates(vacancy, [{ employerId: "afreximbank", title: "Investment Manager", location: "Kigali", requisitionId: "2993C85B66", evidence: "Investment portfolio management" }]);
  assert.deepEqual(matches, []);
});

test("different employers and generic or missing identities never make exact matches", () => {
  const vacancy = { sourceKey: "1", employerId: "pula", sourceId: "p", title: "Investment Manager", location: "Nairobi", applyUrl: "https://example.test/careers", sourceUrl: "https://example.test", sourceType: "Official ATS", evidence: "fixture", discoveredAt: "2026-01-01" };
  const matches = findDuplicates(vacancy, [{ employerId: "other", title: "Investment Manager", location: "Nairobi", applyUrl: "https://example.test/careers" }, { employerId: "pula", title: "Investment Manager", location: "Nairobi", applyUrl: "https://example.test/careers" }]);
  assert.equal(matches.some((match) => match.kind === "exact"), false);
});
test("classifier favours recall and identifies programmes", () => {
  const result = classify({ sourceKey: "1", employerId: "pula", sourceId: "p", title: "Graduate Investment Programme", description: "Finance and infrastructure rotation", sourceUrl: "x", sourceType: "Official ATS", evidence: "x", discoveredAt: "x" });
  assert.equal(result.outcome, "borderline"); assert.equal(result.section, "Programme");
  assert.equal(classify({ sourceKey: "2", employerId: "pula", sourceId: "p", title: "Role", sourceUrl: "x", sourceType: "Official ATS", evidence: "x", discoveredAt: "x" }).outcome, "insufficient_evidence");
});

test("review decisions persist and manifests reject unresolved blocking items", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-test-"));
  try {
    mkdirSync(join(root, "tools/acd/migrations"), { recursive: true });
    writeFileSync(join(root, "tools/acd/migrations/001_initial.sql"), readFileSync(join(import.meta.dirname, "../migrations/001_initial.sql")));
    writeFileSync(join(root, "tools/acd/migrations/002_add_department.sql"), readFileSync(join(import.meta.dirname, "../migrations/002_add_department.sql")));
    writeFileSync(join(root, "tools/acd/migrations/003_add_freshness.sql"), readFileSync(join(import.meta.dirname, "../migrations/003_add_freshness.sql")));
    writeFileSync(join(root, "tools/acd/migrations/004_batches.sql"), readFileSync(join(import.meta.dirname, "../migrations/004_batches.sql")));
    writeFileSync(join(root, "tools/acd/migrations/005_research_imports.sql"), readFileSync(join(import.meta.dirname, "../migrations/005_research_imports.sql")));
    const db = new AcdDatabase(root); const run = db.createRun();
    const id = db.addVacancy(run, { sourceKey: "fixture", employerId: "pula", sourceId: "pula-bamboohr", title: "Investment Manager", deadline: "2099-01-01", applicationRouteStatus: "available", sourceUrl: "https://example.test", sourceType: "Official ATS", evidence: "fixture", discoveredAt: "2026-01-01" }, { outcome: "strong_candidate", section: "Job", confidence: 0.8, reasons: ["fixture"], missingFields: [], blocking: false });
    db.completeRun(run);
    assert.throws(() => db.createManifest(), /candidate or blocking/);
    db.decide(id, "deferred", {}, "Needs source check");
    db.close();
    const reopened = new AcdDatabase(root);
    assert.equal((reopened.dashboard().vacancies[0] as unknown as { action: string }).action, "deferred");
    reopened.decide(id, "approved", { title: "Edited" });
    assert.match(reopened.createManifest().path, /publication-manifest\.json$/);
    reopened.close();
  } finally { removeTemp(root); }
});

test("LinkedIn source state is explicit and never treated as complete coverage", async () => {
  const result = await collectSource({ id: "fixture-linkedin", employerId: "pula", type: "linkedin_jobs", url: "https://linkedin.example/jobs", priority: 3, required: true, active: true, accessMethod: "manual_review", lastVerified: "2026-01-01", expectedCoverage: "Partial", notes: "fixture" });
  assert.equal(result.result, "partially_successful");
  assert.equal(result.manualReviewRequired, true);
});

test("official adapters consume mocked feeds without requiring live websites", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => new Response(String(url).includes("afreximbank") ? workableFeed : String(url).endsWith("/list") ? JSON.stringify(pulaList) : JSON.stringify(pulaDetail), { status: 200 })) as typeof fetch;
  try {
    const workable = await collectSource({ id: "afreximbank-workable", employerId: "afreximbank", type: "official_ats", url: "https://apply.workable.com/afreximbank/jobs.md", priority: 1, required: true, active: true, accessMethod: "http_markdown", lastVerified: "x", expectedCoverage: "x", notes: "x" });
    const pula = await collectSource({ id: "pula-bamboohr", employerId: "pula", type: "official_ats", url: "https://pula.bamboohr.com/careers/list", priority: 1, required: true, active: true, accessMethod: "http_json", lastVerified: "x", expectedCoverage: "x", notes: "x" });
    assert.equal(workable.vacancies[0].requisitionId, "REQ-123"); assert.equal(workable.vacancies[0].applyUrl, "https://apply.workable.com/afreximbank/j/REQ-123/"); assert.equal(pula.vacancies[0].description, "Lead investment and climate finance work.");
  } finally { globalThis.fetch = originalFetch; }
});

test("an incomplete run is available for resumption and preserves its source checkpoint", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-resume-"));
  try {
    mkdirSync(join(root, "tools/acd/migrations"), { recursive: true }); for (const id of ["001_initial", "002_add_department", "003_add_freshness", "004_batches", "005_research_imports"]) writeFileSync(join(root, `tools/acd/migrations/${id}.sql`), readFileSync(join(import.meta.dirname, `../migrations/${id}.sql`)));
    const first = new AcdDatabase(root); const run = first.createRun(); first.recordCheck(run, "pula-careers", "successful", 0); first.close();
    const reopened = new AcdDatabase(root); assert.equal(reopened.latestInterruptedRun(), run); assert.equal(reopened.sourceWasChecked(run, "pula-careers"), true); reopened.close();
  } finally { removeTemp(root); }
});

test("review page uses safe delegated decisions and exposes retry feedback", () => {
  assert.match(batchesHtml, /Research Batches/);
  assert.match(batchesHtml, /View firms/);
  assert.match(batchesHtml, /\/review\?runId=/);
  assert.match(reviewHtml, /Back to batches/);
  assert.match(reviewHtml, /id="load-error"/);
  assert.match(reviewHtml, /data-action="retry"/);
  assert.doesNotMatch(reviewHtml, /Review request failed/);
  assert.match(reviewHtml, /data-decision=/);
  assert.doesNotMatch(reviewHtml, /onclick=/);
  const script = /<script>([\s\S]+)<\/script>/.exec(reviewHtml)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Script(script));
});

test("ordinary data and commercial roles are never made programmes by incidental copy", () => {
  const analyst = classify({ sourceKey: "data", employerId: "pula", sourceId: "p", title: "Data Analyst", description: "Our graduate programme supports agriculture insurance.", sourceUrl: "x", sourceType: "Official ATS", evidence: "x", discoveredAt: "x" });
  const commercial = classify({ sourceKey: "commercial", employerId: "pula", sourceId: "p", title: "Commercial Director, Data Services", description: "Our investment programme is growing.", sourceUrl: "x", sourceType: "Official ATS", evidence: "x", discoveredAt: "x" });
  assert.equal(analyst.section, "Job"); assert.equal(analyst.outcome, "borderline");
  assert.equal(commercial.section, "Job"); assert.equal(commercial.outcome, "out_of_scope");
});

test("location normalization removes placeholder and duplicate values", () => {
  assert.equal(normalizeLocation("Open", "Open"), "Location not specified");
  assert.equal(normalizeLocation("Kampala", "N/A"), "Kampala");
  assert.equal(normalizeLocation("NA (Hybrid)"), "Hybrid");
});

test("review page gives existing and possible duplicates their own queue", () => {
  assert.match(reviewHtml, /Existing \/ possible duplicates/);
  assert.match(reviewHtml, /possible_duplicate/);
  assert.match(reviewHtml, /Freshness reason/);
});

test("decision states have accessible distinct colours", () => {
  assert.match(reviewHtml, /\.decision\.approved\[aria-pressed="true"\]\{background:var\(--green\)/);
  assert.match(reviewHtml, /\.decision\.rejected\[aria-pressed="true"\]\{background:var\(--red\)/);
  assert.match(reviewHtml, /\.decision\.deferred\[aria-pressed="true"\]\{background:var\(--amber\)/);
  assert.match(reviewHtml, /aria-pressed=/);
});

test("Workable reviewer URLs use the human-readable route", () => {
  assert.equal(workableHumanUrl("656824C839"), "https://apply.workable.com/afreximbank/j/656824C839/");
});

test("existing and confirmed duplicates are excluded from manifests", () => {
  const root = mkdtempSync(join(tmpdir(), "acd-duplicates-"));
  try {
    mkdirSync(join(root, "tools/acd/migrations"), { recursive: true });
    for (const id of ["001_initial", "002_add_department", "003_add_freshness", "004_batches", "005_research_imports"]) writeFileSync(join(root, `tools/acd/migrations/${id}.sql`), readFileSync(join(import.meta.dirname, `../migrations/${id}.sql`)));
    const db = new AcdDatabase(root); const run = db.createRun();
    const add = (key: string, outcome: "existing_duplicate" | "possible_duplicate") => db.addVacancy(run, { sourceKey: key, employerId: "pula", sourceId: "pula-bamboohr", title: key, deadline: "2099-01-01", applicationRouteStatus: "available", sourceUrl: "https://example.test", sourceType: "Official ATS", evidence: "fixture", discoveredAt: "2026-01-01" }, { outcome, section: "Job", confidence: 0.8, reasons: ["fixture"], missingFields: [], blocking: false });
    const existing = add("Existing", "existing_duplicate"); const confirmed = add("Confirmed", "possible_duplicate"); const treatedNew = add("Treated new", "possible_duplicate");
    db.completeRun(run); db.decide(confirmed, "confirmed_duplicate", {}); db.decide(treatedNew, "treat_as_new", {});
    assert.throws(() => db.createManifest(), /candidate or blocking/);
    db.decide(treatedNew, "approved", {});
    const content = db.createManifest().content as { approved: Array<{ title: string }> };
    assert.deepEqual(content.approved.map((item) => item.title), ["Treated new"]);
    assert.equal((db.dashboard().vacancies.find((item) => (item as unknown as { id: number }).id === existing) as unknown as { action: null }).action, null);
    db.close();
  } finally { removeTemp(root); }
});

test("freshness rules cover deadlines, age boundaries, routes, confirmations and reposts", () => {
  const now = new Date("2026-08-29T12:00:00Z");
  assert.equal(assessFreshness({ deadline: "2026-08-30", applicationRouteStatus: "available", now }).status, "verified_active");
  assert.equal(assessFreshness({ deadline: "2026-08-28", applicationRouteStatus: "available", now }).status, "closed_expired");
  assert.equal(assessFreshness({ publishedAt: "2026-06-30", applicationRouteStatus: "available", now }).status, "verified_active");
  assert.equal(assessFreshness({ publishedAt: "2026-05-29", applicationRouteStatus: "available", now }).status, "check_freshness");
  assert.equal(assessFreshness({ applicationRouteStatus: "available", sourcePresent: true, now }).status, "check_freshness");
  assert.equal(assessFreshness({ publishedAt: "2026-08-01", applicationRouteStatus: "broken", now }).status, "check_freshness");
  assert.equal(confirmationIsValid("2026-07-30T12:00:00Z", now), true);
  assert.equal(confirmationIsValid("2026-07-29T11:59:59Z", now), false);
  assert.equal(isGenuineRepost({ requisitionId: "A", publishedAt: "2026-08-01", title: "Role" }, { requisitionId: "A", publishedAt: "2026-08-01", title: "Role", description: "Cosmetic copy" }), false);
  assert.equal(isGenuineRepost({ requisitionId: "A", publishedAt: "2026-08-01", title: "Role" }, { requisitionId: "B", publishedAt: "2026-08-01", title: "Role" }), true);
});
