import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { ACD_V2_CONTRACT_VERSION, ACD_V2_TAXONOMY_VERSION, type MonitoringSourceResult } from "../../../src/contracts/acd-v2.ts";
import * as registry from "../registry.ts";
import type { CollectionResult } from "../collectors.ts";
import type { Source } from "../types.ts";
import { monitoringResult } from "../monitoring-result.ts";
import { migrate } from "./database.ts";
import { abortDailyShadow, dailyShadowReport, recordDailyShadowMorningCheck, runDailyShadow, setDailyInferencePause,
  type ShadowMorningCheck, type SourceCheck } from "./daily-shadow.ts";
import { loadShadowEditorialPolicy, type ShadowEditorialPolicy } from "./daily-shadow-policy.ts";
import { ingestCollectedVacancy, type CollectionHandoff } from "./discovery-handoff.ts";
import { editorialWorkflow, type EditorialEnvelope, type EditorialInput } from "./editorial.ts";
import { localPool } from "./local.ts";
import { jsonHash } from "./revisions.ts";
import { restrictedLogin, type RestrictedRole } from "./test-db.ts";

function fixture(input: EditorialInput): EditorialEnvelope {
  const include = !input.title.startsWith("Out of scope");
  const unresolved = !include || input.title.startsWith("Adjacent");
  const producer = { actorId: input.producerActorId, model: "offline-test", promptVersion: "offline-policy-check" };
  const evidence = [{ ref: "duty:1", quote: input.evidence.responsibilities[0] }];
  const createdAt = new Date().toISOString();
  return {
    evidenceRevision: input.evidenceRevision, investmentLegalReview: input.investmentLegalReview,
    citations: { eligibility: evidence, geography: [{ ref: "country", quote: "Kenya" }],
      classification: unresolved ? [] : evidence, legal: input.investmentLegalReview ? evidence : [] },
    proposal: {
      contractVersion: ACD_V2_CONTRACT_VERSION, taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
      opportunityId: input.opportunityId, sourceRevision: input.sourceRevision, evidence: input.evidence,
      producer, createdAt, scopeRecommendation: include ? "in-scope" : "outside-future-scope",
      scopeReason: include ? "Retained underwriting duties support scope" : "Role performs non-financial warehouse operations",
      result: unresolved ? { kind: "unresolved", reason: "No supported taxonomy mapping" } : {
        kind: "mapped",
        classification: { areaId: "private-markets", subcategoryId: "private-credit",
          jobFunction: input.investmentLegalReview ? "Investment Legal" : "Investment", interestTags: [],
          rationale: "Private credit duties", sourceUrl: input.sourceUrl, proposedBy: producer.actorId,
          proposedAt: createdAt, method: "ai-assisted", status: "proposed" },
      },
    },
  };
}

const fixturePolicy: ShadowEditorialPolicy = {
  version: "shadow-fixture-only/1",
  recommend(input) {
    const { caseId, sourceRevision, evidenceRevision, recordRevision, storedProposal } = input;
    const proposal = storedProposal?.envelope.proposal;
    const outcome = input.investmentLegalReview || !proposal || input.identity !== "confirmed" ? "review"
      : proposal.scopeRecommendation === "in-scope" ? "include" : "exclude";
    return { caseId, sourceRevision, evidenceRevision, recordRevision, proposalId: storedProposal?.id ?? null,
      policyVersion: fixturePolicy.version, eligibility: proposal?.scopeRecommendation ?? null,
      classification: proposal?.result ?? null, outcome,
      reason: input.investmentLegalReview ? "mandatory-investment-legal" : (proposal?.scopeReason ?? "no-current-proposal"),
      publicationReadiness: outcome === "include" && proposal?.result.kind === "mapped" ? "requires-separate-approval" : "held" };
  },
};

function dayAt(offset: number) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return new Date(Date.parse(day + "T00:00:00Z") + offset * 86400000).toISOString().slice(0, 10);
}

test("daily shadow routes evidence, records review and holds every morning proposal for publication approval", async t => {
  const storage = localPool();
  const logins: Awaited<ReturnType<typeof restrictedLogin>>[] = [];
  t.after(async () => {
    try { for (const login of logins) await login.close(); } finally { await storage.end(); }
  });
  await migrate(storage);
  async function login(role: RestrictedRole, actor?: string) {
    const bound = await restrictedLogin(storage, role, actor);
    logins.push(bound);
    return bound.pool;
  }
  const producer = await login("acd_phase1_proposer", "daily-producer-" + randomUUID());
  const editorActor = "daily-editor-" + randomUUID();
  const editor = editorialWorkflow(await login("acd_phase3_editor", editorActor));
  const publicReader = await login("acd_phase1_reader");
  const source = registry.sources.find(item => item.id === "afreximbank-workable");
  const inaccessible = registry.sources.find(item => item.id !== source?.id);
  assert.ok(source && inaccessible);
  assert.ok(["official_ats", "official_careers"].includes(source.type));

  const day = dayAt(0);
  const tomorrow = dayAt(1);
  const checkedAt = day + "T07:00:00Z";
  const evening = new Date(day + "T18:10:00Z");
  const night = new Date(tomorrow + "T02:00:00Z");
  const morning = new Date(tomorrow + "T07:10:00Z");
  const earlyMorning = new Date(tomorrow + "T06:30:00Z");
  const prefix = "daily-" + randomUUID();
  function vacancy(title: string, changes: Partial<CollectionHandoff> = {}): CollectionHandoff {
    const key = prefix + "-" + title;
    const description = title.startsWith("Out of scope") ? "Track inventory in the warehouse in Kenya." : "Underwrite private credit in Kenya.";
    return {
      vacancy: { sourceId: source!.id, employerId: source!.employerId, sourceKey: key,
        title, sourceUrl: "https://example.invalid/jobs/" + encodeURIComponent(key),
        applyUrl: "https://example.invalid/apply/" + encodeURIComponent(key),
        sourceType: "Official ATS", requisitionId: key, discoveredAt: checkedAt,
        description, evidence: description, applicationRouteStatus: "available" },
      captureKey: "observation", previousRevisionId: null, investmentLegalReview: false,
      evidence: { summary: "", aboutRole: "", responsibilities: [description], requirements: [] },
      country: "Kenya",
      ...changes,
    };
  }
  const monitoringAdapter = new URL("../monitoring-result.ts", import.meta.url);
  const hasAgentD = existsSync(monitoringAdapter);
  const hasAgentA = existsSync(new URL("../editorial-reference/editorial-routing.ts", import.meta.url));
  if (process.env.ACD_REQUIRE_AGENT_D_INTEGRATION === "1") assert.ok(hasAgentD, "Missing combined PR #22 checkout");
  if (process.env.ACD_REQUIRE_AGENT_A_ROUTING === "1") assert.ok(hasAgentA, "Missing combined PR #26 checkout");
  const policy = hasAgentA ? await loadShadowEditorialPolicy() : fixturePolicy;
  const agentD = hasAgentD ? await import(monitoringAdapter.href) as {
    monitoringResult: (runId: string, source: Source, checkedAt: string, result: CollectionResult,
      catalogue?: readonly { id: string; sourceUrl: string }[]) => MonitoringSourceResult;
  } : null;
  function bundle(vacancies: CollectionHandoff[], sourceCheck = source!, observedAt = checkedAt): SourceCheck {
    const runId = prefix + "-" + observedAt.slice(0, 10);
    const sourceReviews = (result: MonitoringSourceResult) => result.observations.flatMap(observation => {
      const { vacancy } = vacancies.find(item => item.vacancy.sourceKey === observation.sourceVacancyKey)!;
      if (vacancy.title === "Unconfirmed route") return [];
      return [{
        sourceVacancyKey: vacancy.sourceKey, contentHash: observation.contentHash, sourceUrl: vacancy.sourceUrl,
        checkedAt: observedAt, availability: "active" as const, identity: "confirmed" as const, verifiedApplyUrl: vacancy.applyUrl ?? null,
        africa: { basis: "african-location" as const, citation: { ref: "country", quote: "Kenya" } },
        exclusion: vacancy.title.startsWith("Out of scope") ? {
          basis: "incidental-or-unrelated" as const, citation: { ref: "duty:1", quote: vacancy.description! },
        } : undefined,
      }];
    });
    if (agentD) {
      const existing = vacancies.find(item => item.vacancy.title === "Already catalogued");
      const result = agentD.monitoringResult(runId, sourceCheck, observedAt,
        { result: "successful", vacancies: vacancies.map(item => item.vacancy) },
        existing ? [{ id: "existing-job", sourceUrl: existing.vacancy.sourceUrl }] : []);
      return { sourceId: sourceCheck.id, result, vacancies, sourceReviews: sourceReviews(result) };
    }
    const result: MonitoringSourceResult = {
      runId, outcome: "success", employerId: sourceCheck.employerId, sourceUrl: sourceCheck.url, checkedAt: observedAt,
      issues: [], observations: vacancies.map(({ vacancy }) => {
        const text = [vacancy.title, vacancy.location, vacancy.description].filter(Boolean).join("\n\n");
        return { sourceVacancyKey: vacancy.sourceKey, sourceUrl: vacancy.sourceUrl, fetchedAt: vacancy.discoveredAt,
          sourceText: text, contentHash: createHash("sha256").update(text).digest("hex"),
          ...(vacancy.title === "Already catalogued" ? { existingOpportunityId: "existing-job" } : {}) };
      }),
    };
    return { sourceId: sourceCheck.id, result, vacancies, sourceReviews: sourceReviews(result) };
  }
  const accepted = vacancy("Accepted");
  const sampled = vacancy("Sampled false inclusion");
  const stale = vacancy("Review becomes stale");
  const expiring = vacancy("Deadline today");
  expiring.vacancy.deadline = day;
  const legal = vacancy("Investment Legal", { investmentLegalReview: true });
  const unconfirmed = vacancy("Unconfirmed route");
  const excluded = vacancy("Out of scope");
  const catalogueDuplicate = vacancy("Already catalogued");
  const failed = bundle([], inaccessible);
  const checks = [bundle([accepted, sampled, stale, expiring, legal, excluded, vacancy("Adjacent role"),
      unconfirmed, vacancy("Held by quota"), catalogueDuplicate]),
    { ...failed, result: { ...failed.result, outcome: "failed" as const, issues: ["rate_limited: source cannot be checked"] } }];
  let calls = 0;
  let stopped = false;
  const classification = {
    producer,
    adapter: {
      prepare: (input: EditorialInput) => ({ request: input, inferenceKey: jsonHash(["daily-test/v1", input.opportunityId, input.evidenceRevision]) }),
      decode: (input: EditorialInput) => fixture(input),
    },
    respond: async () => {
      calls++;
      await assert.rejects(runDailyShadow(storage, { day, checks, registry, policy, now: evening }), /Another daily shadow operation/);
      if (calls === 9 && !stopped) { stopped = true; throw new Error("Simulated provider quota error"); }
      return {};
    },
  };
  const args = { day, checks, registry, policy, classification, now: evening };
  await assert.rejects(publicReader.query("SELECT * FROM acd.daily_shadow_runs"), { code: "42501" });
  await assert.rejects(producer.query("INSERT INTO acd.daily_shadow_inference_control(paused, reason) VALUES(true,'forged')"), { code: "42501" });

  const sourceChecksBefore = await storage.query("SELECT * FROM acd.active_snapshot");
  const badCheck = { ...checks[0], result: { ...checks[0].result,
    observations: checks[0].result.observations.map(row => ({ ...row, contentHash: "forged" })) } };
  await assert.rejects(async () => runDailyShadow(storage, { ...args, checks: [badCheck] }), /does not match/);
  const badReview = { ...checks[0], sourceReviews: checks[0].sourceReviews!.map(review => ({
    ...review, verifiedApplyUrl: "https://example.invalid/another-requisition",
  })) };
  await assert.rejects(async () => runDailyShadow(storage, { ...args, checks: [badReview] }), /exact official vacancy/);
  await assert.rejects(runDailyShadow(storage, { ...args, policy: {
    version: policy.version,
    recommend: input => ({ ...policy.recommend(input), recordRevision: "wrong-revision" }),
  } }), /different case or revision/);
  const interrupted = await dailyShadowReport(storage, day, evening);
  assert.equal(interrupted.state, "running");
  assert.equal(interrupted.policyRoutes.length, 0);
  assert.equal(calls, 1);
  assert.equal(await runDailyShadow(storage, args), "paused");
  assert.match((await dailyShadowReport(storage, day, morning)).pauseReason!, /inspect the durable claim/);
  assert.equal((await dailyShadowReport(storage, day, morning)).proposedMorningBatch.length, 0);
  assert.equal(await runDailyShadow(storage, args), "paused");
  assert.equal(calls, 9);
  await setDailyInferencePause(storage, false, "Operator inspected the local held attempt");
  assert.equal(await runDailyShadow(storage, args), "paused");
  assert.equal(calls, 9);
  await setDailyInferencePause(storage, false, "Continue without the held inference");
  assert.equal(await runDailyShadow(storage, { ...args, classification: undefined }), "complete");
  assert.equal(await runDailyShadow(storage, args), "complete");
  await assert.rejects(runDailyShadow(storage, { ...args, policy: undefined }), /same pinned observations/);
  assert.equal(calls, 9);

  // Refresh one accepted case after routing, so its old route cannot enter the batch.
  const captured = await ingestCollectedVacancy(storage, stale, registry);
  await ingestCollectedVacancy(storage, { ...stale, captureKey: "withdrawal", previousRevisionId: captured.revisionId, availability: "withdrawn" }, registry);
  const acceptedId = (await ingestCollectedVacancy(storage, accepted, registry)).caseId;
  const sampledId = (await ingestCollectedVacancy(storage, sampled, registry)).caseId;
  const first = await editor.inspect(sampledId);
  assert.ok(first?.current && first.proposals.length === 1);
  const current = first.current;
  await editor.review({
    caseId: sampledId, proposalId: first.proposals[0].id, sourceRevision: current.source_revision,
    evidenceRevision: current.evidence_revision, recordRevision: current.record_revision, proposalSetRevision: current.set_revision,
    previousDecisionId: current.decision_id, action: "reject", eligibility: "outside-future-scope",
    reason: "Owner sample disagrees with the original recommendation", legalReviewAcknowledged: false,
  }, prefix);

  const legalId = (await ingestCollectedVacancy(storage, legal, registry)).caseId;
  const legalCase = await editor.inspect(legalId);
  assert.ok(legalCase?.current && legalCase.proposals[0] && legal.vacancy.applyUrl);
  const legalCommand = {
    caseId: legalId, proposalId: legalCase.proposals[0].id, sourceRevision: legalCase.current.source_revision,
    evidenceRevision: legalCase.current.evidence_revision, recordRevision: legalCase.current.record_revision,
    proposalSetRevision: legalCase.current.set_revision, previousDecisionId: legalCase.current.decision_id,
    action: "accept" as const, eligibility: "in-scope" as const, reason: "Editor verified official duties and application",
    legalReviewAcknowledged: false, verifiedApplyUrl: legal.vacancy.applyUrl,
  };
  const pending = await dailyShadowReport(storage, day, night);
  assert.ok(pending.eveningReview.some(item => item.caseId === legalId && item.reason === "mandatory-investment-legal"));
  assert.ok(!(await dailyShadowReport(storage, day, morning)).proposedMorningBatch.some(item => item.caseId === legalId));
  await assert.rejects(editor.review(legalCommand, prefix + "-legal"), /Mandatory Investment Legal review/);
  await editor.review({ ...legalCommand, legalReviewAcknowledged: true }, prefix + "-legal");

  const review = await dailyShadowReport(storage, day, evening);
  assert.equal(review.observed, 10);
  assert.deepEqual(review.routing, { accepted: 5, excluded: 1, review: 3, blocked: 1 });
  assert.equal(review.sourceChecks[1].outcome, "failed");
  assert.equal(review.sample.falseInclusions, 1);
  const sample = review.feedback.find(item => item.caseId === sampledId);
  assert.ok(sample);
  assert.equal(sample.request.reason, "Owner sample disagrees with the original recommendation");
  assert.equal(sample.originalPrediction.proposal.producer.model, "offline-test");
  assert.equal(review.samplingPacket.find(item => item.outcome === "excluded")?.eligibleForSampling, 1);
  const selectedRoute = review.policyRoutes.find(item => item.caseId === sampledId);
  assert.ok(selectedRoute && selectedRoute.outcome === "include");
  assert.deepEqual([selectedRoute.proposalId, selectedRoute.sourceRevision, selectedRoute.evidenceRevision, selectedRoute.recordRevision],
    [first.proposals[0].id, current.source_revision, current.evidence_revision, current.record_revision]);
  if (hasAgentA) {
    const { collectOwnerFeedback } = await import(new URL("../editorial-reference/editorial-feedback.ts", import.meta.url).href);
    const feedback = await collectOwnerFeedback({ caseId: sampledId, ownerActorId: editorActor,
      inspect: editor.inspect, routes: review.policyRoutes });
    assert.equal(feedback.length, 1);
    assert.deepEqual(feedback[0].original.routing, selectedRoute);
  }
  assert.equal(review.proposedMorningBatch.length, 0);
  const batch = (await dailyShadowReport(storage, day, earlyMorning)).proposedMorningBatch;
  assert.deepEqual(batch.map(item => [item.caseId, item.decision]).sort(), [[acceptedId, "automatic"], [legalId, "editorial"]].sort());
  assert.ok(batch.every(item => item.state === "requires-separate-publication-approval"));

  await t.test("offline morning checks refresh exact decisions and fail closed on newer negative or stale evidence", async () => {
    const unconfirmedId = (await ingestCollectedVacancy(storage, unconfirmed, registry)).caseId;
    const expiringId = (await ingestCollectedVacancy(storage, expiring, registry)).caseId;
    const unconfirmedCase = await editor.inspect(unconfirmedId);
    assert.ok(unconfirmedCase?.current && unconfirmedCase.proposals[0]);
    const { current: unconfirmedCurrent } = unconfirmedCase;
    await editor.review({
      ...legalCommand, caseId: unconfirmedId, proposalId: unconfirmedCase.proposals[0].id,
      sourceRevision: unconfirmedCurrent.source_revision, evidenceRevision: unconfirmedCurrent.evidence_revision,
      recordRevision: unconfirmedCurrent.record_revision, proposalSetRevision: unconfirmedCurrent.set_revision,
      previousDecisionId: unconfirmedCurrent.decision_id, legalReviewAcknowledged: false, verifiedApplyUrl: unconfirmed.vacancy.applyUrl,
    }, prefix + "-human-without-source-attestation");
    assert.equal((await editor.inspect(unconfirmedId))?.current?.publication_readiness, "requires-separate-publication-approval");
    assert.ok(!(await dailyShadowReport(storage, day, earlyMorning)).proposedMorningBatch.some(item => item.caseId === unconfirmedId));

    const sealed = await dailyShadowReport(storage, day, morning);
    assert.deepEqual(sealed.proposedMorningBatch, []);
    const pinned = await storage.query("SELECT * FROM acd.daily_shadow_runs WHERE day=$1", [day]);
    const original = await storage.query("SELECT * FROM acd.daily_shadow_items WHERE day=$1 ORDER BY case_id", [day]);
    const claims = await storage.query("SELECT count(*) FROM acd.editorial_inference_claims");
    function check(caseId: string, handoff: CollectionHandoff, key: string, minute: number, sourceMinute = minute): ShadowMorningCheck {
      const target = sealed.morningCheckTargets.find(item => item.caseId === caseId);
      assert.ok(target?.applyUrl);
      const { sourceUrl, applyUrl, ...binding } = target;
      const { title, location, description, deadline } = handoff.vacancy;
      const at = (value: number) => tomorrow + "T07:" + String(value).padStart(2, "0") + ":00Z";
      return { ...binding, day, checkKey: key, checkedAt: at(minute), outcome: "verified", reason: "Offline fixture proof",
        verification: { sourceCheckedAt: at(sourceMinute), applyCheckedAt: at(minute), sourceUrl, applyUrl,
          requisitionId: target.requisitionId, deadline: deadline ?? null,
          contentHash: createHash("sha256").update([title, location, description].filter(Boolean).join("\n\n")).digest("hex") } };
    }
    const append = (attestation: ShadowMorningCheck) => recordDailyShadowMorningCheck(storage, attestation, registry, morning);
    const proposed = async () => (await dailyShadowReport(storage, day, morning)).proposedMorningBatch;
    const auto = check(acceptedId, accepted, "confirmed-automatic", 2);
    const human = check(legalId, legal, "confirmed-editorial", 2);
    await assert.rejects(publicReader.query("SELECT * FROM acd.daily_shadow_morning_checks"), { code: "42501" });
    await assert.rejects(producer.query("INSERT INTO acd.daily_shadow_morning_checks DEFAULT VALUES"), { code: "42501" });
    const otherEditor = await login("acd_phase3_editor", "daily-restricted-editor");
    await assert.rejects(otherEditor.query("INSERT INTO acd.daily_shadow_morning_checks DEFAULT VALUES"), { code: "42501" });
    await assert.rejects(async () => append({ ...auto, requisitionId: "different-requisition" }), /does not match the registered official posting/);
    await assert.rejects(async () => append({ ...auto, checkedAt: tomorrow + "T07:11:00Z" }), /actual source and Apply result/);
    const reversed = check(acceptedId, accepted, "apply-before-official-detail", 1, 2);
    reversed.checkedAt = reversed.verification!.sourceCheckedAt;
    await assert.rejects(append(reversed), /Invalid source or Apply proof or check time/);
    const ageLimit = check(acceptedId, accepted, "source-exactly-24h-old", 0);
    ageLimit.verification!.sourceCheckedAt = day + "T07:10:00Z";
    await append(ageLimit);
    assert.deepEqual(await proposed(), []);

    const attempts = await Promise.allSettled([append(auto), append(auto)]);
    assert.equal(attempts.filter(result => result.status === "fulfilled" && result.value.disposition === "created").length, 1);
    for (const result of attempts) if (result.status === "rejected") assert.match(String(result.reason), /Another daily shadow operation/);
    assert.deepEqual(await append(auto), { disposition: "already-exists", outcome: "verified" });
    await assert.rejects(append({ ...auto, reason: "Different check under the same key" }), /reused with conflicting evidence/);
    const setArchivedApplyTime = (checkedAt: string) => storage.query(
      "UPDATE acd.daily_shadow_morning_checks SET attestation=jsonb_set(attestation, '{verification,applyCheckedAt}', to_jsonb($4::text))"
      + " WHERE day=$1 AND case_id=$2 AND check_key=$3",
      [day, acceptedId, auto.checkKey, checkedAt],
    );
    assert.equal((await setArchivedApplyTime(reversed.verification!.applyCheckedAt)).rowCount, 1);
    assert.ok(!(await proposed()).some(item => item.caseId === acceptedId));
    await setArchivedApplyTime(auto.verification!.applyCheckedAt);
    assert.ok((await proposed()).some(item => item.caseId === acceptedId));
    await append(human);
    await append(check(unconfirmedId, unconfirmed, "editor-without-prior-proof", 2));
    await append(check(expiringId, expiring, "available-but-deadline-passed", 2));
    assert.deepEqual((await proposed()).map(item => [item.caseId, item.decision]).sort(),
      [[acceptedId, "automatic"], [legalId, "editorial"], [unconfirmedId, "editorial"]].sort());

    const unknown = { ...check(acceptedId, accepted, "unknown-at-same-time", 2), outcome: "unknown" as const, verification: undefined };
    await append(unknown);
    assert.ok(!(await proposed()).some(item => item.caseId === acceptedId));
    const failed = { ...check(legalId, legal, "later-apply-failure", 3), outcome: "failed" as const, verification: undefined };
    await append(failed);
    assert.ok(!(await proposed()).some(item => item.caseId === legalId));
    await append(check(legalId, legal, "apply-only-newer-than-failure", 4, 2));
    assert.ok(!(await proposed()).some(item => item.caseId === legalId));
    await append(check(legalId, legal, "both-newer-than-failure", 5));
    assert.ok((await proposed()).some(item => item.caseId === legalId));
    await append(check(acceptedId, accepted, "both-confirmed-again", 7));
    await append({ ...unknown, checkKey: "delayed-unknown-result" });
    assert.ok((await proposed()).some(item => item.caseId === acceptedId));

    const conflict = { ...check(unconfirmedId, unconfirmed, "reported-duty-conflict", 3),
      outcome: "conflicting" as const, reason: "The current details substantively contradict the retained duties", verification: undefined };
    assert.equal((await append(conflict)).outcome, "conflicting");
    assert.equal((await dailyShadowReport(storage, day, morning)).latestMorningChecks.find(item =>
      item.attestation.checkKey === conflict.checkKey)?.requiresCurrentReview, true);
    await append(check(unconfirmedId, unconfirmed, "retained-excerpt-found-after-conflict", 4));
    const assertCaseNeedsReview = async () => {
      const report = await dailyShadowReport(storage, day, morning);
      assert.ok(!report.proposedMorningBatch.some(item => item.caseId === unconfirmedId));
      const receipt = report.latestMorningChecks.find(item => item.attestation.caseId === unconfirmedId);
      assert.ok(receipt);
      assert.equal(receipt.outcome, "verified");
      assert.equal(receipt.caseRequiresCurrentReview, true);
    };
    await assertCaseNeedsReview();
    // Exercise an archived explicit conflict written before the writer set its review flag.
    const legacy = await storage.query(
      "UPDATE acd.daily_shadow_morning_checks SET requires_current_review=false WHERE day=$1 AND case_id=$2 AND check_key=$3",
      [day, unconfirmedId, conflict.checkKey],
    );
    assert.equal(legacy.rowCount, 1);
    await assertCaseNeedsReview();

    const proofMismatch = check(unconfirmedId, unconfirmed, "apply-for-different-requisition", 5);
    proofMismatch.verification!.requisitionId = "different-requisition";
    assert.equal((await append(proofMismatch)).outcome, "conflicting");
    assert.ok(!(await proposed()).some(item => item.caseId === unconfirmedId));
    const changedDuties = check(unconfirmedId, unconfirmed, "different-official-duties", 6);
    changedDuties.verification!.contentHash = "a".repeat(64);
    assert.equal((await append(changedDuties)).outcome, "conflicting");
    const changedDeadline = check(unconfirmedId, unconfirmed, "different-official-deadline", 7);
    changedDeadline.verification!.deadline = "2099-01-01";
    assert.equal((await append(changedDeadline)).outcome, "conflicting");
    await append(check(unconfirmedId, unconfirmed, "old-source-context-seen-again", 8));
    await assertCaseNeedsReview();

    const replacement = await editor.review({ ...legalCommand, previousDecisionId: human.editorialDecisionId, legalReviewAcknowledged: true,
      reason: "New current decision requires its own revision-bound source check" }, prefix + "-legal-new-decision");
    assert.ok(!(await proposed()).some(item => item.caseId === legalId));
    await assert.rejects(append({ ...human, checkKey: "outdated-editorial-decision" }), /does not match the current case/);
    const currentHuman = { ...check(legalId, legal, "new-decision-verified", 6), editorialDecisionId: replacement.decisionId };
    await append(currentHuman);
    assert.ok((await proposed()).some(item => item.caseId === legalId));
    const closed = { ...check(legalId, legal, "employer-confirmed-closure", 7), editorialDecisionId: replacement.decisionId,
      outcome: "closed" as const, verification: undefined };
    await append(closed);
    await append({ ...check(legalId, legal, "apparent-reopen", 8), editorialDecisionId: replacement.decisionId });
    assert.ok(!(await proposed()).some(item => item.caseId === legalId));
    assert.deepEqual((await storage.query("SELECT * FROM acd.daily_shadow_runs WHERE day=$1", [day])).rows, pinned.rows);
    assert.deepEqual((await storage.query("SELECT * FROM acd.daily_shadow_items WHERE day=$1 ORDER BY case_id", [day])).rows, original.rows);
    assert.deepEqual((await storage.query("SELECT count(*) FROM acd.editorial_inference_claims")).rows, claims.rows);
    assert.equal(calls, 9);
  });

  await t.test("a second observation day resumes and preserves the first day's receipts", async () => {
    const secondCheckAt = tomorrow + "T16:00:00Z";
    const secondEvening = new Date(tomorrow + "T18:10:00Z");
    const secondMorning = new Date(dayAt(2) + "T07:10:00Z");
    async function observeAgain(original: CollectionHandoff): Promise<CollectionHandoff> {
      const prior = await ingestCollectedVacancy(storage, original, registry);
      return { ...original, captureKey: "second-day", previousRevisionId: prior.revisionId,
        vacancy: { ...original.vacancy, discoveredAt: secondCheckAt } };
    }
    const [updated, expired, duplicate] = await Promise.all(
      [accepted, expiring, catalogueDuplicate].map(observeAgain),
    );
    const duty = "Reassess private credit and independently model cash flows in Kenya.";
    updated.vacancy = { ...updated.vacancy, description: duty, evidence: duty };
    updated.evidence = { ...updated.evidence, responsibilities: [duty] };

    // Incomplete checks give no evidence about vacancies omitted from the response.
    const omitted = vacancy("Previously observed on the partial source");
    const priorOmitted = await ingestCollectedVacancy(storage, omitted, registry);
    const unreachable = vacancy("Previously observed on the failed source");
    unreachable.vacancy = { ...unreachable.vacancy, sourceId: inaccessible.id, employerId: inaccessible.employerId };
    const priorUnreachable = await ingestCollectedVacancy(storage, unreachable, registry);
    const partial = bundle([updated, expired, duplicate], source, secondCheckAt);
    const failure = bundle([], inaccessible, secondCheckAt);
    const next = { ...args, day: tomorrow, now: secondEvening, checks: [
      { ...partial, result: { ...partial.result, outcome: "partial" as const, issues: ["incomplete response"] } },
      { ...failure, result: { ...failure.result, outcome: "failed" as const, issues: ["source check failed"] } },
    ] };
    await setDailyInferencePause(storage, true, "Hold the second-day fixture before classification");
    assert.equal(await runDailyShadow(storage, next), "paused");
    assert.deepEqual((await dailyShadowReport(storage, tomorrow, secondMorning)).proposedMorningBatch, []);
    await setDailyInferencePause(storage, false, "Resume the same second-day fixture");
    assert.equal(await runDailyShadow(storage, next), "complete");
    assert.equal(await runDailyShadow(storage, next), "complete");
    assert.equal(calls, 10);

    const second = await dailyShadowReport(storage, tomorrow, secondMorning);
    assert.equal(second.observed, 3);
    assert.deepEqual(second.routing, { accepted: 1, excluded: 0, review: 0, blocked: 2 });
    assert.deepEqual(second.blockers, { "deadline-passed": 1, "duplicate-identity": 1 });
    assert.deepEqual(second.sourceChecks.map(check => [check.outcome, check.observations]), [["partial", 3], ["failed", 0]]);
    for (const original of [priorOmitted, priorUnreachable]) {
      const { rows: [retained] } = await storage.query<{ current_revision: string; availability: string }>(`
        SELECT d.current_revision, r.payload->>'availability' AS availability
        FROM acd.editorial_discoveries d JOIN acd.editorial_discovery_revisions r ON r.id=d.current_revision
        WHERE 'discovery:' || d.id = $1
      `, [original.caseId]);
      assert.deepEqual(retained, { current_revision: original.revisionId, availability: "available" });
    }

    const [secondRoute] = second.policyRoutes;
    const oldRoute = review.policyRoutes.find(route => route.caseId === acceptedId);
    assert.ok(secondRoute && oldRoute);
    assert.equal(secondRoute.caseId, acceptedId);
    assert.notEqual(secondRoute.sourceRevision, oldRoute.sourceRevision);
    assert.notEqual(secondRoute.proposalId, oldRoute.proposalId);
    assert.deepEqual(second.proposedMorningBatch.map(item => [item.caseId, item.state]),
      [[acceptedId, "requires-separate-publication-approval"]]);

    const history = await dailyShadowReport(storage, day, morning);
    assert.deepEqual(history.policyRoutes.find(route => route.caseId === acceptedId), oldRoute);
    assert.ok(history.proposedMorningBatch.every(item => item.caseId !== acceptedId));
    assert.ok(history.feedback.some(item => item.caseId === sampledId && item.request.reason === sample.request.reason));
    const priorMorning = history.latestMorningChecks.find(item => item.attestation.caseId === acceptedId);
    assert.equal(priorMorning?.outcome, "verified");
    await assert.rejects(recordDailyShadowMorningCheck(storage, { ...priorMorning!.attestation, checkKey: "stale-revision" }, registry, morning),
      /does not match the current case/);
  });
  assert.deepEqual((await storage.query("SELECT * FROM acd.active_snapshot")).rows, sourceChecksBefore.rows);
  await abortDailyShadow(storage, day, "Rehearsal rollback");
  const aborted = await dailyShadowReport(storage, day, morning);
  assert.equal(aborted.state, "aborted");
  assert.deepEqual(aborted.proposedMorningBatch, []);
  const priorMorning = aborted.latestMorningChecks[0];
  assert.ok(priorMorning);
  assert.equal((await recordDailyShadowMorningCheck(storage, priorMorning.attestation, registry, morning)).disposition, "already-exists");
  await assert.rejects(recordDailyShadowMorningCheck(storage, { ...priorMorning.attestation, checkKey: "after-abort" }, registry, morning),
    /require a completed shadow run/);
  assert.deepEqual((await storage.query("SELECT * FROM acd.active_snapshot")).rows, sourceChecksBefore.rows);
});

test("an opted-in daily screen preserves observations and bypasses inference and the owner queue", async t => {
  const storage = localPool();
  const logins: Awaited<ReturnType<typeof restrictedLogin>>[] = [];
  t.after(async () => {
    try { for (const login of logins) await login.close(); } finally { await storage.end(); }
  });
  await migrate(storage);
  const producer = await restrictedLogin(storage, "acd_phase1_proposer", "early-relevance-" + randomUUID());
  logins.push(producer);
  const source = registry.sources.find(route => route.id === "afreximbank-workable");
  assert.ok(source);
  const day = dayAt(35);
  const checkedAt = day + "T07:00:00Z";
  const now = new Date(day + "T18:30:00Z");
  const technical = ["Design and maintain cloud infrastructure and network devices for banking services.",
    "Investigate security incidents and resolve issues escalated by the service desk.",
    "Implement security controls and maintain a documented incident response process."];
  function observation(title: string, duties: string[], investmentLegalReview = false): CollectionHandoff {
    const key = randomUUID();
    const description = `Key Responsibilities:\n${duties.join("\n")}\nQualifications:\n`
      + "Applicants should have relevant experience and be available during the usual duties of the registered vacancy.";
    return { vacancy: { title, sourceId: source!.id, employerId: source!.employerId, sourceKey: key, requisitionId: key,
      sourceUrl: `https://example.invalid/jobs/${key}`, applyUrl: `https://example.invalid/apply/${key}`,
      sourceType: "Official ATS", description, discoveredAt: checkedAt, evidence: title },
    captureKey: "first", previousRevisionId: null, country: "Kenya", investmentLegalReview,
    evidence: { summary: title, aboutRole: "", responsibilities: duties, requirements: [] } };
  }
  const screened = observation("Platform operations", technical);
  const retained = observation("Infrastructure investment", [...technical, "Build financial models for investment committee decisions."]);
  const legal = observation("Legal exception", technical, true);
  const unverified = observation("Unverified Apply", technical);
  const vacancies = [screened, retained, legal, unverified];
  const collection = monitoringResult(randomUUID(), source, checkedAt, { result: "successful", vacancies: vacancies.map(item => item.vacancy) }, []);
  const checks: SourceCheck[] = [{ sourceId: source.id, result: collection, vacancies,
    sourceReviews: collection.observations.filter(row => row.sourceVacancyKey !== unverified.vacancy.sourceKey).map(row => ({
      sourceVacancyKey: row.sourceVacancyKey, sourceUrl: row.sourceUrl, contentHash: row.contentHash, checkedAt,
      identity: "confirmed", availability: "active", verifiedApplyUrl: vacancies.find(v => v.vacancy.sourceKey === row.sourceVacancyKey)!.vacancy.applyUrl!,
      africa: { basis: "african-location", citation: { ref: "country", quote: "Kenya" } },
    })) }];
  const attempted: string[] = [];
  const args = { day, checks, registry, now, policy: await loadShadowEditorialPolicy(), earlyRelevance: true, classification: {
    producer: producer.pool,
    adapter: { prepare: (input: EditorialInput) => ({ request: input, inferenceKey: jsonHash(["early-relevance-test", input.opportunityId]) }),
      decode: (input: EditorialInput) => fixture(input) },
    respond: async (input: EditorialInput) => { attempted.push(input.title); return {}; },
  } };
  assert.equal(await runDailyShadow(storage, args), "complete");
  assert.deepEqual(attempted.sort(), [legal.vacancy.title, retained.vacancy.title].sort());
  const report = await dailyShadowReport(storage, day, now);
  assert.equal(report.observed, 4);
  const screenRoute = report.policyRoutes.find(route => route.earlyRelevance);
  assert.ok(screenRoute);
  assert.equal(screenRoute.outcome, "skip");
  assert.equal(screenRoute.earlyRelevance?.reason, "technology-operations");
  assert.ok(!report.eveningReview.some(item => item.caseId === screenRoute.caseId));
  const { rows: [stored] } = await storage.query(`SELECT i.revision_id, i.inference_status, i.proposal_id,
    r.payload#>>'{provenance,description}' AS description FROM acd.daily_shadow_items i
    JOIN acd.editorial_discovery_revisions r ON r.id=i.revision_id WHERE i.day=$1 AND i.case_id=$2`, [day, screenRoute.caseId]);
  assert.equal(stored.description, screened.vacancy.description);
  assert.equal(stored.inference_status, "not-requested");
  assert.equal(stored.proposal_id, null);
  assert.equal(await runDailyShadow(storage, args), "complete");
  await assert.rejects(runDailyShadow(storage, { ...args, earlyRelevance: false }), /same pinned observations/);

  await ingestCollectedVacancy(storage, { ...screened, captureKey: "successor", previousRevisionId: stored.revision_id,
    evidence: retained.evidence }, registry);
  assert.ok((await dailyShadowReport(storage, day, now)).eveningReview.some(item => item.caseId === screenRoute.caseId));
});
