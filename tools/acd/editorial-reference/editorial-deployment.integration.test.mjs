import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import * as decoder from "./classification-pilot-v3.ts";

const adapter = new URL("../backend/classification-integration.ts", import.meta.url);
const backend = file => import(new URL(`../backend/${file}.ts`, import.meta.url).href);

function mockResponse(packet) {
  const evidenceIds = ["duty:1"];
  return {
    opportunityId: packet.input.id, sourceRevision: packet.sourceRevision, evidenceRevision: packet.evidenceRevision,
    eligibility: { decision: "in-scope", financialWork: "direct-finance", reason: "Mock credit work", evidenceIds },
    geography: { finding: "african-location", reason: "Mock location evidence", evidenceIds: ["country"] },
    legal: { finding: "not-primary-legal", evidenceIds: [] },
    classification: { kind: "mapped", areaId: "private-markets", subcategoryId: "private-credit",
      jobFunction: "Risk & Underwriting", reason: "Mock credit analysis", evidenceIds },
    uncertainty: [],
  };
}

if (process.argv[2] === "--claim-worker") {
  const [, , , caseId, mode] = process.argv;
  const [{ localPool }, { agentAAdapter, classifyEditorialCase }] = await Promise.all([
    backend("local"), backend("classification-integration"),
  ]);
  const pool = localPool();
  try {
    const result = await classifyEditorialCase(pool, caseId, agentAAdapter(decoder, 4096), async ({ packet }) => {
      assert.notEqual(mode, "no-send", "A duplicate reached the provider callback");
      process.send("entered-mock");
      if (mode === "interrupted") await once(process, "message");
      return mockResponse(packet);
    });
    process.send(result);
  } catch (error) {
    process.send({ error: error.code ?? "worker-error" });
  } finally {
    await pool.end();
    process.disconnect();
  }
} else {
  const available = existsSync(adapter) && Boolean(process.env.ACD_PHASE1_DATABASE_URL);
  if (process.env.ACD_REQUIRE_FINAL_EDITORIAL_INTEGRATION === "1") assert.ok(available, "Combined checkout and disposable database required");

  test("durable cross-worker claim and producer attribution in the combined checkout", { skip: !available, timeout: 20_000 }, async t => {
    const [{ localPool }, { migrate }, { restrictedLogin }, { recordDiscovery }, { editorialIntake, editorialWorkflow },
      { agentAAdapter, classifyEditorialCase }] = await Promise.all([
      "local", "database", "test-db", "discovery", "editorial", "classification-integration",
    ].map(backend));
    const admin = localPool();
    const logins = [];
    const children = new Set();
    t.after(async () => {
      for (const child of children) child.kill("SIGKILL");
      try { for (const login of logins.reverse()) await login.close(); }
      finally { await admin.end(); }
    });
    await migrate(admin);
    async function login(role, actor) {
      const connection = await restrictedLogin(admin, role, actor ? `final-review-${randomUUID()}` : undefined);
      logins.push(connection);
      return connection.pool;
    }
    const producer = await login("acd_phase1_proposer", true);
    const replacement = await login("acd_phase1_proposer", true);
    const unbound = await login("acd_phase1_proposer");
    const editor = await login("acd_phase3_editor", true);
    const reader = await login("acd_phase1_reader");

    const getCase = async (responsibilities = ["Review borrower cash flows."]) => (await recordDiscovery(admin, {
      sourceId: "final-review-mock-source", sourceKey: randomUUID(), captureKey: "initial",
      previousRevisionId: null, title: "Credit analyst", company: "Mock employer",
      sourceUrl: "https://example.invalid/vacancy", applyUrl: "https://example.invalid/apply",
      country: "Kenya", locationDisplay: "Nairobi", availability: "available",
      investmentLegalReview: false,
      evidence: { summary: "Credit work", aboutRole: "", responsibilities,
        requirements: ["CFA qualification preferred."] },
    })).caseId;
    const model = agentAAdapter(decoder, 4096);
    function worker(caseId, mode, pool = producer) {
      const child = fork(fileURLToPath(import.meta.url), ["--claim-worker", caseId, mode], {
        execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"],
        env: { ...process.env, ACD_PHASE1_DATABASE_URL: pool.options.connectionString },
      });
      children.add(child);
      const messages = [];
      child.on("message", message => messages.push(message));
      const exit = once(child, "exit").then(([code, signal]) => {
        children.delete(child);
        return { code, signal, messages };
      });
      return { child, exit, first: () => Promise.race([
        messages.length ? Promise.resolve(messages[0]) : once(child, "message").then(([value]) => value),
        exit.then(result => { assert.fail(`Worker exited before claiming: ${result.code ?? result.signal}`); }),
      ]) };
    }
    const gone = await getCase();
    const active = worker(gone, "interrupted");
    assert.equal(await active.first(), "entered-mock");
    assert.deepEqual((await worker(gone, "no-send").exit).messages, [{ status: "in-progress" }]);
    assert.deepEqual((await worker(gone, "no-send", replacement).exit).messages, [{ error: "23505" }]);
    active.child.kill("SIGKILL");
    assert.equal((await active.exit).signal, "SIGKILL");
    assert.deepEqual((await worker(gone, "no-send").exit).messages, [{ status: "in-progress" }]);

    const complete = await getCase();
    const stored = await worker(complete, "complete").exit;
    assert.equal(stored.messages[0], "entered-mock");
    assert.equal(stored.messages[1].status, "stored");
    assert.deepEqual((await worker(complete, "no-send").exit).messages,
      [{ status: "reused", proposalId: stored.messages[1].proposalId }]);
    assert.deepEqual((await worker(complete, "no-send", replacement).exit).messages, [{ error: "23505" }]);

    for (const forbidden of [reader, editor, unbound]) {
      await assert.rejects(classifyEditorialCase(forbidden, complete, model, assert.fail), { code: "42501" });
    }
    for (const forbidden of [producer, reader]) {
      await assert.rejects(editorialWorkflow(forbidden).inspect(complete), { code: "42501" });
    }
    assert.equal((await reader.query("SELECT * FROM acd.public_jobs WHERE opportunity_id = $1", [complete])).rowCount, 0);
    const sparse = await getCase([]);
    assert.deepEqual(await classifyEditorialCase(producer, sparse, model, assert.fail),
      { status: "skipped", reason: "missing-duty-evidence" });
    const packet = await editorialIntake(producer).input(complete);
    const { request } = model.prepare(packet);
    const supplied = JSON.parse(request.body.input[1].content);
    assert.ok(!JSON.stringify(supplied).includes("CFA qualification preferred"));
    const envelope = model.decode(packet, request, mockResponse(request.packet));
    assert.deepEqual(envelope.proposal.evidence.requirements, ["CFA qualification preferred."]);
    assert.equal(envelope.proposal.result.classification.proposedBy, packet.producerActorId);
    await assert.rejects(editorialIntake(producer).submit({ ...envelope, proposal: {
      ...envelope.proposal, producer: { actorId: "forged-actor" },
    } }, "forged-actor"), { code: "22023" });
    await assert.rejects(editorialIntake(producer).submit({ ...envelope, proposal: {
      ...envelope.proposal, result: {
        ...envelope.proposal.result, classification: { ...envelope.proposal.result.classification, proposedBy: "forged-actor" },
      },
    } }, "forged-mapped-actor"), { code: "23514", constraint: "editorial_mapped_proposer_matches_actor" });
    assert.equal((await editorialWorkflow(editor).inspect(complete)).proposals.length, 1);
  });
}
