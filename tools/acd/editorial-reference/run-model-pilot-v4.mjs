import assert from "node:assert/strict";
import { lstat, mkdir, open, readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createPhase3Plan } from "./model-pilot-v3.mjs";
import proposed from "./pilot-plan-v3.proposed.json" with { type: "json" };
import { decodePhase3Proposal } from "./classification-pilot-v3.ts";
import { digest } from "./evaluate-holdout-v11.mjs";
import { runModelEvaluation } from "./model-evaluation-v1.mjs";

const cacheRate = 0.075;
const fatalStatuses = [401, 402, 403, 429];
const fatalCodes = new Set([
  "invalid_api_key", "insufficient_quota", "billing_hard_limit_reached", "billing_not_active",
  "account_deactivated", "rate_limit_exceeded", "payment_required", "insufficient_credits",
]);

export function executionPlan() {
  const base = createPhase3Plan();
  assert.deepEqual(base.manifest, proposed);
  const { approvalDigest: phase3Digest, ...source } = proposed;
  const candidate = {
    ...source, status: "requires-explicit-approval",
    protocol: "acd-editorial-pilot/2.0.0",
    phase3Digest, cachedInputUsdPerMillion: cacheRate,
    stopHttpStatuses: fatalStatuses,
    executionCodeDigest: digest(readFileSync(new URL(import.meta.url), "utf8")),
  };
  return { ...base, manifest: { ...candidate, approvalDigest: digest(candidate) } };
}

function meter(value) {
  if (!value?.usage) return null;
  const inputTokens = value.usage.input_tokens;
  const outputTokens = value.usage.output_tokens;
  const cachedTokens = value.usage.input_tokens_details?.cached_tokens ?? 0;
  const reasoningTokens = value.usage.output_tokens_details?.reasoning_tokens ?? 0;
  if (![inputTokens, outputTokens, cachedTokens, reasoningTokens].every(v => Number.isSafeInteger(v) && v >= 0) ||
      cachedTokens > inputTokens || reasoningTokens > outputTokens) return null;
  const pricedNanoUsd = (inputTokens - cachedTokens) * 750 + cachedTokens * 75 + outputTokens * 4500;
  if (!Number.isSafeInteger(pricedNanoUsd)) return null;
  return { inputTokens, outputTokens, cachedTokens, reasoningTokens, pricedNanoUsd };
}

export function summarizeExecution(events) {
  const start = events[0];
  if (start?.event !== "run-start" || start.manifest.approvalDigest !== executionPlan().manifest.approvalDigest)
    throw new Error("Journal does not match the locked execution manifest");
  assert.deepEqual(start.manifest, executionPlan().manifest);
  const usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, reasoningTokens: 0, pricedNanoUsd: 0 };
  const attempts = events.filter(e => e.event === "attempt-start");
  const responses = events.filter(e => e.event === "provider-response");
  for (const event of responses) {
    if (event.usage) for (const key of Object.keys(usage)) usage[key] += event.usage[key];
  }
  const end = events.at(-1);
  return {
    attempts: attempts.length, providerResponses: responses.length,
    attemptsWithReportedUsage: responses.filter(e => e.usage).length,
    potentiallyUnmeteredAttempts: attempts.length - responses.length +
      responses.filter(e => ((e.status >= 200 && e.status < 300) || e.status >= 500) && !e.usage).length,
    completed: end.event === "run-end", stop: end.event === "run-end" ? end.stop : "interrupted",
    providerStop: responses.find(e => e.fatal)?.status ?? null,
    planned: start.manifest.cases.length, validated: end.validated ?? events.filter(e => e.event === "case-result" && e.outcome === "validated").length,
    reservedNanoUsd: attempts.at(-1)?.totalReservedNanoUsd ?? 0, usage: { ...usage, totalTokens: usage.inputTokens + usage.outputTokens }, pricedUsd: usage.pricedNanoUsd / 1e9,
  };
}

export async function executeApprovedEvaluation({
  approvalDigest, budget, apiKey, fetchImpl, journalDirectory, sleep, now,
}) {
  const plan = executionPlan();
  if (approvalDigest !== plan.manifest.approvalDigest || budget !== plan.config.budgetUsd.toFixed(2))
    throw new Error("Exact execution manifest digest and budget approval required");
  if (typeof apiKey !== "string" || !apiKey.trim() || typeof fetchImpl !== "function")
    throw new Error("Dedicated evaluation credential and transport required");
  await mkdir(journalDirectory, { mode: 0o700, recursive: true });
  const directory = await lstat(journalDirectory);
  if (!directory.isDirectory() || (directory.mode & 0o077)) throw new Error("Journal directory must be private");
  const journalPath = join(journalDirectory, `phase4-${approvalDigest}.jsonl`);
  const file = await open(journalPath, "wx", 0o600);
  const events = [];
  try {
    const parent = await open(journalDirectory, "r");
    try { await parent.sync(); } finally { await parent.close(); }
    const journal = async event => {
      const serialized = JSON.stringify(event);
      if (serialized.includes(apiKey)) throw new Error("Credential appeared in evaluation output");
      await file.appendFile(serialized + "\n");
      await file.sync();
      events.push(event);
    };
    const guardedFetch = async (url, options) => {
      const response = await fetchImpl(url, options);
      const text = await response.text();
      let payload;
      try { payload = JSON.parse(text); } catch {}
      const codes = [payload?.error?.code, payload?.error?.type];
      const fatal = fatalStatuses.includes(response.status) || codes.some(code => fatalCodes.has(code));
      const errorCode = codes.find(code => fatalCodes.has(code)) ?? null;
      const usage = meter(payload);
      await journal({
        event: "provider-response", id: events.at(-1).id, attempt: events.at(-1).attempt,
        status: response.status, fatal, errorCode, usage, body: text.replaceAll(apiKey, "[redacted]"),
      });
      if (fatal || (response.ok && !usage)) throw new Error("Provider stopped or returned unverifiable usage");
      return new Response([204, 205, 304].includes(response.status) ? null : text, {
        status: response.status, headers: response.headers,
      });
    };
    await runModelEvaluation(plan, { apiKey, fetchImpl: guardedFetch, journal, sleep, now, decodeProposal: decodePhase3Proposal });
    return { journalPath, ...summarizeExecution(events) };
  } finally {
    await file.close();
  }
}

export async function readExecutionJournal(path) {
  const text = await readFile(path, "utf8");
  const lines = text.split("\n");
  // Only complete, fsynced records are authoritative after an interruption.
  lines.pop();
  return summarizeExecution(lines.map(line => JSON.parse(line)));
}

async function main() {
  const { values } = parseArgs({ options: {
    "execute-approved": { type: "string" }, "approve-budget": { type: "string" }, "review-log": { type: "string" },
  } });
  if (values["review-log"]) {
    if (Object.keys(values).length !== 1) throw new Error("Journal review requires only --review-log");
    console.log(JSON.stringify(await readExecutionJournal(values["review-log"]), null, 2));
    return;
  }
  if (!Object.keys(values).length) {
    console.log(JSON.stringify({ mode: "dry-run", externalCalls: 0, ...executionPlan().manifest }, null, 2));
    return;
  }
  const result = await executeApprovedEvaluation({
    approvalDigest: values["execute-approved"], budget: values["approve-budget"],
    apiKey: process.env.ACD_MODEL_EVAL_OPENAI_KEY, fetchImpl: globalThis.fetch,
    journalDirectory: fileURLToPath(new URL("./generated/phase4-journals/", import.meta.url)),
  });
  console.log(JSON.stringify(result, null, 2));
  if (result.stop) process.exitCode = 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
