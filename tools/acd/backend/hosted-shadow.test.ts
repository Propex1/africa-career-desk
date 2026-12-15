import assert from "node:assert/strict";
import { test } from "node:test";
import { sources } from "../registry.ts";
import type { CollectedVacancy } from "../types.ts";
import { readDbsaPosting, verifyOfficialApplication } from "./official-application.ts";
import { followUpOfficialVacancies, heldOfficialVacancies, monitoredShadowBatch, verifyGreenhousePosting,
  verifyMonitoredShadowBatch } from "./hosted-shadow.ts";
import { withSourceDuties } from "./source-duty-evidence.ts";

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
  assert.equal((await verifyGreenhousePosting({ ...vacancy, applyUrl: "https://localhost/" }, rejectNetwork)).outcome, "conflicting");
});

test("DBSA official follow-up binds the exact public Apply control and rejects expired roles with a visible form", async () => {
  const url = "https://dbsa.erecruit.co/candidateapp/Jobs/View/DBS260910-1";
  const row = (key: string, value: string) => `<tr><td class="label">${key}</td><td class="value">${value}</td></tr>`;
  const content = (date: string, action = "./DBS260910-1") =>
    `<form method="post" action="${action}"><table>${row("Job Title", "Project Finance Officer")}${row("Reference Number", "DBS260910-1")}
      ${row("Closing Date", date)}${row("Location - Town / City", "Midrand")}${row("Location - Country", "South Africa")}
      ${row("Job Description", "Screen infrastructure investments and prepare financial models for the investment committee and lenders.")}
      ${row("Key Responsibilities", "<p>Lead financial due diligence and negotiate project financing facilities.</p>")}</table>
      <input name="form1$ncRequisition$btnConfirmDetails" value="Apply" type="submit" /></form>`;
  const requestFor = (body: string) => (async (target, options) => {
    assert.equal(target, url);
    assert.equal(options?.redirect, "error");
    assert.equal(options?.method, undefined);
    return new Response(body);
  }) as typeof fetch;
  const verified = await followUpOfficialVacancies([url], [], requestFor(content("2099/12/22")));
  assert.equal(verified.outcomes.verified, 1);
  const check = verified.batch.checks[0];
  assert.equal(check.vacancies[0].vacancy.requisitionId, "DBS260910-1");
  assert.equal(check.sourceReviews[0].verifiedApplyUrl, url);
  assert.equal(check.result.outcome, "partial");
  assert.deepEqual(withSourceDuties(check.vacancies[0].evidence, check.vacancies[0].vacancy.description).responsibilities,
    ["Lead financial due diligence and negotiate project financing facilities."]);
  assert.equal((await readDbsaPosting(url, undefined, requestFor(content("2020/12/22")))).proof.availability, "expired");
  assert.equal((await readDbsaPosting(url, undefined, requestFor(content("2099/12/22", "./DBS260910-2")))).proof.outcome, "unknown");
});

test("a held SmartRecruiters listing gains current duties only from its exact official posting and application configuration", async () => {
  const source = sources.find(row => row.id === "standard-bank-smartrecruiters")!;
  const id = "744000123456789";
  const publication = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const posting = `https://jobs.smartrecruiters.com/StandardBankGroup/${id}-investment-associate`;
  const apply = posting + "?oga=true";
  const form = `https://jobs.smartrecruiters.com/oneclick-ui/company/StandardBankGroup/publication/${publication}`;
  const at = new Date();
  const checkedAt = at.toISOString();
  const duty = "Structure and execute real estate finance transactions for institutional counterparties.";
  const exact = { ...vacancy, sourceId: source.id, employerId: source.employerId,
    sourceKey: "retained-vacancy", requisitionId: id, title: "Investment Associate",
    description: undefined, applyUrl: undefined, location: "Cape Town, South Africa", sourceUrl: source.url + "/" + id };
  const raw = JSON.stringify({ schemaVersion: 1, startedAt: checkedAt, completedAt: checkedAt,
    sources: [{ sourceId: source.id, employerId: source.employerId, sourceUrl: source.url, checkedAt, status: "complete", count: 1 }],
    candidates: [{ job: { ...exact, id: exact.sourceKey, detailUrl: exact.sourceUrl, lastSeen: checkedAt,
      sightings: { [source.id]: { lastSeen: checkedAt, consecutiveAbsences: 0 } } } }],
  });
  const detail = { id, name: exact.title, active: true, visibility: "PUBLIC", uuid: publication, jobId: "job-identity",
    jobAdId: "ad-identity", refNumber: "REQ-1", postingUrl: posting, applyUrl: apply,
    location: { city: "Cape Town", country: "za" }, jobAd: { sections: { jobDescription: { text: `<p>${duty}</p>` } } } };
  const config = { publicationExternalId: id, publicationUuid: publication, jobAdUuid: detail.jobAdId, internal: false,
    company: { companyIdentifier: "StandardBankGroup" },
    job: { uuid: detail.jobId, refNumber: detail.refNumber, title: exact.title, generalApplication: false },
    features: { fileUpload: true, disableOnTheWebApplyFormSection: false }, fileUpload: { acceptedFilesExtensions: ".pdf,.docx" } };
  const requestFor = (context: object = config, postingDetail: object = detail) => (async (url, options) => {
    if (url === exact.sourceUrl) return Response.json(postingDetail);
    if (url === apply) {
      assert.equal(options?.redirect, "manual");
      return new Response(null, { status: 302, headers: { location: form } });
    }
    assert.equal(url, form);
    return new Response(`<script>window.__OC_CONTEXT__ = ${JSON.stringify(context)}</script>`);
  }) as typeof fetch;
  const batch = monitoredShadowBatch(raw, [], at, { broad: true, verifyApply: true });
  const targeted = heldOfficialVacancies(batch, "a".repeat(64), new Set([`${source.id}/${exact.sourceKey}`]));
  assert.notEqual(targeted.checks[0].vacancies[0].captureKey, batch.checks[0].vacancies[0].captureKey);
  const verified = await verifyMonitoredShadowBatch(targeted, [], { request: requestFor() });
  const item = verified.batch.checks[0];
  assert.match(item.vacancies[0].vacancy.description ?? "", new RegExp(duty));
  assert.equal(item.sourceReviews?.[0].verifiedApplyUrl, apply);
  assert.equal(item.sourceReviews?.[0].verifiedCountry, "South Africa");
  assert.equal(batch.checks[0].vacancies[0].vacancy.description, undefined);
  assert.equal((await verifyOfficialApplication(exact, { request: requestFor({ ...config, publicationExternalId: "other" }) })).outcome, "conflicting");
  assert.equal((await verifyOfficialApplication(exact, { request: requestFor(config, { ...detail, active: false }) })).availability, "closed");
  const rejectNetwork = (async () => { assert.fail("Unregistered tenant must not be called"); }) as typeof fetch;
  assert.equal((await verifyOfficialApplication({ ...exact, sourceUrl: "https://api.smartrecruiters.com/v1/companies/other/postings/" + id },
    { request: rejectNetwork })).outcome, "conflicting");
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


test("fresh evidence can recover a missing Apply URL without modifying its source record", async () => {
  const checkedAt = new Date().toISOString();
  const raw = JSON.stringify({ schemaVersion: 1, startedAt: checkedAt, completedAt: checkedAt,
    sources: [{ sourceId: "acumen-greenhouse", employerId: vacancy.employerId,
      sourceUrl: "https://boards-api.greenhouse.io/v1/boards/acumen/jobs?content=true", checkedAt, status: "complete", count: 2 }],
    candidates: [
      { job: { ...vacancy, id: "preserved-private-id", detailUrl: vacancy.sourceUrl, lastSeen: checkedAt,
        sightings: { "acumen-greenhouse": { lastSeen: checkedAt, consecutiveAbsences: 0 } } } },
      { job: { ...vacancy, id: "truncated-private-id", detailUrl: vacancy.sourceUrl, descriptionTruncated: true, lastSeen: checkedAt,
        sightings: { "acumen-greenhouse": { lastSeen: checkedAt, consecutiveAbsences: 0 } } } },
    ],
  });
  const legacyBatch = monitoredShadowBatch(raw, [], new Date());
  assert.ok(legacyBatch.checks.every(check => check.vacancies.every(({ vacancy }) => vacancy.descriptionTruncated === undefined)));
  const batch = monitoredShadowBatch(raw, [], new Date(), { verifyApply: true });
  let calls = 0;
  const request = (async () => {
    calls++;
    return Response.json({ id: 12345, title: vacancy.title, absolute_url: vacancy.sourceUrl,
      content: "&lt;p&gt;Retained duty&lt;/p&gt;", location: { name: vacancy.location },
      questions: [{ required: true, fields: ["first_name", "last_name", "email"].map(name => ({ name })) }] });
  }) as typeof fetch;
  const result = await verifyMonitoredShadowBatch(batch, [{ id: "matching-catalogue-row", sourceUrl: "", applyUrl: vacancy.sourceUrl }], { request });
  assert.equal(calls, 1);
  assert.deepEqual(result.summaries[0].outcomes, { verified: 1, unknown: 1 });
  assert.equal(batch.checks[0].vacancies[0].vacancy.applyUrl, undefined);
  const check = result.batch.checks[0];
  assert.equal(check.result.outcome, batch.checks[0].result.outcome);
  assert.equal(check.sourceReviews?.[0].sourceVacancyKey, "preserved-private-id");
  assert.equal(check.sourceReviews?.[0].verifiedApplyUrl, vacancy.sourceUrl);
  assert.equal(check.sourceReviews?.[0].contentHash, check.result.observations[0].contentHash);
  assert.equal(check.result.observations[0].existingOpportunityId, "matching-catalogue-row");
  assert.equal(check.vacancies[1].vacancy.descriptionTruncated, true);
});

test("JazzHR requires an exact registered JobPosting and same-requisition candidate form", async () => {
  const id = "Az123XYZ0";
  const source = sources.find(row => row.id === "open-capital-jazzhr")!;
  const sourceUrl = `https://opencapitaladvisors.applytojob.com/apply/${id}/Vacancy-Fixture`;
  const observation = { ...vacancy, sourceId: source.id, employerId: source.employerId, sourceUrl,
    sourceKey: "archived-id", requisitionId: id, applyUrl: undefined };
  const request = (action: string, change: object = {}) => (async (url) => {
    assert.equal(url, sourceUrl);
    const post = { "@type": "JobPosting", uniqueJobCode: id, url: sourceUrl, title: vacancy.title,
      description: "<p>Retained duty</p>", jobLocation: { address: { addressCountry: "Kenya" } }, ...change };
    return new Response(`<script type="application/ld+json">${JSON.stringify(post)}</script>
      <form action="${action}"><input type="email"><input type="file"></form>`);
  }) as typeof fetch;
  assert.equal((await verifyOfficialApplication(observation, { request: request(`/apply/${id}/submit`) })).applyUrl, sourceUrl);
  assert.equal((await verifyOfficialApplication(observation, { request: request("/apply/other/submit") })).outcome, "unknown");
  assert.equal((await verifyOfficialApplication(observation, { request: request(`/apply/${id}/submit`, { url: sourceUrl.replace(id, "another-id") }) })).outcome, "conflicting");
  const liveMetadata = { jobLocation: { address: { addressLocality: "Nairobi" } }, validThrough: "2099-08-15" };
  const proof = await verifyOfficialApplication({ ...observation, location: "Nairobi" },
    { request: request(`/apply/${id}/submit`, liveMetadata) });
  assert.equal(proof.country, "Kenya");
  assert.equal(proof.deadline, "2099-08-15");
  assert.equal((await verifyOfficialApplication({ ...observation, location: "Nairobi", deadline: "2099-08-14" },
    { request: request(`/apply/${id}/submit`, liveMetadata) })).outcome, "conflicting");
});

test("Workable requires the independently matched Markdown and a rendered form", async () => {
  const source = sources.find(row => row.id === "findev-workable")!;
  const sourceUrl = "https://apply.workable.com/findevcanada/jobs/view/AB123456.md";
  const applyUrl = "https://apply.workable.com/findevcanada/j/AB123456/apply";
  const description = `# Vacancy fixture [Apply](${applyUrl}) Description: retained role evidence.`;
  const observation = { ...vacancy, sourceUrl, applyUrl, description, sourceId: source.id, employerId: source.employerId, requisitionId: "AB123456" };
  const request = (async (url) => {
    assert.equal(url, sourceUrl);
    return new Response(description);
  }) as typeof fetch;
  assert.equal((await verifyOfficialApplication(observation, { request })).outcome, "unknown");
  const applied = await verifyOfficialApplication(observation, { request, readWorkableForm: async (url, title) => {
    assert.equal(url, applyUrl);
    assert.equal(title, vacancy.title);
    return "form";
  } });
  assert.equal(applied.applyUrl, applyUrl);
  const rejectNetwork = (async () => { assert.fail("A foreign tenant must not be fetched"); }) as typeof fetch;
  assert.equal((await verifyOfficialApplication({ ...observation, applyUrl: applyUrl.replace("findevcanada", "other") }, { request: rejectNetwork })).outcome, "conflicting");
});

test("Workable accepts a server-rendered named form tied to the confirmed ATS requisition", async () => {
  const source = sources.find(row => row.id === "findev-workable")!;
  const sourceUrl = "https://apply.workable.com/findevcanada/jobs/view/AB123456.md";
  const applyUrl = "https://apply.workable.com/findevcanada/j/AB123456/apply";
  const description = `# Vacancy fixture [Apply](${applyUrl}) Description: retained role evidence.`;
  const observation = { ...vacancy, sourceUrl, applyUrl, description, sourceId: source.id,
    employerId: source.employerId, requisitionId: "AB123456" };
  const request = (name: string, action: string, attribute = "action") => (async (url) => {
    if (url === sourceUrl) return new Response(description);
    assert.equal(url, applyUrl);
    return new Response(`<h1>${name}</h1><form ${attribute}="${action}"><input type="email"><input type="file"></form>`);
  }) as typeof fetch;
  assert.equal((await verifyOfficialApplication(observation, { request: request(vacancy.title, applyUrl) })).outcome, "verified");
  assert.equal((await verifyOfficialApplication(observation, { request: request(vacancy.title, applyUrl.replace("AB123456", "DIFFERENT")) })).outcome, "unknown");
  assert.equal((await verifyOfficialApplication(observation, { request: request("Generic candidate portal", applyUrl) })).outcome, "unknown");
  assert.equal((await verifyOfficialApplication(observation, { request: request(vacancy.title, applyUrl, "data-action") })).outcome, "unknown");
  assert.equal((await verifyOfficialApplication(observation, {
    request: request(vacancy.title, applyUrl), readWorkableForm: async () => "identity-mismatch",
  })).outcome, "conflicting");
});

test("Recruitee requires exact current offer metadata and a named application form", async () => {
  const source = sources.find(row => row.id === "meridiam-recruitee")!;
  const sourceUrl = "https://careers.meridiam.com/o/vacancy-fixture";
  const applyUrl = sourceUrl + "/c/new";
  const observation = { ...vacancy, sourceUrl, applyUrl, sourceId: source.id, employerId: source.employerId, requisitionId: "12345" };
  const request = (heading: string, change: object = {}) => (async (url) => {
    if (url === source.url) return Response.json({ offers: [{ id: 12345, title: vacancy.title,
      careers_url: sourceUrl, careers_apply_url: applyUrl, description: "<p>Retained duty</p>", location: "Kenya", ...change }] });
    assert.equal(url, applyUrl);
    return new Response(`<h1>${heading}</h1><form><input type="email"><input type="file"></form>`);
  }) as typeof fetch;
  assert.equal((await verifyOfficialApplication(observation, { request: request(vacancy.title) })).applyUrl, applyUrl);
  assert.equal((await verifyOfficialApplication(observation, { request: request("Another role") })).outcome, "unknown");
  assert.equal((await verifyOfficialApplication(observation, { request: request(vacancy.title, { id: 42 }) })).outcome, "conflicting");
});

test("broad intake keeps all verified-registry observations with a separate Apply check limit", async () => {
  const at = new Date().toISOString();
  const report = { schemaVersion: 1, startedAt: at, completedAt: at,
    sources: [{ sourceId: "acumen-greenhouse", employerId: vacancy.employerId,
      sourceUrl: "https://boards-api.greenhouse.io/v1/boards/acumen/jobs?content=true", checkedAt: at, status: "complete", count: 5 }],
    candidates: Array.from({ length: 5 }, (_, index) => ({ job: {
      ...vacancy, id: "candidate-" + index, detailUrl: vacancy.sourceUrl, lastSeen: at,
      sightings: { "acumen-greenhouse": { lastSeen: at, consecutiveAbsences: 0 } },
    } })),
  };
  const batch = monitoredShadowBatch(JSON.stringify(report), [], new Date(), { verifyApply: true, broad: true });
  assert.equal(batch.checks[0].vacancies.length, 5);
  let requests = 0;
  const request = (async () => {
    requests++;
    return new Response(null, { status: 503 });
  }) as typeof fetch;
  const run = await verifyMonitoredShadowBatch(batch, [], { request, maxChecksPerSource: 4, maxChecks: 2 });
  assert.equal(requests, 2);
  assert.equal(run.batch.checks[0].vacancies.length, 5);
  assert.equal(run.batch.checks[0].sourceReviews?.length, 0);
  assert.ok(run.summaries[0].reasons.includes("Exact Apply check deferred by the bounded verification limit"));
  assert.throws(() => monitoredShadowBatch(JSON.stringify({ ...report, sources: [
    { ...report.sources[0], sourceId: "not-registered" },
  ] }), [], new Date(), { broad: true }), /differs from the registered source/);
});
