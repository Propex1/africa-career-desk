import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { EMPTY_JOB_BOARD_FILTERS } from "../../../src/lib/job-board-state.ts";
import type { Opportunity } from "../../../src/types/index.ts";
import { captureCandidateDeletionJournal, recoverCandidateAccounts } from "./candidate-recovery.ts";
import { postgresCandidateAlertWorker, postgresCandidateService, type CandidateSettings,
  type VerifiedCandidateIdentity } from "./candidates.ts";
import { migrate, transaction } from "./database.ts";
import { postgresEmployerIntake, postgresEmployerQueue } from "./employer-enquiries.ts";
import { localPool } from "./local.ts";
import { reconcileSnapshot } from "./reconcile.ts";
import { selectActiveSnapshot, type SourceSnapshot } from "./snapshot.ts";
import { postgresOpportunityReader, queryPublishedJobs, readSelectedJobs } from "./storage.ts";
import { syncSnapshot } from "./sync.ts";
import { restrictedLogin, type RestrictedRole } from "./test-db.ts";

test("candidate and employer workflows in disposable PostgreSQL", async t => {
  const admin = localPool();
  const logins: Awaited<ReturnType<typeof restrictedLogin>>[] = [];
  const restore = process.env.ACD_CANDIDATE_RESTORE_TEST_URL ? localPool(process.env.ACD_CANDIDATE_RESTORE_TEST_URL) : undefined;
  const archiveDir = mkdtempSync(join(tmpdir(), "acd-candidate-"));
  const archive = join(archiveDir, "before-deletion.dump");
  t.after(async () => {
    try {
      for (const login of logins.reverse()) await login.close();
    } finally {
      await Promise.all([admin.end(), restore?.end()]);
      rmSync(archiveDir, { recursive: true, force: true });
    }
  });
  await migrate(admin);
  const login = async (role: RestrictedRole, target = admin) => {
    const connection = await restrictedLogin(target, role, undefined,
      target === restore ? process.env.ACD_CANDIDATE_RESTORE_TEST_URL : process.env.ACD_PHASE1_DATABASE_URL);
    logins.push(connection);
    return connection.pool;
  };
  const candidatePool = await login("acd_candidate_service");
  const workerPool = await login("acd_candidate_alert_worker");
  const readerPool = await login("acd_phase1_reader");
  const intakePool = await login("acd_employer_intake");
  const enquiryPool = await login("acd_employer_operator");
  const reader = postgresOpportunityReader(readerPool, randomBytes(32));
  const intake = postgresEmployerIntake(intakePool);
  const operator = postgresEmployerQueue(enquiryPool, { closedRetentionDays: 90 });
  const identityKey = randomBytes(32);
  let now = new Date();
  const initialDay = now.toISOString().slice(0, 10);
  const auth = { issuer: "synthetic-session-issuer", authenticatedAt: now, verifiedEmail: "candidate@example.invalid" };
  const alice = { ...auth, subject: "synthetic-candidate-a" };
  const bob = { ...auth, subject: "synthetic-candidate-b" };
  const service = (identity: VerifiedCandidateIdentity | null, pool = candidatePool) =>
    postgresCandidateService(pool, { resolveIdentity: async () => identity, identityKey, clock: () => now });
  const a = service(alice);
  const b = service(bob);
  const guest = service(null);
  const futureMarket = service({ ...auth, subject: "synthetic-future-market" });
  const prefs: CandidateSettings = {
    profile: { currentEmployer: "Synthetic Employer", university: "Synthetic University", graduationYear: 2020 },
    preferences: { careerInterests: ["private-markets", "development-finance"],
      countries: ["Kenya", "Morocco"], experience: ["Analyst", "Associate"], alerts: "daily" },
  };

  const { rows: [pointer] } = await admin.query<{ snapshot_id: string }>("SELECT snapshot_id FROM acd.reconciled_selection");
  let predecessor: string | null = pointer?.snapshot_id ?? null;
  const { rows: current } = await admin.query<{ payload: Opportunity }>(
    "SELECT payload FROM acd.opportunity_revisions WHERE snapshot_id=$1 ORDER BY ordinal", [predecessor],
  );
  const { rows: memberships } = await admin.query<{ section: Opportunity["boardSection"]; opportunity_id: string }>(
    "SELECT section, opportunity_id FROM acd.board_memberships WHERE snapshot_id=$1 ORDER BY section,ordinal", [predecessor],
  );
  const { rows: aliases } = await admin.query<{ original_slug: string; destination_slug: string }>(
    "SELECT original_slug,destination_slug FROM acd.url_aliases WHERE snapshot_id=$1", [predecessor],
  );
  const boards: SourceSnapshot["boards"] = {
    Jobs: memberships.filter(row => row.section === "Jobs").map(row => row.opportunity_id),
    Programmes: memberships.filter(row => row.section === "Programmes").map(row => row.opportunity_id),
    "Open Applications": memberships.filter(row => row.section === "Open Applications").map(row => row.opportunity_id),
  };
  const prefix = "candidate-test-" + randomUUID();
  const fixtureJob = (name: string, publishedAt = initialDay, fields: Partial<Opportunity> = {}): Opportunity => ({
    id: prefix + "-" + name, slug: prefix + "-" + name, title: "Synthetic " + name, company: "Synthetic Employer",
    companyInitials: "SE", roleType: "Private Equity, VC & Private Credit", boardSection: "Jobs",
    locationDisplay: "Nairobi, Kenya", country: "Kenya", experienceBucket: "Analyst", status: "Active",
    applyUrl: "https://example.invalid/apply/" + name, sourceUrl: "https://example.invalid/jobs/" + name,
    sourceType: "Official ATS", applyButtonText: "Apply", summary: "Synthetic description",
    lastChecked: initialDay, publishedAt, firstSeenAt: publishedAt,
    careerClassification: {
      areaId: "private-markets", subcategoryId: "private-credit", jobFunction: "Investment", interestTags: [],
      status: "approved", rationale: "Synthetic fixture approval", sourceUrl: "https://example.invalid/jobs/" + name,
      proposedBy: "fixture", proposedAt: now.toISOString(), approvedBy: "fixture", approvedAt: now.toISOString(), method: "human",
    },
    ...fields,
  });
  const original = fixtureJob("saved");
  const matching = fixtureJob("new-release");
  const late = fixtureJob("late-release");
  const missed = fixtureJob("missed-window");
  const withdrawn = fixtureJob("withdrawn");
  const expired = fixtureJob("expired", initialDay, { deadlineDate: initialDay });
  const ambiguous = fixtureJob("ambiguous-date", new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10));
  const wrongRegion = fixtureJob("other-country", initialDay, { country: "South Africa" });
  const wrongExperience = fixtureJob("other-experience", initialDay, { experienceBucket: "Leadership" });
  const unclassified = fixtureJob("unclassified", initialDay, { country: "Morocco", careerClassification: undefined });
  const multiCountry = fixtureJob("multi-country", initialDay, {
    country: "Nigeria / Egypt", locationDisplay: "Lagos, Nigeria or Cairo, Egypt",
    locations: [{ scope: "city", city: "Lagos", country: "Nigeria" }, { scope: "city", city: "Cairo", country: "Egypt" }],
  });
  const regionalMandate = fixtureJob("regional-mandate", initialDay, {
    country: undefined, locations: [{ scope: "region", region: "West Africa", countries: ["Nigeria"] }],
  });
  const staged = fixtureJob("staged-only");
  const extra = [original, wrongRegion, wrongExperience, unclassified, multiCountry, regionalMandate];
  async function project(records: Opportunity[], day: string, select: boolean) {
    const source: SourceSnapshot = {
      sourceCommit: randomBytes(20).toString("hex"), projectionDate: day,
      records: [...current.map(row => row.payload), ...records],
      boards: { ...boards, Jobs: [...records.filter(job => job.publicationStatus !== "removed").map(job => job.id), ...boards.Jobs] },
      redirects: Object.fromEntries(aliases.map(row => [row.original_slug, row.destination_slug])),
    };
    const snapshot = await syncSnapshot(admin, source, predecessor);
    if (select) {
      const report = await reconcileSnapshot(admin, snapshot.id, source);
      assert.equal(report.ok, true, JSON.stringify(report.discrepancies));
      await selectActiveSnapshot(admin, snapshot.id);
      predecessor = snapshot.id;
    }
    return snapshot.id;
  }
  const canonicalChoices = await futureMarket.preferenceOptions();
  assert.ok(canonicalChoices.countries.includes("Comoros") && canonicalChoices.countries.length === 54);
  const divergentPreferences = { ...prefs, profile: {}, preferences: { ...prefs.preferences, countries: ["Comoros"], alerts: "off" as const } };
  const futureMarketAccount = await futureMarket.register(divergentPreferences);
  await futureMarket.completeOnboarding({});
  if (!predecessor) await assert.rejects(futureMarket.forYou(), { code: "unavailable" });
  await project(extra, initialDay, true);
  await project([...extra, staged], initialDay, false);
  assert.deepEqual(await futureMarket.preferenceOptions(), canonicalChoices);
  assert.deepEqual((await futureMarket.forYou()).jobs, []);
  assert.deepEqual((await futureMarket.getSettings()).preferences, futureMarketAccount.preferences);
  const legacyCountries = ["Comoros", "Synthetic legacy label"];
  await admin.query("UPDATE acd.candidate_accounts SET countries=$2 WHERE id=$1", [futureMarketAccount.candidateId, legacyCountries]);
  assert.ok((await futureMarket.preferenceOptions()).countries.includes(legacyCountries[1]));
  assert.deepEqual((await futureMarket.updateSettings({ ...divergentPreferences, preferences: {
    ...divergentPreferences.preferences, countries: legacyCountries,
  } })).preferences.countries, legacyCountries);
  assert.equal((await admin.query("SELECT opportunity_id FROM acd.candidate_publication_events WHERE opportunity_id=$1", [staged.id])).rowCount, 0);
  let aliceId: string;
  let bobId: string;
  const ownJobs = { saved: true, applied: false, archived: false };
  await t.test("anonymous browsing stays public and preferences require an explicit private account", async () => {
    const context = { audience: "public" } as const;
    assert.equal((await reader.getById(original.id, context))?.opportunity.applyUrl, original.applyUrl);
    assert.equal((await reader.getById(staged.id, context)), null);
    assert.ok((await reader.list({ asOfDate: initialDay, filters: EMPTY_JOB_BOARD_FILTERS, search: original.title,
      sort: "curated", limit: 100 }, context)).items.some(item => item.opportunity.id === original.id));
    await assert.rejects(guest.getSettings(), { code: "unauthenticated" });
    await assert.rejects(a.getSettings(), { code: "not-found" });
    await assert.rejects(a.completeOnboarding({}), { code: "not-found" });
    const choices = await a.preferenceOptions();
    assert.equal(choices.careerInterests.length, 7);
    assert.ok(choices.countries.includes("Kenya") && choices.countries.includes("Morocco"));
    await assert.rejects(guest.matchCount(prefs.preferences), { code: "unauthenticated" });
    const preview = await a.matchCount(prefs.preferences);
    assert.ok(preview.count > 0);
    await assert.rejects(a.getSettings(), { code: "not-found" });
    for (const preferences of [
      { ...prefs.preferences, careerInterests: [] }, { ...prefs.preferences, countries: ["Unknown"] },
      { ...prefs.preferences, experience: ["Unknown"] }, { ...prefs.preferences, alerts: undefined },
    ]) {
      await assert.rejects(a.register({ ...prefs, preferences } as CandidateSettings), { code: "invalid" });
      await assert.rejects(a.matchCount(preferences), { code: "invalid" });
    }
    await assert.rejects(a.register({ ...prefs, profile: { graduationYear: 1550 } }), { code: "invalid" });
    await assert.rejects(service({ ...alice, verifiedEmail: undefined }).register(prefs), { code: "invalid" });
    const [account, duplicate] = await Promise.all([a.register(prefs), a.register(prefs)]);
    assert.equal(account.candidateId, duplicate.candidateId);
    aliceId = account.candidateId;
    const other = await b.register({ ...prefs, profile: {} });
    bobId = other.candidateId;
    assert.equal(account.onboardingAboutPending, true);
    assert.equal((await a.getSettings()).onboardingAboutPending, true);
    for (const attempt of [
      () => a.jobsBoard(),
      () => a.forYou(),
      () => a.myJobs(),
      () => a.setMyJob(original.id, ownJobs, randomUUID()),
      () => a.updateProfile({ position: "Synthetic bypass" }),
      () => a.updateSettings(prefs),
    ]) {
      await assert.rejects(attempt(), { code: "conflict" });
    }
    const beforeCompletion = await a.matchCount(prefs.preferences);
    const edited = await a.updatePreferences({ ...prefs.preferences, alerts: "weekly" });
    assert.equal(edited.preferences.alerts, "weekly");
    assert.equal(edited.onboardingAboutPending, true);
    await a.updatePreferences(prefs.preferences);
    assert.equal((await b.completeOnboarding({})).onboardingAboutPending, false);
    const completed = await a.completeOnboarding({ profile: prefs.profile });
    assert.equal(completed.onboardingAboutPending, false);
    assert.deepEqual(completed.profile, prefs.profile);
    assert.deepEqual(await a.completeOnboarding({ profile: {} }), completed);
    assert.notEqual(aliceId, bobId, "Shared contact data is never an account identifier");
    assert.deepEqual((await b.getSettings()).profile, {});
    assert.deepEqual((await a.getSettings()).profile, prefs.profile);
    const feed = await a.forYou();
    assert.deepEqual(beforeCompletion, { snapshotId: feed.snapshotId, count: feed.jobs.length });
    assert.deepEqual(feed.jobs.filter(job => job.id.startsWith(prefix)).map(job => job.id), [original.id]);
    const { careerInterests, countries, experience } = account.preferences;
    assert.deepEqual(await a.jobsBoard(), { ...feed, preferences: { careerInterests, countries, experience } });
    for (const country of ["Nigeria", "Egypt"]) {
      await a.updatePreferences({ ...account.preferences, countries: [country], careerInterests: ["private-credit"] });
      const narrow = await a.jobsBoard();
      assert.deepEqual(narrow.jobs.filter(job => job.id.startsWith(prefix)).map(job => job.id),
        country === "Nigeria" ? [multiCountry.id, regionalMandate.id] : [multiCountry.id]);
      assert.equal((await a.matchCount({ ...narrow.preferences, alerts: account.preferences.alerts })).count, narrow.jobs.length);
    }
    await a.updatePreferences(account.preferences);
    const all = { ...await a.preferenceOptions(), alerts: "daily" as const };
    const selected = await readSelectedJobs(candidatePool);
    const allJobs = queryPublishedJobs(selected.jobs, {
      filters: EMPTY_JOB_BOARD_FILTERS, search: "", sort: "curated", asOfDate: now.toISOString().slice(0, 10),
    });
    for (const [draft, expected] of [
      [all, allJobs.map(job => job.id)],
      [{ ...all, careerInterests: ["private-credit"], experience: ["Analyst"] },
        [original.id, wrongRegion.id, multiCountry.id, regionalMandate.id]],
      [{ ...all, countries: ["Morocco"], experience: ["Analyst"] }, [unclassified.id]],
      [{ ...all, careerInterests: ["private-credit"], countries: ["Kenya"] }, [original.id, wrongExperience.id]],
    ] as const) {
      await a.updatePreferences(draft);
      const feed = await a.jobsBoard();
      const ids = feed.jobs.map(job => job.id);
      assert.deepEqual(draft === all ? ids : ids.filter(id => id.startsWith(prefix)), expected);
      assert.deepEqual(await a.matchCount(draft), { snapshotId: feed.snapshotId, count: ids.length });
    }
    await a.updatePreferences(account.preferences);
    await assert.rejects(guest.jobsBoard(), { code: "unauthenticated" });
    assert.deepEqual(preview, { snapshotId: feed.snapshotId, count: feed.jobs.length });
    const previewService = postgresCandidateService(candidatePool, {
      resolveIdentity: async () => alice, identityKey, clock: () => now,
      previewCareerOverlay: jobs => jobs.map(job => job.id === unclassified.id ? {
        ...job, careerClassification: {
          areaId: "private-markets", subcategoryId: "private-credit", jobFunction: "Investment", interestTags: [],
          rationale: "Synthetic preview proposal", sourceUrl: job.sourceUrl!, proposedBy: "fixture",
          proposedAt: now.toISOString(), method: "human", status: "proposed",
        },
      } : job),
    });
    const mappedFeed = await previewService.jobsBoard();
    assert.equal(mappedFeed.snapshotId, feed.snapshotId);
    assert.deepEqual(mappedFeed.jobs.filter(job => job.id.startsWith(prefix)).map(job => job.id), [original.id, unclassified.id]);
    assert.equal(mappedFeed.jobs.find(job => job.id === unclassified.id)?.careerClassification?.status, "proposed");
    assert.deepEqual(await previewService.matchCount(prefs.preferences), { ...preview, count: preview.count + 1 });
    assert.equal((await reader.getById(unclassified.id, context))?.classification, null);
    assert.deepEqual(await a.forYou(), feed);
    const hidden = postgresCandidateService(candidatePool, {
      resolveIdentity: async () => bob, identityKey, clock: () => now,
      previewCareerOverlay: jobs => jobs.filter(job => job.id !== original.id),
    });
    await assert.rejects(hidden.setMyJob(original.id, ownJobs, randomUUID()), { code: "not-found" });
    await b.setMyJob(original.id, ownJobs, randomUUID());
    assert.deepEqual(await hidden.myJobs(), [{ opportunityId: original.id, ...ownJobs, opportunity: null }]);
    await hidden.setMyJob(original.id, { saved: false, applied: false, archived: false }, randomUUID());
    assert.deepEqual(await b.myJobs(), []);
    assert.equal((await a.matchCount({ ...prefs.preferences, countries: ["Comoros"] })).count, 0);
    assert.deepEqual((await a.getSettings()).preferences, account.preferences);
    await transaction(candidatePool, async db => {
      const key = createHmac("sha256", identityKey).update(JSON.stringify([bob.issuer, bob.subject])).digest("hex");
      await db.query("SELECT set_config('acd.candidate_identity',$1,true), set_config('acd.candidate_authenticated',$2,true)",
        [key, bob.authenticatedAt.toISOString()]);
      assert.deepEqual((await db.query("SELECT id FROM acd.candidate_accounts")).rows, [{ id: bobId }]);
      assert.equal((await db.query("UPDATE acd.candidate_accounts SET profile='{}' WHERE id=$1", [aliceId])).rowCount, 0);
      await db.query("SAVEPOINT cross_account");
      await assert.rejects(db.query("INSERT INTO acd.candidate_jobs VALUES ($1,$2,true,false,false)", [aliceId, original.id]),
        { code: "42501" });
      await db.query("ROLLBACK TO SAVEPOINT cross_account");
    });
    assert.equal((await candidatePool.query("SELECT id FROM acd.candidate_accounts")).rowCount, 0, "No pooled identity leakage");
    await assert.rejects(readerPool.query("SELECT * FROM acd.candidate_accounts"), { code: "42501" });
    await assert.rejects(workerPool.query("SELECT profile, contact_email FROM acd.candidate_accounts"), { code: "42501" });
  });

  await t.test("My Jobs stays scoped and preserves private markers without exposing withdrawn job data", async () => {
    await project([...extra, matching, withdrawn, ambiguous], initialDay, true);
    const key = randomUUID();
    const first = await a.setMyJob(original.id, ownJobs, key);
    assert.deepEqual(await a.setMyJob(original.id, ownJobs, key), first);
    await assert.rejects(a.setMyJob(original.id, { ...ownJobs, applied: true }, key), { code: "conflict" });
    assert.deepEqual(await b.myJobs(), []);
    await a.setMyJob(original.id, { ...ownJobs, applied: true, archived: true }, randomUUID());
    assert.equal((await a.myJobs()).find(job => job.opportunityId === original.id)?.archived, true);
    await a.setMyJob(original.id, { ...ownJobs, applied: true }, randomUUID());
    await a.setMyJob(withdrawn.id, ownJobs, randomUUID());
    await assert.rejects(b.setMyJob(staged.id, ownJobs, randomUUID()), { code: "not-found" });
    await project([...extra, matching, ambiguous, { ...withdrawn, publicationStatus: "removed", lifecycleStatus: "closed" }], initialDay, true);
    const item = (await a.myJobs()).find(job => job.opportunityId === withdrawn.id);
    assert.deepEqual(item, { opportunityId: withdrawn.id, opportunity: null, ...ownJobs });
    assert.equal((await workerPool.query("SELECT opportunity_id FROM acd.current_candidate_publication_events WHERE opportunity_id=$1",
      [withdrawn.id])).rowCount, 0);
    await assert.rejects(workerPool.query("SELECT * FROM acd.candidate_publication_events"), { code: "42501" });
    await assert.rejects(b.setMyJob(withdrawn.id, ownJobs, randomUUID()), { code: "not-found" });
    assert.equal((await a.myJobs()).find(job => job.opportunityId === original.id)?.opportunity?.applyUrl, original.applyUrl);
  });

  await t.test("publication cursor handles same-day, late and missed events, without resending on retries or cadence changes", async () => {
    const scopedRecords: Opportunity[] = [
      ...extra, matching, ambiguous, { ...withdrawn, publicationStatus: "removed", lifecycleStatus: "closed" },
    ];
    now = new Date();
    const worker = postgresCandidateAlertWorker(workerPool, () => now);
    const key = randomUUID();
    const results = await Promise.all([worker.simulate(aliceId, key), worker.simulate(aliceId, key)]);
    const first = results.find(result => result.status === "simulated");
    assert.deepEqual(first?.opportunityIds, [matching.id]);
    assert.deepEqual(results.find(result => result.status === "already-simulated"), {
      status: "already-simulated", receiptId: first?.receiptId,
    });
    scopedRecords.push(late);
    await project(scopedRecords, initialDay, true);
    now = new Date();
    const lateBatch = await worker.simulate(aliceId, randomUUID());
    assert.deepEqual("opportunityIds" in lateBatch && lateBatch.opportunityIds, [late.id]);
    assert.deepEqual(await worker.simulate(aliceId, key), { status: "already-simulated", receiptId: first?.receiptId });
    scopedRecords.push(missed, expired);
    await project(scopedRecords, initialDay, true);
    now = new Date(Date.now() + 8 * 86_400_000);
    await a.updateSettings({ ...prefs, preferences: { ...prefs.preferences, alerts: "weekly" } });
    const caughtUp = await worker.simulate(aliceId, randomUUID());
    assert.deepEqual("opportunityIds" in caughtUp && caughtUp.opportunityIds, [missed.id]);
    assert.deepEqual(await worker.simulate(aliceId, randomUUID()), { status: "no-matches" });
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM acd.candidate_alert_items WHERE candidate_id=$1 AND opportunity_id=$2",
      [aliceId, matching.id])).rows[0].count, 1);
    await b.optOut();
    assert.deepEqual(await worker.simulate(bobId, randomUUID()), { status: "suppressed" });
    await assert.rejects(candidatePool.query("SELECT * FROM acd.candidate_alert_batches"), { code: "42501" });
    await assert.rejects(workerPool.query("UPDATE acd.active_snapshot SET singleton=true"), { code: "42501" });
  });

  await t.test("one private employer intake returns opaque receipts, validates and retries without duplicate records", async () => {
    const enquiry = { intent: "vacancy", contactName: "Synthetic Contact", organisation: "Synthetic Employer",
      contactEmail: "recruiter@example.invalid", message: "Synthetic enquiry" } as const;
    const key = randomUUID();
    const [first, second] = await Promise.all([intake.submit(key, enquiry), intake.submit(key, enquiry)]);
    assert.deepEqual(first, second);
    assert.deepEqual(Object.keys(first), ["receipt"]);
    await assert.rejects(intake.submit(key, { ...enquiry, intent: "promotion" }), { code: "23505" });
    await assert.rejects(intake.submit(randomUUID(), { ...enquiry, contactEmail: "invalid" }), /Invalid employer enquiry/);
    await assert.rejects(intakePool.query("SELECT * FROM acd.employer_enquiries"), { code: "42501" });
    await assert.rejects(readerPool.query("SELECT * FROM acd.employer_enquiries"), { code: "42501" });
    await assert.rejects(candidatePool.query("SELECT * FROM acd.employer_enquiries"), { code: "42501" });
    await assert.rejects(intakePool.query("SELECT acd.submit_employer_enquiry($1,$2,$3,$4,$5,$6)",
      [randomUUID(), "unsupported", "Synthetic Contact", "Synthetic Employer", "recruiter@example.invalid", "Synthetic enquiry"]), { code: "23514" });
    assert.equal((await operator.listOpen()).filter(item => item.receipt === first.receipt).length, 1);
    const closed = await operator.close(first.receipt);
    assert.deepEqual(await operator.close(first.receipt), closed);
    assert.equal((await operator.listOpen()).some(item => item.receipt === first.receipt), false);
    assert.equal(await operator.purgeClosed(), 0);
    const aged = await intake.submit(randomUUID(), { ...enquiry, intent: "recruitment" });
    await admin.query("UPDATE acd.employer_enquiries SET closed_at=clock_timestamp()-interval '31 days' WHERE id=$1", [aged.receipt]);
    assert.equal(await postgresEmployerQueue(enquiryPool, { closedRetentionDays: 30 }).purgeClosed(), 1);
  });

  await t.test("deletion revokes old sessions and a backup stays private until the current journal is replayed", async () => {
    if (restore) {
      const sourceContainer = process.env.ACD_CANDIDATE_TEST_SOURCE_CONTAINER;
      const restoreContainer = process.env.ACD_CANDIDATE_TEST_RESTORE_CONTAINER;
      assert.ok(sourceContainer && restoreContainer && sourceContainer !== restoreContainer);
      execFileSync("bash", ["tools/acd/backend/recovery.sh", "backup", sourceContainer, archive]);
      execFileSync("bash", ["tools/acd/backend/recovery.sh", "restore", restoreContainer, archive]);
    }
    const earlierJournal = await captureCandidateDeletionJournal(admin);
    const { rows: [before] } = await admin.query("SELECT to_jsonb(a) AS payload FROM acd.candidate_accounts a WHERE a.id=$1", [aliceId]);
    const oldSession = new Date(alice.authenticatedAt.getTime() - 360_000);
    await assert.rejects(service({ ...alice, authenticatedAt: oldSession }).deleteAccount(), { code: "reauthenticate" });
    now = new Date();
    const pendingDeletion = await candidatePool.connect();
    const aliceKey = createHmac("sha256", identityKey).update(JSON.stringify([alice.issuer, alice.subject])).digest("hex");
    let overlappingIdentity: VerifiedCandidateIdentity;
    let deletionCommitted = false;
    try {
      await pendingDeletion.query("BEGIN");
      const { rows: [backend] } = await pendingDeletion.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      await pendingDeletion.query("SELECT set_config('acd.candidate_identity',$1,true), set_config('acd.candidate_authenticated',$2,true)",
        [aliceKey, alice.authenticatedAt.toISOString()]);
      const { rows: [removed] } = await pendingDeletion.query("SELECT acd.delete_candidate($1) AS deleted", [alice.authenticatedAt]);
      assert.equal(removed.deleted, true);
      // Issue a synthetic authentication after the tombstone statement, before
      // its commit. This identity still cannot prove reauthentication after deletion.
      now = new Date(Date.now() + 2);
      overlappingIdentity = { ...alice, authenticatedAt: now };
      const outcomes = Promise.allSettled([a.register(prefs), a.getSettings(), service(overlappingIdentity).register(prefs)]);
      let waiters = 0;
      for (let attempt = 0; attempt < 100; attempt++) {
        const { rows: [count] } = await admin.query<{ waiters: number }>(`
          SELECT count(*)::int AS waiters FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))
        `, [backend.pid]);
        waiters = count.waiters;
        if (waiters === 3) break;
        await sleep(20);
      }
      await pendingDeletion.query("COMMIT");
      deletionCommitted = true;
      assert.equal(waiters, 3, "Both stale requests and the pre-commit session must wait for deletion");
      assert.deepEqual((await outcomes).map(outcome => outcome.status === "rejected" ? outcome.reason.code : "accepted"),
        ["unauthenticated", "unauthenticated", "reauthenticate"]);
    } finally {
      try {
        if (!deletionCommitted) await pendingDeletion.query("ROLLBACK");
      } finally {
        pendingDeletion.release();
      }
    }
    await assert.rejects(a.getSettings(), { code: "unauthenticated" });
    await assert.rejects(a.register(prefs), { code: "unauthenticated" });
    assert.deepEqual(await postgresCandidateAlertWorker(workerPool, () => now).simulate(aliceId, randomUUID()), { status: "suppressed" });
    assert.equal((await admin.query("SELECT candidate_id FROM acd.candidate_jobs WHERE candidate_id=$1", [aliceId])).rowCount, 0);
    assert.equal((await admin.query("SELECT candidate_id FROM acd.candidate_alert_batches WHERE candidate_id=$1", [aliceId])).rowCount, 0);
    const currentJournal = await captureCandidateDeletionJournal(admin);
    assert.equal(currentJournal.journal.sequence, earlierJournal.journal.sequence + 1);
    assert.equal(currentJournal.journal.deletions.at(-1)?.candidateId, aliceId);
    assert.ok(!JSON.stringify(currentJournal).includes(auth.verifiedEmail));

    let restoredCandidatePool: typeof candidatePool;
    if (restore) {
      restoredCandidatePool = await login("acd_candidate_service", restore);
      const restoredWorker = await login("acd_candidate_alert_worker", restore);
      await assert.rejects(postgresCandidateAlertWorker(restoredWorker).simulate(aliceId, randomUUID()), { code: "unavailable" });
    } else {
      // Reproduce the two excluded tables and pre-deletion row when Docker recovery is not selected.
      await admin.query("DELETE FROM acd.candidate_privacy_ready");
      await admin.query("DELETE FROM acd.candidate_deletions");
      await admin.query("UPDATE acd.candidate_recovery SET deletion_sequence=$1", [earlierJournal.journal.sequence]);
      await admin.query(`
        INSERT INTO acd.candidate_accounts (id,identity_key,identity_since,contact_email,profile,career_interests,
          countries,experience,alerts,opted_in_at)
        SELECT id,identity_key,identity_since,contact_email,profile,career_interests,countries,experience,alerts,opted_in_at
        FROM jsonb_populate_record(NULL::acd.candidate_accounts,$1::jsonb)
      `, [before.payload]);
      restoredCandidatePool = candidatePool;
    }
    const target = restore ?? admin;
    assert.equal((await target.query("SELECT id FROM acd.candidate_accounts WHERE id=$1", [aliceId])).rowCount, 1);
    await assert.rejects(service(alice, restoredCandidatePool).getSettings(), { code: "unavailable" });
    await assert.rejects(service(bob, restoredCandidatePool).getSettings(), { code: "unavailable" });
    await assert.rejects(recoverCandidateAccounts(target, earlierJournal.journal, currentJournal.checkpoint), /latest verified deletion checkpoint/);
    assert.deepEqual(await recoverCandidateAccounts(target, currentJournal.journal, currentJournal.checkpoint),
      { removed: 1, disposition: "recovered" });
    assert.deepEqual(await recoverCandidateAccounts(target, currentJournal.journal, currentJournal.checkpoint),
      { removed: 0, disposition: "already-recovered" });
    await assert.rejects(service(alice, restoredCandidatePool).getSettings(), { code: "unauthenticated" });
    assert.equal((await service(bob, restoredCandidatePool).getSettings()).candidateId, bobId);
    now = new Date(Date.now() + 5);
    const preparation = await service(alice, restoredCandidatePool).prepareRegistration();
    assert.ok(preparation);
    assert.ok(Date.parse(preparation.reauthenticateAfter) > overlappingIdentity!.authenticatedAt.getTime());
    const newAuth = new Date(Date.parse(preparation.reauthenticateAfter) + 1);
    now = newAuth;
    const returning = service({ ...alice, authenticatedAt: newAuth }, restoredCandidatePool);
    const newSettings = { ...prefs, profile: {}, preferences: { ...prefs.preferences, alerts: "off" as const } };
    await assert.rejects(returning.register(newSettings), { code: "reauthenticate" });
    const tampered = preparation.challenge.slice(0, -1) + (preparation.challenge.endsWith("0") ? "1" : "0");
    await assert.rejects(returning.register(newSettings, tampered), { code: "reauthenticate" });
    await assert.rejects(service(overlappingIdentity!, restoredCandidatePool).register(newSettings, preparation.challenge), { code: "reauthenticate" });
    const [clean, same] = await Promise.all([returning.register(newSettings, preparation.challenge), returning.register(newSettings, preparation.challenge)]);
    assert.equal(same.candidateId, clean.candidateId);
    assert.notEqual(clean.candidateId, aliceId);
    assert.deepEqual(clean.profile, {});
    await assert.rejects(returning.myJobs(), { code: "conflict" });
    await returning.completeOnboarding({});
    assert.deepEqual(await returning.myJobs(), []);
    await assert.rejects(service(alice, restoredCandidatePool).getSettings(), { code: "unauthenticated" });
    await assert.rejects(service(overlappingIdentity!, restoredCandidatePool).getSettings(), { code: "not-found" });
    assert.deepEqual(await futureMarket.deleteAccount(), { disposition: "deleted-locally" });
    await assert.rejects(futureMarket.getSettings(), { code: "unauthenticated" });
  });
});
