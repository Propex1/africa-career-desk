import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { JOBS } from "../../../src/data/opportunities.ts";
import { previewSnapshotJobs } from "../../../src/lib/preview-job-visibility.ts";
import { ACD_V2_CONTRACT_VERSION, ACD_V2_TAXONOMY_VERSION } from "../../../src/contracts/acd-v2.ts";
import * as registry from "../registry.ts";
import { digest } from "../editorial-reference/evaluate-holdout-v11.mjs";
import { dailyShadowReport, recordDailyShadowMorningCheck } from "./daily-shadow.ts";
import { migrate } from "./database.ts";
import { recordDiscovery } from "./discovery.ts";
import { editorialIntake, editorialWorkflow } from "./editorial.ts";
import { planPreviewCatalogueRelease, releasePreviewCatalogue, selectPreviewReleaseVacancy } from "./preview-catalogue-release.ts";
import { reconcileSnapshot } from "./reconcile.ts";
import { selectActiveSnapshot, type SourceSnapshot } from "./snapshot.ts";
import { readSelectedJobs } from "./storage.ts";
import { syncSnapshot } from "./sync.ts";

const target = process.env.ACD_RELEASE_TEST_DATABASE_URL;

test("an approved preview job is staged, reconciled and served through the selected catalogue", { skip: !target }, async t => {
  const address = new URL(target!);
  assert.equal(address.protocol, "postgresql:");
  assert.equal(address.hostname, "127.0.0.1");
  assert.equal(address.pathname, "/acd_preview");
  assert.equal(address.username, "acd_preview_migrator");
  const admin = new Pool({ connectionString: address.href });
  const sessions: Pool[] = [];
  t.after(async () => {
    for (const session of sessions) await session.end();
    await admin.end();
  });
  await migrate(admin);
  await admin.query(`CREATE ROLE acd_preview_shadow_worker NOLOGIN;
    CREATE ROLE acd_preview_shadow_login LOGIN IN ROLE acd_preview_shadow_worker;
    CREATE ROLE acd_preview_multi_identity_login NOLOGIN`);
  await admin.query(await readFile(new URL("./preview-editorial-producer.sql", import.meta.url), "utf8"));
  await admin.query(await readFile(new URL("./preview-catalogue-release.sql", import.meta.url), "utf8"));
  const login = async (role: string, username: string, actor?: string, editor = false) => {
    const password = randomBytes(24).toString("hex");
    const { rows: [command] } = await admin.query("SELECT format('CREATE ROLE %I LOGIN PASSWORD %L IN ROLE %I',$1::text,$2::text,$3::text) sql",
      [username, password, role]);
    await admin.query(command.sql);
    if (actor) await admin.query(`INSERT INTO acd.${editor ? "editor_principals" : "proposal_principals"}
      SELECT oid,$2 FROM pg_roles WHERE rolname=$1`, [username, actor]);
    const url = new URL(address);
    url.username = username;
    url.password = password;
    const pool = new Pool({ connectionString: url.href });
    sessions.push(pool);
    return pool;
  };
  const producer = await login("acd_phase1_proposer", "fixture_producer", "fixture-classifier");
  const editor = await login("acd_phase3_editor", "fixture_editor", "fixture-reviewer", true);
  const publisher = await login("acd_preview_catalogue_publisher", "acd_preview_catalogue_login");
  const reader = await login("acd_phase1_reader", "fixture_public_reader");

  const now = new Date();
  const iso = now.toISOString();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const preserved = JOBS[0];
  const initial: SourceSnapshot = {
    sourceCommit: "a".repeat(40), projectionDate: day, records: [preserved],
    boards: { Jobs: [preserved.id], Programmes: [], "Open Applications": [] }, redirects: { "preserved-test-alias": preserved.slug },
  };
  const staged = await syncSnapshot(admin, initial, null);
  assert.ok((await reconcileSnapshot(admin, staged.id, initial)).ok);
  await selectActiveSnapshot(admin, staged.id);
  const url = "https://crossboundary.applytojob.com/apply/Fixture001/transaction-analyst";
  const duty = "Build projected cash flows and valuation models for live transactions.";
  const title = "Transaction analyst";
  const evidence = { summary: "Support valuation and due diligence.", aboutRole: "", responsibilities: [duty], requirements: [] };
  const discovery = await recordDiscovery(admin, {
    sourceId: "crossboundary-jazzhr", sourceKey: "fixture-001", captureKey: "verified-fixture-001", previousRevisionId: null,
    title, company: "CrossBoundary Group", sourceUrl: url, applyUrl: url, country: "Kenya", locationDisplay: "Nairobi, Kenya",
    availability: "available", investmentLegalReview: false, evidence,
    provenance: { employerId: "employer-091-crossboundary-group", registrySourceUrl: "https://crossboundary.applytojob.com/apply/",
      discoveredAt: iso, sourceType: "Official ATS", sourceEvidence: title, requisitionId: "fixture-001", description: duty },
  });
  const receipt = { sourceVacancyKey: "fixture-001", sourceUrl: url, verifiedApplyUrl: url,
    checkedAt: iso, identity: "confirmed", availability: "active", contentHash: createHash("sha256").update([title,"Nairobi, Kenya",duty].join("\n\n")).digest("hex") };
  await admin.query(`INSERT INTO acd.daily_shadow_runs (day,input_hash,source_checks,state,finished_at)
    VALUES ($1,$2,'[]','complete',now())`, [day, "b".repeat(64)]);
  await admin.query(`INSERT INTO acd.daily_shadow_items
    (day,case_id,revision_id,checked_at,outcome,reason,inference_status,identity_keys,source_review)
    VALUES ($1,$2,$3,$4,'review','awaiting-proposal','not-requested',ARRAY['fixture-key'],$5)`,
  [day, discovery.caseId, discovery.revisionId, iso, receipt]);

  const input = await editorialIntake(producer).input(discovery.caseId);
  assert.ok(input);
  const packet = await editorialIntake(producer).submit({ evidenceRevision: input.evidenceRevision,
    investmentLegalReview: false, citations: { eligibility: [{ ref: "duty:1", quote: duty }],
      geography: [{ ref: "country", quote: "Kenya" }], classification: [{ ref: "duty:1", quote: duty }], legal: [] },
    proposal: {
      contractVersion: ACD_V2_CONTRACT_VERSION, taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
      opportunityId: input.opportunityId, sourceRevision: input.sourceRevision, evidence: input.evidence,
      scopeRecommendation: "in-scope", scopeReason: "Bona fide transaction advisory duties in Kenya.", createdAt: iso,
      producer: { actorId: "fixture-classifier", promptVersion: "fixture" },
      result: { kind: "mapped", classification: { areaId: "investment-banking-advisory",
        subcategoryId: "transaction-restructuring-advisory", jobFunction: "Financing & Origination", interestTags: [],
        rationale: "Transaction valuation and due diligence.", sourceUrl: url, proposedBy: "fixture-classifier",
        proposedAt: iso, method: "ai-assisted", status: "proposed" } },
    },
  }, "fixture-proposal");
  const inspected = await editorialWorkflow(editor).inspect(discovery.caseId);
  assert.ok(inspected?.current);
  const current = inspected.current;
  let request = { day, expectedParent: staged.id, sourceCommit: "a".repeat(40), caseIds: [discovery.caseId] };
  await assert.rejects(planPreviewCatalogueRelease(publisher, request), /lacks a current authenticated editorial decision/);

  // Rehearse an approved fresh manifest's automatic route without buying inference.
  const syntheticDay = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
  const nextSyntheticDay = new Date(Date.parse(syntheticDay) + 86_400_000).toISOString().slice(0, 10);
  const syntheticAt = new Date(`${syntheticDay}T07:00:00.000Z`);
  const key = "c".repeat(64);
  const snapshotInput = "d".repeat(64);
  await admin.query(`INSERT INTO acd.daily_shadow_runs(day,input_hash,source_checks,state,finished_at)
    VALUES ($1,$2,'[]','complete',now())`, [syntheticDay, snapshotInput]);
  await admin.query(`INSERT INTO acd.daily_shadow_items(day,case_id,revision_id,checked_at,outcome,reason,inference_status,identity_keys,source_review)
    VALUES ($1,$2,$3,$4,'review','awaiting-proposal','not-requested',ARRAY['fixture-key'],$5)`,
    [syntheticDay, discovery.caseId, discovery.revisionId, syntheticAt.toISOString(), { ...receipt, checkedAt: syntheticAt.toISOString(),
      africa: { basis: "african-location", citation: { ref: "country", quote: "Kenya" } } }]);
  const automaticManifest = { cohort: "fresh", day: syntheticDay, inputHash: snapshotInput, cases: [{
    id: discovery.caseId, revisionId: discovery.revisionId, observedRevisionId: discovery.revisionId,
    sourceRevision: current.source_revision, evidenceRevision: current.evidence_revision, recordRevision: current.record_revision,
    inferenceKey: key, availability: "active", verifiedApplyDigest: digest(url), sourceUrlDigest: digest(url),
  }] };
  const approvalDigest = digest(automaticManifest);
  await admin.query(`INSERT INTO acd.preview_editorial_evaluation_scope
    (approval_digest,case_id,observation_day,input_hash,revision_id,source_revision,evidence_revision,record_revision,proposal_set_revision,inference_key,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())`,
  [approvalDigest, discovery.caseId, syntheticDay, snapshotInput, discovery.revisionId, current.source_revision,
    current.evidence_revision, current.record_revision, current.set_revision, key]);
  const { rows: [priorProposal] } = await admin.query(`INSERT INTO acd.editorial_proposals (case_id,source_revision,evidence_revision,actor_id,request_key,envelope,input,investment_legal)
    SELECT case_id,source_revision,evidence_revision,'acd-preview-editorial-evaluation',$2,
      jsonb_set(jsonb_set(envelope,'{proposal,producer,actorId}',to_jsonb('acd-preview-editorial-evaluation'::text)),
        '{proposal,result,classification,proposedBy}',to_jsonb('acd-preview-editorial-evaluation'::text)),input,false
    FROM acd.editorial_proposals WHERE id=$1 RETURNING id`, [packet.proposalId, "inference/1:" + key]);
  const automated = await planPreviewCatalogueRelease(publisher, { ...request, day: syntheticDay,
    evaluation: { ...automaticManifest, approvalDigest } }, syntheticAt);
  assert.equal(automated.additions[0].id, discovery.caseId);
  assert.equal(automated.manifest.bindings[0].decisionId, null);
  assert.equal(automated.manifest.evaluationDigest, approvalDigest);
  const nextMorning = new Date(`${nextSyntheticDay}T07:30:00.000Z`);
  const autoRequest = { ...request, day: syntheticDay, evaluation: { ...automaticManifest, approvalDigest } };
  await assert.rejects(planPreviewCatalogueRelease(publisher, autoRequest, nextMorning), /lacks a current/);
  const [morningTarget] = (await dailyShadowReport(admin, syntheticDay, nextMorning)).morningCheckTargets;
  assert.equal(morningTarget.caseId, discovery.caseId);
  const checkedAt = `${nextSyntheticDay}T07:25:00.000Z`;
  await recordDailyShadowMorningCheck(admin, { ...morningTarget, day: syntheticDay, checkKey: "fixture-next-morning",
    outcome: "verified", checkedAt, reason: "Exact fixture job and Apply URL independently matched.",
    verification: { sourceUrl: url, applyUrl: url, sourceCheckedAt: checkedAt, applyCheckedAt: checkedAt,
      requisitionId: morningTarget.requisitionId, contentHash: receipt.contentHash, deadline: null },
  }, registry, nextMorning);
  assert.equal((await planPreviewCatalogueRelease(publisher, autoRequest, nextMorning)).manifest.bindings[0].checkedAt, checkedAt);
  await recordDailyShadowMorningCheck(admin, { ...morningTarget, day: syntheticDay, checkKey: "fixture-next-morning-closed",
    outcome: "closed", checkedAt: `${nextSyntheticDay}T07:26:00.000Z`, reason: "Exact fixture posting closed after the previous check.",
  }, registry, nextMorning);
  await assert.rejects(planPreviewCatalogueRelease(publisher, autoRequest, nextMorning), /lacks a current/);
  // Keep the later synthetic closure out of the independent same-day editorial release fixture below.
  await admin.query("DELETE FROM acd.daily_shadow_morning_checks WHERE day=$1 AND case_id=$2", [syntheticDay, discovery.caseId]);
  const { current: afterMock } = (await editorialWorkflow(editor).inspect(discovery.caseId))!;
  assert.ok(afterMock);
  const secondCycle = "f".repeat(64);
  const reuseRequest = { ...request, day: syntheticDay, cycleId: secondCycle };
  await assert.rejects(planPreviewCatalogueRelease(publisher, { ...request, day: syntheticDay }, syntheticAt), /lacks a current/);
  await admin.query(`INSERT INTO acd.daily_shadow_runs(day,cycle_id,input_hash,source_checks,state,finished_at)
    VALUES ($1,$2,$3,'[]','complete',now())`, [syntheticDay, secondCycle, "1".repeat(64)]);
  await admin.query(`INSERT INTO acd.daily_shadow_items(day,cycle_id,case_id,revision_id,checked_at,outcome,reason,inference_status,
      proposal_id,proposal_set_revision,identity_keys,policy_route,source_review)
    SELECT day,$3,case_id,revision_id,checked_at,'accepted','supported-specialist-work',inference_status,$4,$5,identity_keys,$6,source_review
    FROM acd.daily_shadow_items WHERE day=$1 AND case_id=$2 AND cycle_id='legacy'`,
  [syntheticDay, discovery.caseId, secondCycle, priorProposal.id, afterMock.set_revision,
    { caseId: discovery.caseId, proposalId: priorProposal.id, sourceRevision: afterMock.source_revision,
      evidenceRevision: afterMock.evidence_revision, recordRevision: afterMock.record_revision, policyVersion: "fixture",
      outcome: "include", reason: "supported-specialist-work", publicationReadiness: "requires-separate-approval" }]);
  assert.deepEqual(await selectPreviewReleaseVacancy(publisher, syntheticDay, secondCycle, url),
    { day: syntheticDay, cycleId: secondCycle, caseIds: [discovery.caseId] });
  await assert.rejects(selectPreviewReleaseVacancy(publisher, syntheticDay, "a".repeat(64), url), /did not produce/);
  const reused = await planPreviewCatalogueRelease(publisher, reuseRequest, syntheticAt);
  assert.equal(reused.manifest.bindings[0].proposalId, priorProposal.id);
  assert.equal(reused.manifest.evaluationDigest, null);
  assert.equal(reused.manifest.cycleId, secondCycle);
  await assert.rejects(planPreviewCatalogueRelease(publisher, { ...request, day: syntheticDay }, syntheticAt), /lacks a current/);
  await editorialWorkflow(editor).review({
    caseId: discovery.caseId, proposalId: packet.proposalId, sourceRevision: current.source_revision,
    evidenceRevision: current.evidence_revision, recordRevision: current.record_revision, proposalSetRevision: afterMock.set_revision,
    previousDecisionId: null, action: "accept", eligibility: "in-scope", reason: "Fixture confirmed official source and apply.",
    verifiedApplyUrl: url, legalReviewAcknowledged: false,
  }, "fixture-review");
  const alias = "https://crossboundary.applytojob.com/apply/Fixture001/old-role-title";
  const duplicateCatalogue = { ...initial, records: [{ ...preserved, sourceUrl: alias, applyUrl: alias }] };
  const duplicateSnapshot = await syncSnapshot(admin, duplicateCatalogue, staged.id);
  assert.ok((await reconcileSnapshot(admin, duplicateSnapshot.id, duplicateCatalogue)).ok);
  await selectActiveSnapshot(admin, duplicateSnapshot.id);
  await assert.rejects(planPreviewCatalogueRelease(publisher, { ...request, expectedParent: duplicateSnapshot.id }), /duplicated/);
  const restoredCatalogue = { ...initial, sourceCommit: "e".repeat(40) };
  const restoredSnapshot = await syncSnapshot(admin, restoredCatalogue, duplicateSnapshot.id);
  assert.ok((await reconcileSnapshot(admin, restoredSnapshot.id, restoredCatalogue)).ok);
  await selectActiveSnapshot(admin, restoredSnapshot.id);
  request = { ...request, expectedParent: restoredSnapshot.id, sourceCommit: restoredCatalogue.sourceCommit };

  const draft = await planPreviewCatalogueRelease(publisher, request);
  assert.equal(draft.additions[0].id, discovery.caseId);
  assert.equal((await readSelectedJobs(reader)).jobs.some(item => item.id === discovery.caseId), false);
  await assert.rejects(releasePreviewCatalogue(publisher, request, "0".repeat(64)), /requires approval/);
  await assert.rejects(publisher.query("UPDATE acd.active_snapshot SET snapshot_id=snapshot_id"), { code: "42501" });
  await assert.rejects(releasePreviewCatalogue(publisher, request, draft.approvalDigest), { code: "42501" });
  const approved = draft.source.records.filter(item => item.id === discovery.caseId);
  await admin.query(`INSERT INTO acd.preview_catalogue_release_approvals(digest,parent,source_hash,additions,expires_at)
    VALUES ($1,$2,$3,$4::jsonb,now()+interval '10 minutes')`,
  [draft.approvalDigest, request.expectedParent, draft.manifest.sourceHash, JSON.stringify(approved)]);
  const result = await releasePreviewCatalogue(publisher, request, draft.approvalDigest);
  const selected = await readSelectedJobs(reader);
  assert.equal(selected.snapshotId, result.selectedSnapshot);
  assert.deepEqual(selected.jobs.map(item => item.id), [discovery.caseId, preserved.id]);
  assert.equal(previewSnapshotJobs(selected.jobs, day)[0].id, discovery.caseId);
  assert.equal(previewSnapshotJobs(selected.jobs, day)[0].careerClassification?.status, "approved");
  await assert.rejects(releasePreviewCatalogue(publisher, request, draft.approvalDigest), /catalogue changed/);
});
