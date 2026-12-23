import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, open, readFile, rmdir, stat, unlink, type FileHandle } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ACD_V2_CONTRACT_VERSION, ACD_V2_TAXONOMY_VERSION } from "../../../src/contracts/acd-v2.ts";
import frozenProposals from "../../../src/data/career-classification-proposals.json" with { type: "json" };
import { isClassificationMetadata } from "../../../src/lib/career-classification.ts";
import { EMPTY_JOB_BOARD_FILTERS } from "../../../src/lib/job-board-state.ts";
import { visibleOnBoard } from "../../../src/lib/job-freshness.ts";
import type { Opportunity } from "../../../src/types/index.ts";
import * as decoder from "../editorial-reference/classification-pilot-v3.ts";
import { normalizeUrl } from "../normalize.ts";
import * as registry from "../registry.ts";
import { postgresCandidateAlertWorker } from "./candidates.ts";
import { agentAAdapter, classifyEditorialCase } from "./classification-integration.ts";
import { dailyShadowReport, runDailyShadow, type SourceCheck } from "./daily-shadow.ts";
import { loadShadowEditorialPolicy } from "./daily-shadow-policy.ts";
import { migrate, transaction } from "./database.ts";
import { recordDiscovery } from "./discovery.ts";
import { ingestCollectedVacancy } from "./discovery-handoff.ts";
import { createEditorialServer, editorAuthentication, hashEditorToken } from "./editorial-web.ts";
import { editorialIntake, type EditorialCase, type EditorialEnvelope, type EditorialReviewCommand } from "./editorial.ts";
import { postgresEmployerQueue, type postgresEmployerIntake } from "./employer-enquiries.ts";
import { createLocalCandidateAuth } from "./local-candidate-auth.ts";
import { captureRepositorySnapshot, localPool } from "./local.ts";
import { createLocalReleaseServer } from "./local-release-http.ts";
import { reviewLocalTestMappings } from "./local-test-mappings.ts";
import { reconcileSnapshot } from "./reconcile.ts";
import { jsonHash } from "./revisions.ts";
import { selectActiveSnapshot, type SourceSnapshot } from "./snapshot.ts";
import { queryPublishedJobs } from "./storage.ts";
import { syncSnapshot } from "./sync.ts";
import { restrictedLogin, type RestrictedRole } from "./test-db.ts";

const require = createRequire(import.meta.url);
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const mainPin = "0dd5d4ee32b293b3c793bff2ee7e367b1609f640";
const reviewOpportunity = "DRAFT-10b3c7a5e9dc";
type Replay = {
  day: string;
  checks: SourceCheck[];
  replies: { sourceId: string; sourceKey: string; handoffHash: string; output: Record<string, unknown> }[];
};
type EmployerSubmission = { requestKey: string; enquiry: Parameters<ReturnType<typeof postgresEmployerIntake>["submit"]>[1] };
type BrowserGrants = { alice: string; bob: string; editor: string };
const profileFixture = { currentEmployer: "Synthetic Credit Office", position: "Test Analyst",
  university: "Synthetic College", graduationYear: 2021 };
const onboardingProfile = { position: "Onboarding test analyst" };
const concurrentProfile = { ...profileFixture, position: "Senior Test Analyst" };
const concurrentPreferences = { careerInterests: ["private-markets"], countries: ["Comoros", "Ghana", "Kenya"],
  experience: ["Analyst"], alerts: "daily" };

async function listen(server: Server) {
  const ready = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await ready;
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

async function close(server: Server) {
  if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

async function stop(site: ChildProcess | undefined) {
  if (!site?.pid) return;
  const exited = site.exitCode === null && site.signalCode === null ? once(site, "exit") : Promise.resolve();
  const signal = (value: NodeJS.Signals) => {
    try { process.kill(-site.pid!, value); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
  };
  signal("SIGTERM");
  if (!await Promise.race([exited.then(() => true), delay(3000, false)])) {
    signal("SIGKILL");
    await exited;
  }
}

async function replayDiscovery(db: ReturnType<typeof localPool>, producer: ReturnType<typeof localPool>, bundle: Replay) {
  const items = bundle.checks.flatMap(check => check.vacancies);
  assert.ok(items.length >= 2 && items.length <= 5 && bundle.replies.length > 0 && bundle.replies.length < items.length);
  assert.equal(items.length, new Set(items.map(item => JSON.stringify([item.vacancy.sourceId, item.vacancy.sourceKey]))).size);
  assert.equal(bundle.replies.length, new Set(bundle.replies.map(reply => JSON.stringify([reply.sourceId, reply.sourceKey]))).size);
  assert.ok(items.every(item => item.previousRevisionId === null), "Initial replay requires null predecessors");
  const now = new Date(Math.max(...bundle.checks.map(check => Date.parse(check.result.checkedAt))) + 1);
  assert.ok(now.getTime() <= Date.now());
  const { rows: live } = await db.query<{ payload: Opportunity }>("SELECT payload FROM acd.public_jobs");
  let catalogueDuplicates = 0;
  const checks = bundle.checks.map(check => ({ ...check, result: { ...check.result,
    observations: check.result.observations.map(observation => {
      const detail = normalizeUrl(observation.sourceUrl);
      const exact = detail ? live.filter(({ payload }) =>
        [normalizeUrl(payload.sourceUrl), normalizeUrl(payload.applyUrl)].includes(detail)) : [];
      assert.ok(exact.length <= 1, "A retained detail has ambiguous current catalogue identity");
      if (exact.length) catalogueDuplicates++;
      return { ...observation, existingOpportunityId: exact[0]?.payload.id };
    }),
  } }));
  const cases: string[] = [];
  const agent = agentAAdapter(decoder, 4096);
  const adapter: typeof agent = {
    prepare(input) {
      const value = agent.prepare(input);
      return { ...value, inferenceKey: jsonHash(["operator-prepared-retained-replay/1", value.inferenceKey]) };
    },
    decode(...args) {
      const envelope = agent.decode(...args);
      envelope.proposal.producer = { actorId: envelope.proposal.producer.actorId, promptVersion: "operator-prepared-retained-replay/1" };
      if (envelope.proposal.result.kind === "mapped") envelope.proposal.result.classification.method = "human";
      return envelope;
    },
  };
  let decoderCalls = 0;
  for (const item of items) {
    const { sourceId, sourceKey } = item.vacancy;
    const stored = await ingestCollectedVacancy(db, item, registry);
    const replay = await ingestCollectedVacancy(db, item, registry);
    assert.equal(stored.disposition, "created");
    assert.deepEqual(replay, { ...stored, disposition: "already-exists" });
    cases.push(stored.caseId);
    const reply = bundle.replies.find(row => row.sourceId === sourceId && row.sourceKey === sourceKey);
    if (!reply) continue;
    assert.equal(jsonHash(item), reply.handoffHash, "Offline response must match the entire retained handoff");
    const result = await classifyEditorialCase(producer, stored.caseId, adapter, async ({ packet }) => {
      decoderCalls++;
      return { ...reply.output, opportunityId: packet.input.id, sourceRevision: packet.sourceRevision,
        evidenceRevision: packet.evidenceRevision };
    });
    assert.equal(result.status, "stored");
  }
  assert.equal(decoderCalls, bundle.replies.length, "An offline response was unbound");
  const input = { day: bundle.day, checks, registry, policy: await loadShadowEditorialPolicy(), now };
  assert.equal(await runDailyShadow(db, input), "complete");
  assert.equal(await runDailyShadow(db, input), "complete");
  const report = await dailyShadowReport(db, bundle.day, now);
  assert.equal(report.observed, items.length);
  assert.equal(report.staleCases, 0);
  assert.deepEqual(report.proposedMorningBatch, []);
  assert.ok(report.routing.review + report.routing.blocked > 0, "Uncertain or unavailable cases must stay held");
  assert.ok(catalogueDuplicates > 0 && report.blockers["duplicate-identity"] >= catalogueDuplicates,
    "Use the retained discovery batch with a current catalogue identity match and confirm the duplicate stays held");
  const failedSources = report.sourceChecks.filter(check => check.outcome === "failed");
  assert.ok(failedSources.length > 0 && failedSources.every(check => check.observations === 0));
  return { caseIds: cases, reportAt: now, observed: report.observed, sourceChecks: report.sourceChecks.length,
    failedSources: failedSources.length, catalogueDuplicates,
    exactDuplicateReplays: items.length, offlineDecoderCalls: decoderCalls, routing: report.routing, publicationCandidates: 0 };
}

async function stageForYouReview(producer: ReturnType<typeof localPool>, selectedJob: Opportunity | undefined) {
  const frozen = frozenProposals[reviewOpportunity];
  const caseId = reviewOpportunity;
  const intake = editorialIntake(producer);
  const packet = await intake.input(caseId);
  assert.ok(packet && selectedJob?.id === reviewOpportunity && selectedJob.roleType === frozen.roleType);
  assert.equal(packet.opportunityId, caseId);
  assert.equal(packet.sourceRevision, "classification-v1:8aa1f25c562f70fd1df61e0fe48e6b2ae9cc264a3aa7c59cf2e4d3aa95b3789a");
  assert.equal(packet.title, frozen.title);
  assert.equal(packet.company, frozen.company);
  assert.equal(packet.sourceUrl, frozen.classification.sourceUrl);
  assert.deepEqual(packet.evidence, frozen.evidence);
  const classification: unknown = frozen.classification;
  assert.ok(isClassificationMetadata(classification) && classification.status === "proposed");
  const duties = ["Appraise investment opportunities with a focus on credit quality and development impact",
    "Contribute to, and progressively lead, loan, equity and mezzanine financings"].map(quote => {
    const excerpt = Object.entries(packet.excerpts).find(([ref, text]) => ref.startsWith("duty:") && text.includes(quote));
    assert.ok(excerpt, "The pending owner review must cite exact evidence");
    return { ref: excerpt[0], quote };
  });
  const envelope: EditorialEnvelope = {
    evidenceRevision: packet.evidenceRevision, investmentLegalReview: packet.investmentLegalReview,
    citations: { eligibility: duties, classification: duties, geography: [], legal: [] },
    proposal: {
      contractVersion: ACD_V2_CONTRACT_VERSION, taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
      opportunityId: packet.opportunityId, sourceRevision: packet.sourceRevision, evidence: packet.evidence,
      result: { kind: "mapped", classification: { ...classification, proposedBy: packet.producerActorId } },
      scopeRecommendation: "in-scope",
      scopeReason: `Agent A’s exact-identity handoff for owner review. Original proposer ${classification.proposedBy} on ${classification.proposedAt}.`,
      createdAt: new Date().toISOString(), producer: { actorId: packet.producerActorId },
    },
  };
  const key = "local-ifc-for-you-review/1";
  const proposal = await intake.submit(envelope, key);
  assert.equal(proposal.disposition, "created");
  assert.deepEqual(await intake.submit(envelope, key), { ...proposal, disposition: "already-exists" });
  return { caseId, proposalId: proposal.proposalId };
}

async function stageEditorialRehearsal(db: ReturnType<typeof localPool>, producer: ReturnType<typeof localPool>, legal: boolean) {
  const { caseId } = await recordDiscovery(db, {
    sourceId: "local-editorial-rehearsal", sourceKey: "private-credit-1", captureKey: "initial", previousRevisionId: null,
    title: "Synthetic editorial rehearsal", company: "Synthetic Employer", country: "Kenya", locationDisplay: "Nairobi, Kenya",
    sourceUrl: "https://example.invalid/editorial-rehearsal", applyUrl: "https://example.invalid/editorial-rehearsal/apply",
    availability: "available", investmentLegalReview: legal,
    evidence: { summary: "Disposable private credit role", aboutRole: "This is a test case.",
      responsibilities: [legal ? "Review investment agreements and document legal risks." : "Underwrite loans for small businesses in Kenya."],
      requirements: [legal ? "Investment law experience" : "Credit assessment experience"] },
  });
  const intake = editorialIntake(producer);
  const packet = await intake.input(caseId);
  assert.ok(packet && packet.excerpts["duty:1"]);
  const quote = [{ ref: "duty:1", quote: packet.excerpts["duty:1"] }];
  const createdAt = new Date().toISOString();
  const result = await intake.submit({
    evidenceRevision: packet.evidenceRevision, investmentLegalReview: legal,
    citations: { classification: quote, eligibility: quote, geography: [], legal: legal ? quote : [] },
    proposal: { contractVersion: ACD_V2_CONTRACT_VERSION, taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
      opportunityId: packet.opportunityId, sourceRevision: packet.sourceRevision, evidence: packet.evidence,
      scopeRecommendation: "in-scope", scopeReason: "Synthetic evidence for the disposable review journey.",
      producer: { actorId: packet.producerActorId }, createdAt,
      result: { kind: "mapped", classification: { status: "proposed", areaId: "private-markets", subcategoryId: "private-credit",
        jobFunction: legal ? "Investment Legal" : "Investment",
        rationale: legal ? "The fixture describes legal review of credit agreements." : "The fixture describes direct credit underwriting.",
        sourceUrl: packet.sourceUrl,
        interestTags: [], proposedBy: packet.producerActorId, proposedAt: createdAt, method: "human" } },
    },
  }, "local-synthetic-review/1");
  assert.equal(result.disposition, "created");
  return caseId;
}

async function localChromium() {
  const { chromium } = require(process.env.ACD_LOCAL_PLAYWRIGHT ?? "playwright");
  return chromium.launch({ executablePath: process.env.ACD_LOCAL_CHROMIUM ?? "/usr/bin/chromium",
    headless: true, args: ["--disable-background-networking", "--no-proxy-server"] });
}

const sameOriginOnly = (origin: string) => (route: { request(): { url(): string }; continue(): Promise<void>; abort(): Promise<void> }) =>
  new URL(route.request().url()).origin === origin ? route.continue() : route.abort();

async function browserSmoke(origin: string, job: Opportunity, matches: readonly Opportunity[], approved: SourceSnapshot,
  grants: BrowserGrants, editorToken: string, rehearsalCaseId: string) {
  const params = new URLSearchParams({ country: job.country!, q: job.title });
  const browser = await localChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/*", sameOriginOnly(origin));
    await page.goto(origin + "/?" + params, { waitUntil: "domcontentloaded" });
    await page.waitForFunction((expected: string[]) => {
      const cards = [...document.querySelectorAll("article.compact-job")].map(card => card.id);
      return JSON.stringify(cards) === JSON.stringify(expected);
    }, matches.map(match => "job-" + match.slug), { timeout: 30_000 });
    const brand = page.getByRole("banner").getByRole("img", { name: "Africa Career Desk" });
    await brand.waitFor({ state: "visible" });
    assert.equal(await brand.getAttribute("src"), "/brand/logo-arch-light.svg");
    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    const records = new Map(approved.records.map(record => [record.id, record]));
    const providerDetails: Record<string, number> = {};
    const otherOpportunities = origin + "/other-opportunities/";
    for (const [board, path, section, cardAction] of [
      ["Programmes", "/programmes/", "programmes", "View programme"],
      ["Open Applications", "/open-applications/", "open-applications", "View details"],
    ] as const) {
      await navigation.getByRole("link", { name: "Other Opportunities", exact: true }).click();
      await page.waitForURL(otherOpportunities);
      await page.getByRole("heading", { level: 1, name: "Other Opportunities" }).waitFor({ state: "visible" });
      const items = approved.boards[board].map(id => records.get(id)!);
      const routes = items.map(item => `${path}${item.slug}/`);
      const cards = page.getByRole("main").getByRole("link", { name: cardAction, exact: true });
      const cardRoutes: string[] = await cards.evaluateAll((links: HTMLAnchorElement[]) =>
        links.map(link => link.getAttribute("href") ?? ""));
      assert.deepEqual(cardRoutes, routes, `Card routes or order changed on ${board}`);
      assert.ok(items.length > 0);
      await cards.first().click();
      await page.waitForURL(origin + routes[0]);
      for (const [index, item] of items.entries()) {
        if (index > 0) assert.equal((await page.goto(origin + routes[index], { waitUntil: "domcontentloaded" }))?.status(), 200);
        await page.getByRole("heading", { level: 1, name: board === "Programmes" ? item.title : item.company, exact: true }).waitFor({ state: "visible" });
        const link = page.getByRole("link", { name: item.applyButtonText, exact: true });
        if (item.status === "Active" && item.lifecycleStatus !== "closed") {
          await link.waitFor({ state: "visible" });
          assert.equal(await link.getAttribute("href"), item.applyUrl);
          assert.equal(await link.getAttribute("target"), "_blank");
        } else {
          assert.equal(await link.count(), 0);
        }
      }
      await page.getByRole("link", { name: `← Back to ${board}`, exact: true }).click();
      await page.waitForURL(otherOpportunities + "#" + section);
      providerDetails[board] = items.length;
    }
    await navigation.getByRole("link", { name: "For Employers" }).click();
    await page.waitForURL(origin + "/for-employers/");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".emp3-hero").getByRole("button", { name: "Submit a vacancy", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Get in touch" });
    await dialog.getByLabel("I'm interested in").selectOption("vacancy");
    await dialog.getByLabel("Company name").fill("Synthetic Employer");
    assert.equal(await dialog.getByLabel("Contact name").count(), 0);
    await dialog.getByLabel("Work email").fill("employer@example.invalid");
    await dialog.getByLabel("Official vacancy link").fill("https://example.invalid/official-vacancy");
    await dialog.getByLabel("Additional information (optional)").fill("Disposable browser test.");
    const submitted = page.waitForResponse((response: { url(): string; request(): { method(): string } }) =>
      response.url() === origin + "/api/acd-local/employer-enquiries/" && response.request().method() === "POST");
    await dialog.getByRole("button", { name: "Submit vacancy" }).click();
    const response = await submitted;
    assert.equal(response.status(), 200);
    const receipt = await response.json() as { receipt: string };
    assert.deepEqual(Object.keys(receipt), ["receipt"]);
    assert.match(receipt.receipt, /^[\da-f-]{36}$/i);
    await page.getByRole("dialog", { name: "Thank you for your submission." }).getByRole("status")
      .getByText("We have received your vacancy", { exact: false }).waitFor();
    const enquiry = response.request().postDataJSON() as EmployerSubmission;

    const editorialPath = origin + "/editorial/?case=" + reviewOpportunity;
    assert.equal((await page.goto(editorialPath, { waitUntil: "domcontentloaded" }))?.status(), 404);
    const cookie = { name: "acd_local_session", url: origin, httpOnly: true, sameSite: "Strict" } as const;
    const candidate = await browser.newContext();
    await candidate.addCookies([{ ...cookie, value: grants.alice }]);
    assert.equal((await candidate.request.get(editorialPath)).status(), 404);
    const editor = await browser.newContext();
    await editor.addCookies([{ ...cookie, value: grants.editor }]);
    const editorialPage = await editor.newPage();
    await editorialPage.route("**/*", sameOriginOnly(origin));
    assert.equal((await editorialPage.goto(editorialPath, { waitUntil: "domcontentloaded" }))?.status(), 200);
    await editorialPage.getByRole("heading", { name: "Editorial workspace" }).waitFor();
    await editorialPage.getByText("Development Finance / Investment & Lending / Investment", { exact: true }).waitFor();
    await editorialPage.getByText("No recorded decisions.", { exact: true }).waitFor();
    const html = await editorialPage.content();
    assert.ok(!html.includes(editorToken) && !html.includes(grants.editor));
    assert.equal((await editor.request.get(origin + "/api/acd-local/editorial/queue/")).status(), 401);

    const rehearsalPath = origin + "/editorial/?case=" + encodeURIComponent(rehearsalCaseId);
    const reviewUrl = origin + "/editorial/review/";
    const stale = await editor.newPage();
    await stale.route("**/*", sameOriginOnly(origin));
    assert.equal((await stale.goto(rehearsalPath, { waitUntil: "domcontentloaded" }))?.status(), 200);
    assert.equal((await editorialPage.goto(rehearsalPath, { waitUntil: "domcontentloaded" }))?.status(), 200);
    const reason = "Confirm the current duties before proceeding with the synthetic rehearsal.";
    for (const tab of [editorialPage, stale]) {
      await tab.getByRole("heading", { name: "Synthetic editorial rehearsal" }).waitFor();
      await tab.getByText("Publication requires separate approval.", { exact: true }).waitFor();
      await tab.getByLabel("Decision", { exact: true }).selectOption("request-evidence");
      await tab.getByLabel("Eligibility", { exact: true }).selectOption("needs-review");
      await tab.getByLabel("Reason", { exact: true }).fill(reason);
    }
    const isReview = (response: { url(): string; request(): { method(): string } }) =>
      response.url() === reviewUrl && response.request().method() === "POST";
    const created = editorialPage.waitForResponse(isReview);
    await editorialPage.getByRole("button", { name: "Record decision" }).click();
    const submission = await created;
    assert.equal(submission.status(), 201);
    const command = submission.request().postDataJSON() as EditorialReviewCommand;
    assert.equal(command.caseId, rehearsalCaseId);
    assert.equal(command.previousDecisionId, null);
    const headers = { Origin: origin, "Idempotency-Key": submission.request().headers()["idempotency-key"] };
    const retry = await editor.request.post(reviewUrl, { data: command, headers });
    assert.equal(retry.status(), 200);
    const retryReceipt = await retry.json() as { decisionId: string };
    assert.deepEqual(Object.keys(retryReceipt), ["decisionId"]);
    const { decisionId } = retryReceipt;
    assert.match(decisionId, /^[\da-f-]{36}$/i);
    const forbidden = await Promise.all([page.request, candidate.request].map(async request =>
      (await request.post(reviewUrl, { data: command, headers: { ...headers, "Idempotency-Key": randomUUID() } })).status()));
    assert.deepEqual(forbidden, [404, 404]);
    assert.equal((await editor.request.post(reviewUrl, { data: command, headers: { "Idempotency-Key": randomUUID() } })).status(), 403);

    const collided = stale.waitForResponse(isReview);
    await stale.getByRole("button", { name: "Record decision" }).click();
    assert.equal((await collided).status(), 409);
    await stale.getByRole("button", { name: "Reload case" }).waitFor();
    await stale.getByRole("button", { name: "Reload case" }).click();
    await stale.getByText("request evidence · needs review", { exact: true }).waitFor();
    const outdated = await editor.request.post(reviewUrl, { data: { ...command, previousDecisionId: decisionId,
      sourceRevision: "classification-v1:" + "0".repeat(64) }, headers: { ...headers, "Idempotency-Key": randomUUID() } });
    assert.equal(outdated.status(), 409);
    assert.deepEqual(await outdated.json(), { error: "refresh-case" });

    const detail = await fetch(origin + "/jobs/" + job.slug + "/");
    assert.equal(detail.status, 200);
    assert.ok((await detail.text()).replaceAll("&amp;", "&").includes(job.applyUrl), "The approved Apply URL was absent");
    return { board: { filteredCards: matches.length, detailApplyUnchanged: true, providerDetails,
      approvedArchHeader: true }, editorial: { decisionId, reason }, employer: { enquiry, receipt } };
  } finally { await browser.close(); }
}

async function candidateBrowserSmoke(origin: string, liveJob: Opportunity, synthetic: Opportunity, grants: BrowserGrants,
  selectMatch: () => Promise<{ snapshotId: string; candidateId: string }>) {
  const browser = await localChromium();
  try {
    const profile = origin + "/account/profile/";
    const preferences = origin + "/onboarding/preferences/";
    const aboutYou = origin + "/onboarding/about-you/";
    const myJobs = origin + "/account/my-jobs/";
    const forYou = origin + "/account/for-you/";
    const jobsHome = origin + "/";
    const session = origin + "/account/session/";
    const start = origin + "/account/start/";
    const preferenceAction = origin + "/account/action/preferences/";
    const profileAction = origin + "/account/action/profile/";
    const signOut = origin + "/account/action/sign-out/";
    const jobsAction = origin + "/account/action/my-jobs/";
    const detail = origin + "/jobs/" + liveJob.slug + "/";
    const cookie = { name: "acd_local_session", url: origin, httpOnly: true, sameSite: "Strict" } as const;
    const context = async (role?: keyof BrowserGrants) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await ctx.route("**/*", sameOriginOnly(origin));
      if (role) await ctx.addCookies([{ ...cookie, value: grants[role] }]);
      return ctx;
    };
    const [guest, editor, alice, bob] = await Promise.all([context(), context("editor"), context("alice"), context("bob")]);
    const denied = await Promise.all([guest, editor].map(async ctx => {
      const page = await ctx.request.get(profile);
      const prefs = { careerInterests: ["private-markets"], countries: ["Kenya"], experience: ["Analyst"], alerts: "off" };
      const requests = [[preferenceAction, prefs], [profileAction, profileFixture], [signOut, {}],
        [origin + "/account/action/match-count/", prefs], [jobsAction,
        { opportunityId: liveJob.id, state: { saved: true, applied: false, archived: false }, requestKey: randomUUID() }],
        [session, {}]] as const;
      const writes = await Promise.all(requests.map(([url, data]) => ctx.request.post(url, { headers: { Origin: origin }, data })));
      return [page.status(), ...writes.map(response => response.status())];
    }));
    assert.deepEqual(denied, [Array(7).fill(404), Array(7).fill(404)]);
    const guestPage = await guest.newPage();
    const guestSession = guestPage.waitForResponse((response: { url(): string; request(): { method(): string } }) =>
      response.url() === session && response.request().method() === "GET");
    assert.equal((await guestPage.goto(detail, { waitUntil: "domcontentloaded" }))?.status(), 200);
    assert.deepEqual(await (await guestSession).json(), { state: "guest" });
    const guestApply = guestPage.getByRole("link", { name: liveJob.applyButtonText, exact: true });
    await guestApply.waitFor({ state: "visible" });
    assert.equal(await guestApply.getAttribute("href"), liveJob.applyUrl);
    assert.equal(await guestApply.getAttribute("target"), "_blank");
    assert.equal(await guestPage.getByRole("button", { name: "Save role", exact: true }).count(), 0);
    const guestMenu = guestPage.getByRole("button", { name: "Open menu", exact: true });
    await guestMenu.press("Enter");
    const guestNavigation = guestPage.locator("#mobile-navigation");
    await guestNavigation.getByRole("link", { name: "For Employers", exact: true }).waitFor();
    await guestNavigation.getByRole("link", { name: "Sign up", exact: true }).click();
    await guestPage.waitForURL(start + "?mode=signup");
    await guestPage.getByRole("button", { name: "Continue with test identity" }).click();
    await guestPage.getByRole("alert").getByText("This browser has no active candidate test identity.").waitFor();
    assert.equal((await guest.cookies()).some((cookie: { name: string }) => cookie.name === "acd_local_session"), false);

    const startSession = async (tab: typeof guestPage, href: string, destination: string) => {
      assert.equal((await tab.goto(href, { waitUntil: "networkidle" }))?.status(), 200);
      const opened = tab.waitForResponse((response: { url(): string; request(): { method(): string } }) =>
        response.url() === session && response.request().method() === "POST");
      await tab.getByRole("button", { name: "Continue with test identity" }).click();
      const result = await opened;
      assert.equal(result.status(), 200);
      assert.deepEqual(await result.json(), { next: new URL(destination).pathname });
      await tab.waitForURL(destination);
    };
    const openCountryPicker = async (tab: typeof guestPage) => {
      const picker = tab.getByRole("group", { name: "Preferred countries", exact: true }).locator("details");
      const toggle = picker.locator("summary");
      await toggle.waitFor();
      if (await picker.getAttribute("open") === null) await toggle.click();
    };

    const page = await alice.newPage();
    await startSession(page, start + "?mode=signup", preferences);
    await page.getByRole("heading", { name: "Set your job preferences" }).waitFor();
    const preferencesTab = page.getByRole("tab", { name: "Job preferences" });
    const personalTab = page.getByRole("tab", { name: "Personal information" });
    assert.equal(await preferencesTab.count(), 0);
    await page.getByRole("checkbox", { name: "Private Markets", exact: true }).check();
    await openCountryPicker(page);
    await page.getByLabel("Search countries").fill("Kenya");
    await page.getByRole("checkbox", { name: "Kenya", exact: true }).check();
    await page.getByRole("checkbox", { name: "Analyst", exact: true }).check();
    await page.getByRole("radio", { name: "Daily", exact: true }).check();
    const draftCount = page.waitForResponse((response: { url(): string; request(): { method(): string } }) =>
      response.url() === origin + "/account/action/match-count/" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Check matches" }).click();
    assert.equal((await draftCount).status(), 200);
    await page.getByText("0 live roles match these choices.", { exact: true }).waitFor();
    assert.equal((await alice.request.get(myJobs)).status(), 200);
    const unregistered = await alice.request.get(jobsAction + "?id=" + encodeURIComponent(liveJob.id));
    assert.equal(unregistered.status(), 404);
    const savePreferences = async (destination = jobsHome, button = "Save preferences") => {
      const saved = page.waitForResponse((response: { url(): string; request(): { method(): string } }) =>
        response.url() === preferenceAction && response.request().method() === "POST");
      await page.getByRole("button", { name: button, exact: true }).click();
      assert.equal((await saved).status(), 200);
      await page.waitForURL(destination);
    };
    await savePreferences(aboutYou, "Continue");
    await page.getByRole("heading", { name: "Tell us about yourself" }).waitFor();
    await page.getByLabel("Current position").fill(onboardingProfile.position);
    const onboardingSave = page.waitForResponse((response: { url(): string; request(): { method(): string } }) =>
      response.url() === origin + "/account/action/onboarding-complete/" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Finish setup", exact: true }).click();
    const onboardingResponse = await onboardingSave;
    assert.equal(onboardingResponse.status(), 200);
    assert.deepEqual((await onboardingResponse.json()).profile, onboardingProfile);
    await page.waitForURL(jobsHome);
    await page.getByRole("tab", { name: /^For You/, selected: true }).waitFor();
    await page.goto(profile);
    await page.waitForURL(profile);
    await openCountryPicker(page);
    await page.getByRole("checkbox", { name: "Kenya", exact: true }).waitFor();
    assert.ok(await page.getByRole("checkbox", { name: "Kenya", exact: true }).isChecked());
    await page.getByLabel("Search countries").fill("Comoros");
    await page.getByRole("checkbox", { name: "Comoros", exact: true }).check();
    await preferencesTab.press("ArrowLeft");
    await page.getByRole("tab", { name: "Personal information", selected: true }).waitFor();
    assert.equal(await page.getByLabel("Current position").inputValue(), onboardingProfile.position);
    await page.getByLabel("Current employer").fill(profileFixture.currentEmployer);
    await page.getByLabel("Current position").fill(profileFixture.position);
    await page.getByLabel("University or business school").fill(profileFixture.university);
    await page.getByLabel("Graduation year").fill(String(profileFixture.graduationYear));
    await personalTab.press("ArrowRight");
    assert.ok(await page.getByRole("checkbox", { name: "Comoros", exact: true }).isChecked());
    await preferencesTab.press("ArrowLeft");
    assert.equal(await page.getByLabel("Current employer").inputValue(), profileFixture.currentEmployer);
    const savedProfile = page.waitForResponse((response: { url(): string; request(): { method(): string } }) =>
      response.url() === profileAction && response.request().method() === "POST");
    await page.getByRole("button", { name: "Save personal information" }).click();
    const profileResponse = await savedProfile;
    assert.equal(profileResponse.status(), 200);
    const persistedProfile = await profileResponse.json();
    assert.deepEqual(persistedProfile.profile, profileFixture);
    assert.deepEqual(persistedProfile.preferences.countries, ["Kenya"]);
    await page.getByText("Personal information saved.", { exact: true }).waitFor();
    await personalTab.press("ArrowRight");
    await savePreferences();
    assert.equal((await page.goto(profile + "?tab=personal", { waitUntil: "networkidle" }))?.status(), 200);
    assert.equal(await page.getByLabel("Current employer").inputValue(), profileFixture.currentEmployer);
    assert.equal(await page.getByLabel("Current position").inputValue(), profileFixture.position);
    assert.equal(await page.getByLabel("Graduation year").inputValue(), String(profileFixture.graduationYear));
    await personalTab.press("ArrowRight");
    await openCountryPicker(page);
    await page.getByLabel("Search countries").fill("Comoros");
    assert.ok(await page.getByRole("checkbox", { name: "Comoros", exact: true }).isChecked());

    const secondAlice = await context("alice");
    const parallel = await Promise.all([
      alice.request.post(profileAction, { headers: { Origin: origin }, data: concurrentProfile }),
      secondAlice.request.post(preferenceAction, { headers: { Origin: origin }, data: concurrentPreferences }),
    ]);
    assert.deepEqual(parallel.map(response => response.status()), [200, 200]);

    assert.equal((await page.goto(detail, { waitUntil: "domcontentloaded" }))?.status(), 200);
    await page.getByRole("button", { name: "Save role", exact: true }).click();
    await page.getByRole("button", { name: "Unsave role", exact: true }).waitFor();
    await page.getByRole("link", { name: "My Jobs", exact: true }).click();
    await page.waitForURL(myJobs);
    const row = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: liveJob.title, exact: true }) });
    await row.getByRole("link", { name: "Apply", exact: true }).waitFor();
    assert.equal((await page.reload({ waitUntil: "networkidle" }))?.status(), 200);
    await page.getByRole("button", { name: "Saved (1)", exact: true }).waitFor();
    await row.getByRole("link", { name: "Apply", exact: true }).waitFor();
    assert.equal(await row.getByRole("link", { name: "Apply", exact: true }).getAttribute("href"), liveJob.applyUrl);
    await row.getByRole("button", { name: "Mark as applied" }).click();
    await page.getByRole("button", { name: "Applied (1)", exact: true }).click();
    await row.getByRole("button", { name: "Archive", exact: true }).click();
    await page.getByRole("button", { name: "Archived (1)", exact: true }).click();
    await row.getByRole("button", { name: "Restore", exact: true }).waitFor();
    await page.getByRole("status").getByRole("button", { name: "Undo", exact: true }).click();
    await page.getByRole("button", { name: "Applied (1)", exact: true }).click();
    await row.getByRole("button", { name: "Archive", exact: true }).click();
    await page.getByRole("button", { name: "Archived (1)", exact: true }).click();
    await row.getByRole("link", { name: liveJob.title, exact: true }).waitFor();

    const other = await bob.newPage();
    await startSession(other, start + "?mode=signup", preferences);
    await other.getByRole("checkbox", { name: "Development Finance", exact: true }).check();
    await openCountryPicker(other);
    await other.getByLabel("Search countries").fill("Kenya");
    await other.getByRole("checkbox", { name: "Kenya", exact: true }).check();
    await other.getByRole("checkbox", { name: "Associate", exact: true }).check();
    await other.getByRole("radio", { name: "No email alerts", exact: true }).check();
    await other.getByRole("button", { name: "Continue", exact: true }).click();
    await other.waitForURL(aboutYou);
    await other.getByRole("button", { name: "Skip for now", exact: true }).click();
    await other.waitForURL(jobsHome);
    await startSession(other, start, forYou);
    await other.getByRole("button", { name: "Open menu", exact: true }).press("Enter");
    assert.equal(await other.getByRole("button", { name: "Close menu", exact: true }).getAttribute("aria-expanded"), "true");
    const mobileNav = other.locator("#mobile-navigation");
    for (const name of ["My Jobs", "My Profile", "Account Settings"]) {
      await mobileNav.getByRole("link", { name, exact: true }).waitFor({ state: "visible" });
    }
    assert.equal(await mobileNav.getByRole("link", { name: "For Employers", exact: true }).count(), 0);
    await mobileNav.getByRole("link", { name: "My Jobs", exact: true }).click();
    await other.waitForURL(myJobs);
    await mobileNav.waitFor({ state: "hidden" });
    const accountNavigation = other.getByRole("navigation", { name: "Candidate account" });
    assert.deepEqual(await accountNavigation.getByRole("link").allTextContents(), ["My Jobs", "My Profile", "Account Settings"]);
    await other.getByText("No saved roles yet.", { exact: true }).waitFor();
    await other.getByRole("button", { name: "Archived (0)", exact: true }).click();
    await other.getByText("No archived roles yet.", { exact: true }).waitFor();
    assert.equal(await other.getByRole("link", { name: liveJob.title, exact: true }).count(), 0);

    const temporary = await selectMatch();
    assert.equal((await page.goto(forYou, { waitUntil: "domcontentloaded" }))?.status(), 200);
    await page.getByRole("link", { name: synthetic.title, exact: true }).waitFor();
    assert.equal((await other.goto(forYou, { waitUntil: "domcontentloaded" }))?.status(), 200);
    await other.getByText("No live roles match your preferences yet.", { exact: true }).waitFor();
    assert.equal((await page.goto(origin + "/account/settings/", { waitUntil: "networkidle" }))?.status(), 200);
    const logout = page.waitForResponse((response: { url(): string; request(): { method(): string } }) =>
      response.url() === signOut && response.request().method() === "POST");
    await page.getByRole("button", { name: "Log out" }).click();
    assert.equal((await logout).status(), 303);
    await page.waitForURL(origin + "/");
    assert.equal((await alice.request.get(profile)).status(), 404);
    assert.equal((await alice.request.post(profileAction, { headers: { Origin: origin }, data: profileFixture })).status(), 404);
    assert.equal((await bob.request.get(profile)).status(), 200);
    return temporary;
  } finally { await browser.close(); }
}

async function main() {
  const args = process.argv.slice(2);
  const serving = args[0] === "--serve";
  assert.ok(serving ? args.length === 2 || args.length === 3 : args.length === 1,
    "Usage: local-release.ts <retained-replay> or local-release.ts --serve <session-file> [retained-replay]");
  const sessionPath = serving ? resolve(args[1]) : undefined;
  if (sessionPath) {
    const directory = await stat(dirname(sessionPath));
    assert.ok(directory.isDirectory() && (directory.mode & 0o077) === 0 && directory.uid === process.getuid?.(),
      "The session file needs an operator-owned private directory");
  }
  const path = serving ? args[2] : args[0];
  let bundle: Replay | undefined;
  if (path) {
    const file = await stat(path);
    assert.ok(file.isFile() && (file.mode & 0o077) === 0, "Supply an operator-only retained replay JSON file");
    bundle = JSON.parse(await readFile(path, "utf8")) as Replay;
  }
  const head = git("rev-parse", "HEAD");
  const approved = await captureRepositorySnapshot();
  git("diff", "--exit-code", mainPin, head, "--", "src/data/", ":(exclude)src/data/career-classification-proposals.json",
    ":(exclude)src/data/career-classification-review.json", ":(exclude)src/data/career-taxonomy.ts", ":(exclude)src/data/job-functions.ts");
  const source = { ...approved, sourceCommit: mainPin };
  const jobs = new Map(approved.records.map(job => [job.id, job]));
  const currentBoard = approved.boards.Jobs.map(id => jobs.get(id)!);
  const latest = currentBoard.find(job => job.id === "DRAFT-e3d55971811c" && job.country && visibleOnBoard(job, approved.projectionDate));
  assert.ok(latest, "A current approved job from the pinned release is required for this demo");
  const db = localPool();
  const logins: Awaited<ReturnType<typeof restrictedLogin>>[] = [];
  const servers: Server[] = [];
  let site: ChildProcess | undefined;
  let sessionDirectory: string | undefined;
  let writtenSession: string | undefined;
  let writtenOutbox: string | undefined;
  let outbox: FileHandle | undefined;
  let ownsAuthSchema = false;
  const shutdown = new AbortController();
  const abort = () => shutdown.abort();
  process.on("SIGINT", abort);
  process.on("SIGTERM", abort);
  try {
    assert.equal((await db.query("SELECT to_regnamespace('acd') AS existing")).rows[0].existing, null,
      "The release runner requires a fresh disposable database");
    await migrate(db);
    const login = async (role: RestrictedRole, actor?: string) => {
      const connection = await restrictedLogin(db, role, actor);
      logins.push(connection);
      return connection.pool;
    };
    const reader = await login("acd_phase1_reader");
    const editor = await login("acd_phase3_editor", "local-release-test-editor");
    const candidate = await login("acd_candidate_service");
    const employerIntake = await login("acd_employer_intake");
    const intakeSetup = await readFile(new URL("./local-employer-intake.sql", import.meta.url), "utf8");
    await transaction(db, connection => connection.query(intakeSetup));
    const stage = async (snapshot: SourceSnapshot, parent: string | null, withdrawMissing: Record<string, string> = {}) => {
      const staged = await syncSnapshot(db, snapshot, parent, { withdrawMissing, reopen: {} });
      const report = await reconcileSnapshot(db, staged.id, snapshot);
      assert.equal(report.ok, true, "Catalogue failed reconciliation");
      await selectActiveSnapshot(db, staged.id);
      return staged.id;
    };
    const selected = await stage(source, null);
    const producer = await login("acd_phase1_proposer", "local-release-offline-producer");
    const pendingMapping = await stageForYouReview(producer, jobs.get(reviewOpportunity));
    const discovery = bundle && await replayDiscovery(db, producer, bundle);
    const rehearsalCaseId = await stageEditorialRehearsal(db, producer, serving);
    assert.equal((await db.query("SELECT snapshot_id FROM acd.public_snapshot")).rows[0].snapshot_id, selected);
    console.log(discovery ? "Reconciled approved catalogue and replayed the bounded retained discovery input" : "Reconciled approved catalogue");
    if (serving) {
      const mappingReviewer = await login("acd_phase3_editor", "local-mapping-review-replay");
      const mappingReview = await reviewLocalTestMappings(source, producer, mappingReviewer);
      if (mappingReview.mapped.length) await stage(mappingReview.snapshot, selected);
      console.log(`Isolated test catalogue mappings applied ${mappingReview.mapped.length}, held ${mappingReview.held.length}`);
    }
    if (shutdown.signal.aborted) return;

    const reservation = createServer();
    const sitePort = await listen(reservation);
    await close(reservation);
    const origin = "http://127.0.0.1:" + sitePort;
    const tokens = { alice: randomBytes(32).toString("base64url"), bob: randomBytes(32).toString("base64url"),
      editor: randomBytes(32).toString("base64url") };
    const browserGrants = { alice: randomBytes(32).toString("base64url"), bob: randomBytes(32).toString("base64url"),
      editor: randomBytes(32).toString("base64url") };
    const identityKey = randomBytes(32);
    let auth: Awaited<ReturnType<typeof createLocalCandidateAuth>> | undefined;
    if (sessionPath) {
      const mail = outbox = await open(sessionPath + ".outbox.jsonl", "ax", 0o600);
      writtenOutbox = sessionPath + ".outbox.jsonl";
      await db.query(`
        CREATE ROLE acd_local_authenticator NOLOGIN;
        CREATE SCHEMA acd_local_auth AUTHORIZATION acd_local_authenticator;
      `);
      ownsAuthSchema = true;
      auth = await createLocalCandidateAuth({ origin, identityKey, authDatabase: await login("acd_local_authenticator"),
        candidateDatabase: candidate, async deliver(message) { await mail.appendFile(JSON.stringify(message) + "\n"); },
      });
    }
    const harness = createLocalReleaseServer({ siteOrigin: origin, reader, candidate, employerIntake,
      auth, identityKey, fixtures: auth ? [] : (["alice", "bob"] as const).map(subject => ({
        token: tokens[subject],
        identity: { issuer: "local-release-fixture", subject, authenticatedAt: new Date(),
          verifiedEmail: subject + "@example.invalid" },
      })),
    });
    const editorial = createEditorialServer(editorAuthentication([{ tokenHash: hashEditorToken(tokens.editor), pool: editor }]));
    servers.push(harness, editorial);
    const [localPort, editorialPort] = await Promise.all([listen(harness), listen(editorial)]);
    let authPath = sessionPath;
    if (!authPath) {
      sessionDirectory = await mkdtemp(join(tmpdir(), "acd-local-release-"));
      authPath = join(sessionDirectory, "session.json");
    }
    const file = await open(authPath, "wx", 0o600);
    writtenSession = authPath;
    try {
      await file.writeFile(JSON.stringify({ origin, editorToken: tokens.editor, rehearsalCaseId,
        ...(auth
          ? { candidateAuth: true, simulatedOutbox: writtenOutbox, browserGrants: { editor: browserGrants.editor } }
          : { candidateTokens: { alice: tokens.alice, bob: tokens.bob }, browserGrants }),
      }, null, 2) + "\n");
    } finally { await file.close(); }
    const childEnv = { ...process.env,
      NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_POSTHOG_KEY: "", VERCEL_ENV: "",
      ACD_LOCAL_RELEASE_CANDIDATE_PORT: String(localPort), ACD_LOCAL_RELEASE_EDITORIAL_PORT: String(editorialPort),
      ACD_LOCAL_RELEASE_SESSION_FILE: authPath, ACD_LOCAL_RELEASE_ORIGIN: origin,
    };
    for (const key of Object.keys(childEnv)) {
      if (key.startsWith("ACD_PHASE1_DATABASE_URL") || /(?:API_KEY|TOKEN)$/.test(key)) Reflect.deleteProperty(childEnv, key);
    }
    site = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(sitePort)],
      { env: childEnv, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let nextLog = "";
    for (const stream of [site.stdout, site.stderr]) stream?.on("data", chunk => { nextLog = (nextLog + String(chunk)).slice(-2000); });
    site.on("error", () => { /* The readiness check reports startup failures. */ });
    const api = (path: string, token?: string, method = "GET", body?: unknown, headers?: Record<string, string>) => {
      const url = new URL("/api/acd-local/" + path, origin);
      url.pathname = url.pathname.replace(/\/?$/, "/");
      return fetch(url, { method, headers: { ...headers, ...(token ? { authorization: "Bearer " + token } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    };
    const responseJson = async (response: Response) => {
      assert.equal(response.status, 200, "Unexpected HTTP result for " + new URL(response.url).pathname);
      return response.json();
    };
    let ready = false;
    for (let attempt = 0; attempt < 120 && site.exitCode === null && !shutdown.signal.aborted; attempt++) {
      try { ready = (await fetch(origin + "/", { signal: AbortSignal.timeout(3000) })).ok; } catch { /* Startup */ }
      if (ready) break;
      await delay(250);
    }
    if (shutdown.signal.aborted) return;
    assert.ok(ready, "The local Next.js site did not start\n" + nextLog);
    if (sessionPath) {
      console.log("ACD local release ready at " + origin + " with simulated email in the operator outbox");
      try {
        if (site.exitCode === null && site.signalCode === null && !shutdown.signal.aborted) {
          await once(site, "exit", { signal: shutdown.signal });
        }
      } catch (error) { if (!shutdown.signal.aborted) throw error; }
      if (!shutdown.signal.aborted) throw new Error("The local Next.js site exited\n" + nextLog);
      return;
    }
    assert.ok(discovery && bundle, "The integrated run requires a retained replay");
    const worker = postgresCandidateAlertWorker(await login("acd_candidate_alert_worker"));
    const enquiries = postgresEmployerQueue(await login("acd_employer_operator"), { closedRetentionDays: 90 });
    const matches = queryPublishedJobs(currentBoard, { sort: "curated", asOfDate: approved.projectionDate,
      search: latest.title, filters: { ...EMPTY_JOB_BOARD_FILTERS, country: [latest.country!] } });
    assert.ok(matches.some(match => match.id === latest.id) && matches.length <= 25);
    const browser = await browserSmoke(origin, latest, matches, approved, browserGrants, tokens.editor, rehearsalCaseId);
    assert.equal((await fetch(origin + "/api/acd-local/candidate/options/", {
      headers: { origin: "https://example.invalid", authorization: "Bearer " + tokens.alice },
    })).status, 403);
    const filtered = await responseJson(await api("catalogue/jobs?" + new URLSearchParams({ country: latest.country!, q: latest.title })));
    assert.deepEqual(filtered.items.map((item: { opportunity: Opportunity }) => item.opportunity.id), matches.map(match => match.id));
    assert.equal(filtered.items.find((item: { opportunity: Opportunity }) => item.opportunity.id === latest.id).opportunity.applyUrl, latest.applyUrl);
    assert.equal((await api("editorial/queue")).status, 401);
    assert.equal((await api("editorial/queue", tokens.alice)).status, 401);
    const pendingPath = "editorial/cases/" + encodeURIComponent(pendingMapping.caseId);
    const pendingCase = await responseJson(await api(pendingPath, tokens.editor)) as { item: EditorialCase };
    assert.equal(pendingCase.item.current?.review_status, "awaiting-review");
    assert.equal(pendingCase.item.decisions.length, 0);
    assert.equal(pendingCase.item.proposals.find(row => row.id === pendingMapping.proposalId)?.envelope.proposal.result.kind, "mapped");
    const queue = await responseJson(await api("editorial/queue?after=discovery%3A", tokens.editor));
    assert.ok(discovery.caseIds.every(id => queue.items.some((item: { id: string }) => item.id === id)));
    const rehearsalPath = "editorial/cases/" + encodeURIComponent(rehearsalCaseId);
    const after = await responseJson(await api(rehearsalPath, tokens.editor)) as { item: EditorialCase };
    assert.equal(after.item.current?.review_status, "on-hold");
    assert.equal(after.item.current?.publication_readiness, "on-hold");
    assert.equal(after.item.decisions.length, 1);
    const [decision] = after.item.decisions;
    assert.equal(decision.id, browser.editorial.decisionId);
    assert.equal(decision.request.reason, browser.editorial.reason);
    assert.equal(decision.actor_id, "local-release-test-editor");
    assert.deepEqual((await dailyShadowReport(db, bundle.day, discovery.reportAt)).proposedMorningBatch, []);
    assert.equal((await db.query("SELECT snapshot_id FROM acd.public_snapshot")).rows[0].snapshot_id, selected);
    assert.equal((await db.query("SELECT 1 FROM acd.public_jobs WHERE opportunity_id = $1", [rehearsalCaseId])).rowCount, 0);

    assert.equal((await api("candidate/settings")).status, 401);
    assert.equal((await api("candidate/settings", tokens.alice)).status, 404);

    // Positive integration control. This explicit synthetic opportunity exists only in a temporary selected snapshot.
    const demo: Opportunity = {
      id: "local-release-synthetic", slug: "local-release-synthetic", title: "Synthetic candidate control", company: "Fixture",
      companyInitials: "F", roleType: "Private Equity, VC & Private Credit", boardSection: "Jobs",
      country: "Kenya", locationDisplay: "Kenya", experienceBucket: "Analyst", status: "Active",
      publishedAt: approved.projectionDate, firstSeenAt: approved.projectionDate, lastChecked: approved.projectionDate,
      sourceType: "Official ATS", summary: "A synthetic early-career financing control",
      sourceUrl: "https://example.invalid/synthetic", applyUrl: "https://example.invalid/synthetic", applyButtonText: "Apply",
      careerClassification: { status: "approved", areaId: "private-markets", subcategoryId: "private-credit", jobFunction: "Investment",
        interestTags: [], rationale: "Synthetic matching fixture", sourceUrl: "https://example.invalid/synthetic",
        proposedBy: "local-fixture", proposedAt: new Date().toISOString(), method: "human",
        approvedBy: "local-fixture", approvedAt: new Date().toISOString() },
    };
    const { snapshotId: temporary, candidateId } = await candidateBrowserSmoke(origin, latest, demo, browserGrants, async () => {
      const candidate = await responseJson(await api("candidate/settings", tokens.alice));
      const other = await responseJson(await api("candidate/settings", tokens.bob));
      assert.notEqual(candidate.candidateId, other.candidateId);
      assert.deepEqual(candidate.preferences, concurrentPreferences);
      assert.deepEqual(candidate.profile, concurrentProfile);
      assert.deepEqual(other.profile, {});
      assert.deepEqual(await responseJson(await api("candidate/for-you", tokens.alice)), { snapshotId: selected, jobs: [] });
      assert.deepEqual(await responseJson(await api("candidate/for-you", tokens.bob)), { snapshotId: selected, jobs: [] });
      const myJobs = await responseJson(await api("candidate/my-jobs", tokens.alice));
      assert.equal(myJobs.length, 1);
      assert.equal(myJobs[0].opportunityId, latest.id);
      assert.equal(myJobs[0].archived && myJobs[0].applied && myJobs[0].saved, true);
      assert.equal(myJobs[0].opportunity.applyUrl, latest.applyUrl);
      assert.deepEqual(await responseJson(await api("candidate/my-jobs", tokens.bob)), []);
      const snapshotId = await stage({ ...approved, records: [...source.records, demo],
        boards: { ...source.boards, Jobs: [demo.id, ...source.boards.Jobs] } }, selected);
      return { snapshotId, candidateId: candidate.candidateId };
    });
    const withSynthetic = await responseJson(await api("candidate/for-you", tokens.alice));
    assert.deepEqual(withSynthetic.jobs.map((job: Opportunity) => job.id), [demo.id]);
    const key = randomUUID();
    const alert = await worker.simulate(candidateId, key);
    assert.equal(alert.status, "simulated");
    if (alert.status === "simulated") assert.deepEqual(alert.opportunityIds, [demo.id]);
    assert.equal((await worker.simulate(candidateId, key)).status, "already-simulated");
    const finalSelection = await stage(approved, temporary, { [demo.id]: "Remove the disposable synthetic alert control" });
    assert.deepEqual((await responseJson(await api("candidate/for-you", tokens.alice))).jobs, []);
    assert.deepEqual(await worker.simulate(candidateId, randomUUID()), { status: "no-matches" });
    assert.deepEqual(await responseJson(await api("employer-enquiries", undefined, "POST", browser.employer.enquiry)), browser.employer.receipt);
    const storedEnquiries = await enquiries.listOpen();
    assert.equal(storedEnquiries.length, 1);
    const [stored] = storedEnquiries;
    assert.equal(stored.receipt, browser.employer.receipt.receipt);
    assert.equal(stored.contactName, null);
    assert.equal(stored.vacancyLink, "https://example.invalid/official-vacancy");
    assert.equal(stored.message, "Disposable browser test.");
    const { observed, sourceChecks, failedSources, catalogueDuplicates, exactDuplicateReplays, offlineDecoderCalls, routing,
      publicationCandidates } = discovery;
    assert.equal((await db.query("SELECT snapshot_id FROM acd.public_snapshot")).rows[0].snapshot_id, finalSelection);
    console.log(JSON.stringify({ integratedCommit: head, approvedMain: mainPin, records: source.records.length,
      boards: Object.fromEntries(Object.entries(source.boards).map(([name, ids]) => [name, ids.length])), redirects: Object.keys(source.redirects).length,
      approvedStructuredJobs: source.boards.Jobs.filter(id => jobs.get(id)?.careerClassification?.status === "approved").length,
      site: browser.board, discovery: { observed, sourceChecks, failedSources, catalogueDuplicates, exactDuplicateReplays, offlineDecoderCalls,
        routing, publicationCandidates },
      editorial: { browserRoleGate: true, authenticatedQueueCases: discovery.caseIds.length, browserWrite: true,
        auditedHolds: 1, retryDeduplicated: true, staleTabAndSourceRejected: true },
      ownerReview: { catalogueOpportunityId: reviewOpportunity, proposalPending: true, projectedIntoForYou: false },
      candidate: { browserRoleGate: true, browserPreferences: true, browserSavedAppliedArchivedAndUndo: true,
        localEntryAndReturningLogin: true, onboardingProfileSaveAndSkip: true, mobileAccountNavigation: true,
        browserProfileAndKeyboardDrafts: true, parallelProfileAndPreferencesPreserved: true, browserLogout: true,
        savedStateSurvivedReload: true, baselineForYou: 0, browserSyntheticForYou: withSynthetic.jobs.length, otherAccountJobs: 0,
        simulatedAlertItems: 1, retryDeduplicated: true },
      employer: { browserReceipt: true, operatorQueueItems: 1, replayDeduplicated: true }, finalApprovedCatalogue: true }, null, 2));
  } finally {
    try {
      if (writtenSession) await unlink(writtenSession).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("Could not remove the expired local session file");
      });
      if (writtenOutbox) await unlink(writtenOutbox).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("Could not remove the expired simulated outbox");
      });
      if (sessionDirectory) await rmdir(sessionDirectory).catch(() => console.error("Could not remove the local session directory"));
      await stop(site);
      await Promise.all(servers.map(close));
      await outbox?.close();
      if (ownsAuthSchema) await db.query("DROP SCHEMA acd_local_auth CASCADE");
      for (const connection of logins.reverse()) await connection.close();
    } finally {
      process.off("SIGINT", abort);
      process.off("SIGTERM", abort);
      await db.end();
    }
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack ?? error.message : "Local release validation failed");
  process.exitCode = 1;
});
