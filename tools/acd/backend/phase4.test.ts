import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { once } from "node:events";
import { test } from "node:test";
import { ACD_V2_CONTRACT_VERSION, ACD_V2_TAXONOMY_VERSION, type ClassificationProposal } from "../../../src/contracts/acd-v2.ts";
import type { Opportunity } from "../../../src/types/index.ts";
import * as registry from "../registry.ts";
import { agentAAdapter, classifyEditorialCase, type AgentAPacket } from "./classification-integration.ts";
import { migrate } from "./database.ts";
import { ingestCollectedVacancy, reportCollectionFailure, type CollectionHandoff } from "./discovery-handoff.ts";
import { editorialIntake, editorialWorkflow, type EditorialCase, type EditorialReviewCommand } from "./editorial.ts";
import { createEditorialServer, editorAuthentication, hashEditorToken } from "./editorial-web.ts";
import { localPool } from "./local.ts";
import { jsonHash } from "./revisions.ts";
import { runShadowCycle } from "./shadow-cycle.ts";
import { selectActiveSnapshot, type SourceSnapshot } from "./snapshot.ts";
import { restrictedLogin, type RestrictedRole } from "./test-db.ts";

function mockResponse(packet: AgentAPacket, legal = false, unresolved = false) {
  return {
    opportunityId: packet.input.id, sourceRevision: packet.sourceRevision, evidenceRevision: packet.evidenceRevision,
    eligibility: { decision: "in-scope", financialWork: "direct-finance", reason: "Substantive private credit duties", evidenceIds: ["duty:1"] },
    geography: { finding: "african-location", reason: "Kenyan location is listed", evidenceIds: ["country"] },
    legal: { finding: legal ? "direct-investment-legal" : "not-primary-legal", evidenceIds: legal ? ["duty:1"] : [] },
    classification: {
      kind: unresolved ? "unresolved" : "mapped", areaId: unresolved ? null : "private-markets",
      subcategoryId: unresolved ? null : "private-credit", jobFunction: unresolved ? null : legal ? "Investment Legal" : "Investment",
      reason: unresolved ? "No sufficiently precise child" : "Private credit financing", evidenceIds: ["duty:1"],
    },
    uncertainty: unresolved ? ["no-precise-subcategory"] : [],
  };
}

const fixtureDecoder = {
  PHASE3_MODEL: "pinned-mock",
  makePhase3Body(packet: AgentAPacket) { return packet; },
  phase3InferenceKey(packet: AgentAPacket, config: unknown) {
    return jsonHash({ packet, config });
  },
  decodePhase3Proposal(packet: AgentAPacket, raw: unknown, provenance: { model: string; createdAt: string }) {
    const result = (raw as ReturnType<typeof mockResponse>).classification;
    const duty = [{ ref: "duty:1", quote: packet.input.responsibilities[0] }];
    const actorId = "offline-fixture-actor";
    const proposal: ClassificationProposal = {
      contractVersion: ACD_V2_CONTRACT_VERSION, taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
      opportunityId: packet.input.id, sourceRevision: packet.sourceRevision,
      evidence: { summary: packet.input.summary, aboutRole: packet.input.aboutRole, responsibilities: packet.input.responsibilities, requirements: [] },
      result: result.kind === "unresolved" ? { kind: "unresolved", reason: result.reason }
        : { kind: "mapped", classification: {
          areaId: "private-markets", subcategoryId: "private-credit", jobFunction: result.jobFunction === "Investment Legal" ? "Investment Legal" : "Investment",
          interestTags: [], rationale: result.reason, sourceUrl: packet.input.sourceUrl, proposedBy: actorId,
          proposedAt: provenance.createdAt, method: "ai-assisted", status: "proposed",
        } },
      scopeRecommendation: "needs-review", scopeReason: "Consult editor", createdAt: provenance.createdAt,
      producer: { actorId, model: provenance.model },
    };
    return {
      outcome: "validated" as const, proposal,
      citations: { eligibility: duty, geography: [{ ref: "country", quote: packet.input.country! }], classification: duty, legal: [] },
      editorialReview: { investmentLegalReview: packet.investmentLegalReview },
    };
  },
};

function reviewCommand(item: EditorialCase, proposalId: string): EditorialReviewCommand {
  const c = item.current!;
  return { caseId: c.id, proposalId, sourceRevision: c.source_revision, evidenceRevision: c.evidence_revision,
    recordRevision: c.record_revision, proposalSetRevision: c.set_revision, previousDecisionId: c.decision_id,
    action: "accept", eligibility: "in-scope", reason: "Current evidence reviewed", legalReviewAcknowledged: false };
}

test("Phase 4 integration via authenticated HTTP, collector and mocked Agent A", async t => {
  const admin = localPool();
  await migrate(admin);
  const logins: Awaited<ReturnType<typeof restrictedLogin>>[] = [];
  t.after(async () => {
    try { for (const login of logins) await login.close(); } finally { await admin.end(); }
  });
  const login = async (role: RestrictedRole, actor?: string) => {
    const bound = await restrictedLogin(admin, role, actor);
    logins.push(bound);
    return bound.pool;
  };
  const actor = `phase4-editor-${randomUUID()}`;
  const editorPool = await login("acd_phase3_editor", actor);
  const producer = await login("acd_phase1_proposer", `phase4-producer-${randomUUID()}`);
  const publicPool = await login("acd_phase1_reader");
  const editor = editorialWorkflow(editorPool);
  const editorToken = randomBytes(32).toString("base64url");
  const publicToken = randomBytes(32).toString("base64url");
  const server = createEditorialServer(editorAuthentication([
    { tokenHash: hashEditorToken(editorToken), pool: editorPool },
    { tokenHash: hashEditorToken(publicToken), pool: publicPool },
  ]));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const fetchApi = (path: string, token: string | null = editorToken, init: RequestInit = {}) => fetch(
    `http://127.0.0.1:${address.port}${path}`, {
      ...init, headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...init.headers },
    },
  );
  const responseDecoder = new URL("../editorial-reference/classification-pilot-v3.ts", import.meta.url);
  const realAgentA = existsSync(responseDecoder);
  if (process.env.ACD_REQUIRE_AGENT_A_INTEGRATION === "1") assert.equal(realAgentA, true, "Missing combined PR #23 checkout");
  const decoder = realAgentA ? await import(responseDecoder.href) as typeof fixtureDecoder : fixtureDecoder;
  const adapter = agentAAdapter(decoder, 4096);
  const alternateAdapter = agentAAdapter(decoder, 2048);

  const source = registry.sources.find(item => item.id === "registry-investec-recruitment")
    ?? registry.sources.find(item => item.id === "afreximbank-workable")!;
  const vacancy = {
    sourceId: source.id, employerId: source.employerId, sourceKey: "fixture-" + randomUUID(),
    title: "Private credit analyst", sourceUrl: source.url, sourceType: "Official ATS",
    applyUrl: "https://example.invalid/fixture-application", applicationRouteStatus: "available" as const,
    discoveredAt: "2026-11-29T10:00:00Z", requisitionId: "FIXTURE-001",
    evidence: "Fixture excerpt supplied offline", description: "Verbatim retained fixture description.",
  };
  const evidence = { summary: "Private credit underwriting", aboutRole: "Investment team based in Kenya",
    responsibilities: ["Underwrite private credit for East African borrowers."], requirements: ["Retain this canonical requirement."] };
  const handoff: CollectionHandoff = { vacancy, captureKey: "initial", previousRevisionId: null, evidence, country: "Kenya", investmentLegalReview: false };
  const ingest = (input: CollectionHandoff) => ingestCollectedVacancy(admin, input, registry);
  const first = await ingest(handoff);
  const casePath = "/v1/cases/" + encodeURIComponent(first.caseId);
  let calls = 0;
  const classify = (caseId: string, options: { legal?: boolean; unresolved?: boolean; alternate?: boolean } = {}) =>
    classifyEditorialCase(producer, caseId, options.alternate ? alternateAdapter : adapter, async ({ packet }) => {
      calls++;
      return mockResponse(packet, options.legal, options.unresolved);
    });

  await t.test("private HTTP establishes identity from a trusted connection and registered-source ingestion retains provenance", async () => {
    assert.equal((await fetchApi("/v1/queue", null)).status, 401);
    assert.equal((await fetchApi("/v1/queue", publicToken)).status, 403);
    assert.equal((await fetchApi("/v1/queue", editorToken, { headers: { origin: "https://example.invalid" } })).status, 403);
    const identity = await fetchApi("/v1/identity?actorId=forged", editorToken, { headers: { "x-editor-id": "someone-else" } });
    assert.equal(identity.headers.get("cache-control"), "private, no-store");
    assert.equal((await identity.json()).actorId, actor);
    assert.equal((await fetchApi("/v1/queue?limit=101")).status, 400);
    const queue = await (await fetchApi("/v1/queue?after=discovery%3A")).json();
    assert.ok(queue.items.some((item: { id: string }) => item.id === first.caseId));
    const item = (await (await fetchApi(casePath)).json()).item;
    assert.equal(item.current.payload.provenance.employerId, vacancy.employerId);
    assert.equal(item.current.payload.classificationInput.sourceUrl, vacancy.sourceUrl);
    assert.equal(item.current.payload.provenance.sourceEvidence, vacancy.evidence);
    await assert.rejects(ingest({ ...handoff, vacancy: { ...vacancy, employerId: "unknown" } }), /not a registered pair/);
  });

  let posted: string;
  await t.test("parallel claims call the mocked decoder once and permit only authenticated review", async () => {
    let finish!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const barrier = new Promise<void>(resolve => { finish = resolve; });
    const running = classifyEditorialCase(producer, first.caseId, adapter, async ({ packet }) => {
      calls++;
      entered();
      await barrier;
      return mockResponse(packet);
    });
    // Race with the promise's rejection so a broken claim cannot hang the test.
    await Promise.race([started, running]);
    try {
      assert.equal((await classify(first.caseId)).status, "in-progress");
    } finally { finish(); }
    const saved = await running;
    assert.equal(saved.status, "stored");
    if (saved.status !== "stored") throw new Error("Expected a stored proposal");
    posted = saved.proposalId;
    assert.equal(calls, 1);
    const reuse = await classify(first.caseId);
    assert.deepEqual(reuse, { status: "reused", proposalId: posted });
    const item = (await (await fetchApi(casePath)).json()).item as EditorialCase;
    assert.deepEqual(item.proposals[0].envelope.proposal.evidence.requirements, evidence.requirements);
    assert.equal(item.proposals[0].envelope.citations.classification[0].ref, "duty:1");
    assert.equal(item.proposals[0].envelope.proposal.producer.actorId, (await editorialIntake(producer).input(first.caseId))?.producerActorId);
    const post = (body: unknown, key: string, token = editorToken) => fetchApi(casePath + "/reviews", token, {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": key, "x-editor-id": "forged" }, body: JSON.stringify(body),
    });
    const command = { ...reviewCommand(item, posted), verifiedApplyUrl: vacancy.applyUrl };
    assert.equal((await post(command, "public", publicToken)).status, 403);
    assert.equal((await post({ ...command, actorId: "forged" }, "forged")).status, 400);
    assert.equal((await post(command, "first")).status, 201);
    assert.equal((await post(command, "first")).status, 200);
    assert.equal((await post(command, "stale-review")).status, 409);
    for (const [index, action] of ["reject", "request-evidence", "correct"].entries()) {
      const current = (await (await fetchApi(casePath)).json()).item as EditorialCase;
      assert.equal((await post({ ...reviewCommand(current, posted), action,
        eligibility: action === "correct" ? "in-scope" : "needs-review",
        correction: action === "correct" ? current.proposals[0].envelope.proposal.result : undefined,
        verifiedApplyUrl: action === "correct" ? vacancy.applyUrl : undefined,
      }, `decision-${index}`)).status, 201);
    }
    const final = (await (await fetchApi(casePath)).json()).item as EditorialCase;
    assert.equal(final.decisions.length, 4);
    assert.ok(final.decisions.every(row => row.actor_id === actor));
    assert.equal(final.current?.publication_readiness, "requires-separate-publication-approval");
    assert.equal((await publicPool.query("SELECT * FROM acd.public_jobs WHERE opportunity_id = $1", [first.caseId])).rowCount, 0);
  });

  await t.test("five shadow cycles record reuse, changes, duplicate and unsuccessful collection, and recover interrupted staging", async () => {
    const summaries = [];
    const readCurrent = async () => {
      const { rows: [active] } = await admin.query<{ id: string; projection_date: string }>(`
        SELECT b.id, to_char(b.projection_date,'YYYY-MM-DD') AS projection_date
        FROM acd.reconciled_selection s JOIN acd.board_snapshots b ON b.id=s.snapshot_id
      `);
      const records = (await admin.query<{ payload: Opportunity }>(
        "SELECT payload FROM acd.opportunity_revisions WHERE snapshot_id = $1 ORDER BY ordinal", [active.id],
      )).rows.map(row => row.payload);
      const members = (await admin.query<{ section: string; opportunity_id: string }>(
        "SELECT section, opportunity_id FROM acd.board_memberships WHERE snapshot_id=$1 ORDER BY ordinal", [active.id],
      )).rows;
      const redirects = Object.fromEntries((await admin.query<{ original_slug: string; destination_slug: string }>(
        "SELECT original_slug, destination_slug FROM acd.url_aliases WHERE snapshot_id=$1", [active.id],
      )).rows.map(row => [row.original_slug, row.destination_slug]));
      const ids = (section: string) => members.filter(row => row.section === section).map(row => row.opportunity_id);
      return { id: active.id, sourceCommit: randomBytes(20).toString("hex"), projectionDate: active.projection_date, records,
        boards: { Jobs: ids("Jobs"), Programmes: ids("Programmes"), "Open Applications": ids("Open Applications") }, redirects };
    };
    let revision = first.revisionId;
    const changedDuties = { ...evidence, responsibilities: ["Underwrite a revised private credit portfolio in Kenya."] };
    let addedId = "";
    for (let cycle = 1; cycle <= 5; cycle++) {
      const current = await readCurrent();
      const update: SourceSnapshot = { sourceCommit: current.sourceCommit, projectionDate: current.projectionDate,
        records: current.records, boards: current.boards, redirects: current.redirects };
      const summary = { cycle, observed: 0, newCatalogueJobs: 0, duplicates: 0, proposalsReused: 0,
        proposalsRequired: 0, queueSize: 0, errors: [] as string[] };
      if (cycle === 1) {
        const template = current.records.find(job => current.boards.Jobs.includes(job.id))!;
        addedId = "PHASE4-" + randomUUID();
        update.records = [...current.records, { ...template, id: addedId, slug: "phase4-" + randomUUID() }];
        update.boards = { ...current.boards, Jobs: [...current.boards.Jobs, addedId] };
        assert.equal((await ingest(handoff)).disposition, "already-exists");
        summary.observed++; summary.duplicates++; summary.newCatalogueJobs++;
        assert.equal((await classify(first.caseId)).status, "reused");
        summary.proposalsReused++;
      }
      if (cycle === 2) {
        const changed = await ingest({ ...handoff, evidence: changedDuties, captureKey: "duties", previousRevisionId: revision });
        revision = changed.revisionId;
        assert.equal((await editor.inspect(first.caseId))?.current?.review_status, "source-changed");
        assert.equal((await classify(first.caseId)).status, "stored");
        summary.observed++; summary.proposalsRequired++;
      }
      if (cycle === 3) {
        const changed = await ingest({ ...handoff, evidence: changedDuties, captureKey: "deadline", previousRevisionId: revision,
          vacancy: { ...vacancy, deadline: "2099-01-01", applicationRouteStatus: "unknown" } });
        revision = changed.revisionId;
        assert.equal((await classify(first.caseId)).status, "reused");
        summary.observed++; summary.proposalsReused++;
      }
      if (cycle === 4) {
        const failedSource = registry.sources.find(item => item.id === "acumen-greenhouse-pilot") ?? source;
        const failure = reportCollectionFailure({ sourceId: failedSource.id, outcome: "inaccessible",
          note: "Offline reproduction of inaccessible source coverage" }, registry);
        summary.errors.push(`${failure.sourceId}:${failure.issueCode}`);
        assert.equal((await editor.inspect(first.caseId))?.decisions.length, 4);
        const expired = await ingest({ ...handoff, vacancy: { ...vacancy, sourceKey: "expiry-" + randomUUID(), deadline: "2020-01-01" } });
        assert.equal((await classify(expired.caseId)).status, "skipped");
        summary.observed++;
      }
      if (cycle === 5) {
        await ingest({ ...handoff, evidence: changedDuties, captureKey: "withdraw", previousRevisionId: revision, availability: "withdrawn" });
        assert.equal((await classify(first.caseId)).status, "skipped");
        summary.observed++;
        const failure = await runShadowCycle(admin, { ...update, boards: { ...update.boards, Jobs: [...update.boards.Jobs, addedId] } });
        assert.equal(failure.outcome, "failed");
        assert.equal((await readCurrent()).id, current.id);
        summary.errors.push("interrupted-stage-rolled-back");
      }
      const staged = await runShadowCycle(admin, update);
      assert.equal(staged.outcome, "staged");
      assert.equal((await runShadowCycle(admin, update)).snapshotId, staged.snapshotId);
      await selectActiveSnapshot(admin, staged.snapshotId!);
      const queue = await editor.queue(null, 100);
      let last = queue;
      summary.queueSize = queue.length;
      while (last.length === 100) {
        last = await editor.queue(last.at(-1)!.id, 100);
        summary.queueSize += last.length;
      }
      summaries.push(summary);
    }
    assert.equal((await editor.inspect(first.caseId))?.decisions.length, 4);
    t.diagnostic(JSON.stringify({ realAgentA, registeredSourceId: source.id, cycles: summaries, scheduled: false }));
  });

  await t.test("conflicting outcomes, mandatory Investment Legal and ambiguous failures remain private", async () => {
    const legal = await ingest({ ...handoff, vacancy: { ...vacancy, sourceKey: "legal-" + randomUUID(), title: "Investment Legal Counsel" },
      investmentLegalReview: true, evidence: { ...evidence, responsibilities: ["Draft and negotiate private credit financing agreements for investments in Kenya."] } });
    const mapped = await classify(legal.caseId, { legal: true });
    const alternate = await classify(legal.caseId, { legal: true, unresolved: true, alternate: true });
    assert.equal(mapped.status, "stored");
    assert.equal(alternate.status, "stored");
    if (mapped.status !== "stored") throw new Error("Expected mapped case");
    const item = (await editor.inspect(legal.caseId))!;
    assert.equal(item.current?.conflicting, true);
    assert.equal(item.current?.legal_required, true);
    await assert.rejects(editor.review(reviewCommand(item, mapped.proposalId), "missing-legal"), /Mandatory Investment Legal/);
    await editor.review({ ...reviewCommand(item, mapped.proposalId), legalReviewAcknowledged: true }, "legal-reviewed");
    const interrupted = await ingest({ ...handoff, vacancy: { ...vacancy, sourceKey: "interrupted-" + randomUUID() } });
    let failedCalls = 0;
    const run = () => classifyEditorialCase(producer, interrupted.caseId, adapter, async () => {
      failedCalls++;
      throw new Error("Mocked ambiguous transport result");
    });
    await assert.rejects(run(), /ambiguous/);
    assert.equal((await run()).status, "held");
    assert.equal(failedCalls, 1);
    const pending = { ...handoff, vacancy: { ...vacancy, sourceKey: "changed-while-running-" + randomUUID() } };
    const original = await ingest(pending);
    await assert.rejects(classifyEditorialCase(producer, original.caseId, adapter, async ({ packet }) => {
      await ingest({ ...pending, previousRevisionId: original.revisionId, captureKey: "updated-in-flight",
        evidence: { ...evidence, responsibilities: ["Assess a different credit portfolio in Kenya."] } });
      return mockResponse(packet);
    }), /Stale editorial source/);
    assert.equal((await editor.inspect(original.caseId))?.proposals.length, 0);
    assert.equal((await classify(original.caseId)).status, "stored");
  });

  await t.test("retained listing facts remain audit-only and replay preserves sealed captures", async () => {
    const input = { ...handoff, vacancy: { ...vacancy, sourceKey: "retained-" + randomUUID(),
      applyUrl: undefined, applicationRouteStatus: "unknown" as const } };
    const retainedListing = { sourceId: "original-feed", observedAt: "2026-11-29T10:00:00Z",
      deadline: "2026-12-31", applicationUrl: "https://example.invalid/recorded-apply" };
    const read = async (id: string) => (await admin.query(
      "SELECT payload, source_revision FROM acd.editorial_discovery_revisions WHERE id = $1", [id],
    )).rows[0];
    const legacy = await ingest(input);
    const legacyPayload = await read(legacy.revisionId);
    assert.deepEqual(await ingest({ ...input, retainedListing }),
      { ...legacy, disposition: "already-exists" });
    assert.deepEqual(await read(legacy.revisionId), legacyPayload);
    await assert.rejects(ingest({ ...input, retainedListing, vacancy: { ...input.vacancy, title: "Different role" } }),
      /capture key reused with conflicting data/);

    const next = { ...input, captureKey: "retained", previousRevisionId: legacy.revisionId, retainedListing };
    const revision = await ingest(next);
    const { payload, source_revision } = await read(revision.revisionId);
    assert.deepEqual(payload.provenance.retainedListing, retainedListing);
    assert.equal(payload.provenance.officialDeadline, undefined);
    assert.equal(payload.deadlineDate, undefined);
    assert.equal(payload.applyUrl, undefined);
    assert.equal(payload.availability, "unverified");
    assert.equal(source_revision, legacyPayload.source_revision);
    assert.deepEqual(await ingest(next), { ...revision, disposition: "already-exists" });
    await assert.rejects(ingest({ ...next, retainedListing: { ...retainedListing, deadline: "2027-01-01" } }),
      /capture key reused with conflicting data/);
    await assert.rejects(ingest({ ...next, retainedListing: { ...retainedListing, observedAt: "2026-11-29" } }),
      /Invalid discovery/);
  });
});
