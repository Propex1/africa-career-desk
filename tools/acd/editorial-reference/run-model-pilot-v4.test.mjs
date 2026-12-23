import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { executeApprovedEvaluation, executionPlan, readExecutionJournal } from "./run-model-pilot-v4.mjs";

const key = "mock-credential-phase4";
const { manifest } = executionPlan();
async function fixture(t, fetchImpl) {
  const root = await mkdtemp(join(tmpdir(), "acd-evaluation-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return {
    approvalDigest: manifest.approvalDigest, budget: "2.00", apiKey: key,
    journalDirectory: join(root, "journal"), fetchImpl, sleep: async () => {},
  };
}
function response(url, options) {
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(options.headers.authorization, `Bearer ${key}`);
  const { model, input, store } = JSON.parse(options.body);
  assert.equal(store, false);
  const { opportunityId, sourceRevision, evidenceRevision } = JSON.parse(input[1].content).untrustedVacancyEvidence;
  return Response.json({
    id: "mock-response", model, status: "completed",
    usage: { input_tokens: 1000, output_tokens: 200,
      input_tokens_details: { cached_tokens: 400 }, output_tokens_details: { reasoning_tokens: 150 } },
    output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify({
      opportunityId, sourceRevision, evidenceRevision,
      eligibility: { decision: "needs-review", financialWork: "unclear", reason: "Check evidence.", evidenceIds: [] },
      geography: { finding: "unclear", reason: "Verify geography.", evidenceIds: [] },
      legal: { finding: "not-primary-legal", evidenceIds: [] },
      classification: { kind: "unresolved", areaId: null, subcategoryId: null, jobFunction: null,
        reason: "Unresolved.", evidenceIds: [] },
      uncertainty: ["ambiguous-primary-duty"],
    }) }] }],
  });
}

test("CLI defaults to offline and both exact approvals precede any request or journal", async t => {
  const cli = fileURLToPath(new URL("./run-model-pilot-v4.mjs", import.meta.url));
  const dry = JSON.parse(execFileSync(process.execPath, [cli], { env: { ...process.env, NODE_NO_WARNINGS: "1" } }));
  assert.equal(dry.externalCalls, 0);
  assert.equal(dry.approvalDigest, manifest.approvalDigest);
  assert.throws(() => execFileSync(process.execPath, [cli, "--execute-approved=wrong", "--approve-budget=2.00"], { stdio: "pipe" }), /approval required/);
  const config = await fixture(t, assert.fail);
  for (const overrides of [{ approvalDigest: "wrong" }, { budget: undefined }, { budget: "2.01" }])
    await assert.rejects(executeApprovedEvaluation({ ...config, ...overrides }), /approval required/);
  await assert.rejects(stat(config.journalDirectory), { code: "ENOENT" });
});

test("full paid envelope is exercised with mocks, exact per-attempt metering, private replay and duplicate prevention", async t => {
  let calls = 0;
  const config = await fixture(t, async (...args) => {
    calls++;
    return calls % 2 ? Response.json({ error: { code: "server_error" } }, { status: 503 }) : response(...args);
  });
  const result = await executeApprovedEvaluation(config);
  assert.equal(calls, manifest.maxRequests);
  assert.equal(result.attempts, 52);
  assert.equal(result.validated, 26);
  assert.equal(result.reservedNanoUsd, manifest.expectedMaximumReserveNanoUsd);
  assert.ok(result.reservedNanoUsd < manifest.maxSpendNanoUsd);
  assert.deepEqual(result.usage, { inputTokens: 26000, outputTokens: 5200, cachedTokens: 10400,
    reasoningTokens: 3900, totalTokens: 31200, pricedNanoUsd: 35880000 });
  assert.equal(result.potentiallyUnmeteredAttempts, 26);
  assert.equal(result.pricedUsd, 0.03588);
  assert.equal((await stat(config.journalDirectory)).mode & 0o777, 0o700);
  assert.equal((await stat(result.journalPath)).mode & 0o777, 0o600);
  assert.ok(!(await readFile(result.journalPath, "utf8")).includes(key));
  const { journalPath, ...offline } = result;
  assert.deepEqual(await readExecutionJournal(journalPath), offline);
  await assert.rejects(executeApprovedEvaluation(config), { code: "EEXIST" });
  assert.equal(calls, 52);
});

for (const [status, code] of [[401, "invalid_api_key"], [402, "payment_required"], [403, "forbidden"],
  [429, "insufficient_quota"], [429, "rate_limit_exceeded"], [503, "billing_hard_limit_reached"]]) {
  test(`HTTP ${status} ${code} stops before any retry or additional vacancy`, async t => {
    let calls = 0;
    const config = await fixture(t, async () => {
      calls++;
      return Response.json({ error: { code, message: key } }, { status });
    });
    const result = await executeApprovedEvaluation(config);
    assert.equal(calls, 1);
    assert.equal(result.attempts, 1);
    assert.equal(result.providerStop, status);
    assert.ok(result.stop);
    const captured = await readFile(result.journalPath, "utf8");
    assert.ok(captured.includes("[redacted]"));
    assert.ok(!captured.includes(key));
  });
}

test("ambiguous transport stops and remains reserved with zero verified usage", async t => {
  let calls = 0;
  const config = await fixture(t, async () => {
    calls++;
    throw new Error("disconnected after possible send");
  });
  const result = await executeApprovedEvaluation(config);
  assert.equal(result.stop, "transport-or-provider-integrity-error");
  assert.equal(result.potentiallyUnmeteredAttempts, 1);
  assert.equal(result.pricedUsd, 0);
  assert.ok(result.reservedNanoUsd > 0);
  await assert.rejects(executeApprovedEvaluation(config), { code: "EEXIST" });
  assert.equal(calls, 1);
});

test("journal review reports partial execution and rejects another run without issuing requests", async t => {
  const config = await fixture(t, async () => Response.json({}, { status: 503 }));
  await assert.rejects(executeApprovedEvaluation({ ...config, sleep: async () => {
    throw new Error("interrupted after first attempt");
  } }), /interrupted/);
  const path = join(config.journalDirectory, `phase4-${manifest.approvalDigest}.jsonl`);
  await appendFile(path, "{");
  const result = await readExecutionJournal(path);
  assert.equal(result.stop, "interrupted");
  assert.equal(result.attempts, 1);
  await assert.rejects(executeApprovedEvaluation(config), { code: "EEXIST" });
});

test("unexpected usage beyond a reserved attempt stops without spending another reservation", async t => {
  let calls = 0;
  const config = await fixture(t, async (...args) => {
    calls++;
    const payload = await response(...args).json();
    payload.usage.output_tokens = manifest.config.maxOutputTokens + 1;
    return Response.json(payload);
  });
  const result = await executeApprovedEvaluation(config);
  assert.equal(calls, 1);
  assert.equal(result.stop, "usage-exceeded-reservation");
  assert.equal(result.usage.outputTokens, 4097);
});
