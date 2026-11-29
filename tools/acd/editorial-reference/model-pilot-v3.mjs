import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ACD_V2_TAXONOMY_VERSION } from "../../../src/contracts/acd-v2.ts";
import { digest } from "./evaluate-holdout-v11.mjs";
import { prepareEvaluationAttempt, validateConfig } from "./model-evaluation-v1.mjs";
import { makePhase3Body, PHASE3_MODEL, PHASE3_PROMPT, PHASE3_VALIDATOR } from "./classification-pilot-v3.ts";
import dataset from "./phase3-adjudication-inputs.json" with { type: "json" };

const config = validateConfig({
  model: PHASE3_MODEL, budgetUsd: 2, inputUsdPerMillion: 0.75, outputUsdPerMillion: 4.5,
  maxCases: 26, maxAttemptsPerCase: 2, maxOutputTokens: 4096, timeoutMs: 45000,
});

export function createPhase3Plan() {
  assert.equal(dataset.cases.length, config.maxCases);
  assert.equal(new Set(dataset.cases.map(row => row.input.id)).size, config.maxCases);
  const cases = dataset.cases.map(({ input, ...source }) => {
    const evidenceRevision = digest(input);
    const sourceRevision = digest({
      archiveRevision: source.archiveRevision ?? null,
      alternateArchiveRevision: source.alternateArchiveRevision ?? null,
      evidenceRevision,
    });
    const request = { input, sourceRevision, evidenceRevision, investmentLegalReview: false };
    return { ...prepareEvaluationAttempt(request, makePhase3Body(request, config), config), source };
  });
  const maxSpendNanoUsd = Math.floor(config.budgetUsd * 1e9);
  const expectedMaximumReserveNanoUsd = config.maxAttemptsPerCase * cases.reduce((sum, row) => sum + row.reserveNanoUsd, 0);
  assert.ok(expectedMaximumReserveNanoUsd <= maxSpendNanoUsd);
  const plan = {
    status: "proposed-requires-adjudication-and-explicit-approval",
    protocol: "acd-editorial-pilot/2.0.0-proposed",
    promptVersion: PHASE3_PROMPT, validatorVersion: PHASE3_VALIDATOR,
    taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
    datasetDigest: digest(dataset), archiveRef: dataset.archiveRef,
    evaluationCodeDigest: digest([
      "classification-pilot-v2.ts", "classification-pilot-v3.ts", "model-pilot-v3.mjs", "model-evaluation-v1.mjs",
    ].map(file => readFileSync(new URL(file, import.meta.url), "utf8"))),
    provider: "openai-responses", reasoning: "medium", config, maxSpendNanoUsd,
    maxRequests: cases.length * config.maxAttemptsPerCase, expectedMaximumReserveNanoUsd,
    cases: cases.map(({ request, source, requestDigest, inputTokenCeiling, reserveNanoUsd }) => ({
      id: request.input.id, ...source, sourceRevision: request.sourceRevision, evidenceRevision: request.evidenceRevision,
      requestDigest, inputTokenCeiling, reserveNanoUsd,
    })),
  };
  return { config, cases, manifest: { ...plan, approvalDigest: digest(plan) } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw new Error("Phase 3 only supports offline manifest generation");
  console.log(JSON.stringify(createPhase3Plan().manifest, null, 2));
}
