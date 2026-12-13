import { agentAAdapter } from "../backend/classification-integration.ts";
import { ACD_V2_TAXONOMY_VERSION } from "../../../src/contracts/acd-v2.ts";
import { digest } from "./evaluate-holdout-v11.mjs";
import { prepareEvaluationAttempt, validateConfig } from "./model-evaluation-v1.mjs";
import {
  calibrationReviewDecoder, CALIBRATION_REVIEW_PROMPT, CALIBRATION_REVIEW_VALIDATOR,
} from "./classification-calibration-review.ts";

const config = Object.freeze(validateConfig({
  model: calibrationReviewDecoder.PHASE3_MODEL,
  budgetUsd: 1,
  inputUsdPerMillion: 0.75,
  outputUsdPerMillion: 4.5,
  maxCases: 15,
  maxAttemptsPerCase: 1,
  maxOutputTokens: 4096,
  timeoutMs: 45_000,
}));
const adapter = agentAAdapter(calibrationReviewDecoder, config.maxOutputTokens);
const sha256 = /^[a-f0-9]{64}$/;
const sourceRevision = /^classification-v1:[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const inputFields = ["opportunityId", "sourceRevision", "evidenceRevision", "evidence", "title",
  "company", "sourceUrl", "boardSection", "investmentLegalReview", "excerpts", "producerActorId"];
const matches = (pattern, value) => typeof value === "string" && pattern.test(value);

function exactFields(value, fields) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function officialHttps(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}

/** Compile the fixed sealed-run export offline. No database, provider or filesystem access. */
export function buildHostedEditorialPlan(batch) {
  if (!exactFields(batch, ["day", "inputHash", "cases"]) || batch.day !== "2026-12-13" ||
      !matches(sha256, batch.inputHash) || !Array.isArray(batch.cases) || batch.cases.length !== config.maxCases) {
    throw new Error("Supply the 15-case sealed 13 December operational export");
  }

  const cases = batch.cases.map(row => {
    const { input } = row ?? {};
    if (!exactFields(row, ["observedRevisionId", "revisionId", "recordRevision", "proposalSetRevision", "verifiedApplyUrl", "availability", "input"]) ||
        !matches(uuid, row.observedRevisionId) || !matches(uuid, row.revisionId) ||
        !matches(sha256, row.recordRevision) || !matches(sha256, row.proposalSetRevision) ||
        !["active", "expired", "closed", "uncertain"].includes(row.availability) ||
        (!officialHttps(row.verifiedApplyUrl) && (row.availability === "active" || row.verifiedApplyUrl !== null)) ||
        !exactFields(input, inputFields) ||
        typeof input.opportunityId !== "string" || !input.opportunityId.startsWith("discovery:") ||
        !matches(uuid, input.opportunityId.slice("discovery:".length)) ||
        !matches(sourceRevision, input.sourceRevision) || !matches(sha256, input.evidenceRevision) || !officialHttps(input.sourceUrl) ||
        input.boardSection !== "Jobs" || typeof input.investmentLegalReview !== "boolean" ||
        !exactFields(input.evidence, ["summary", "aboutRole", "responsibilities", "requirements"]) ||
        !Array.isArray(input.evidence.responsibilities) || input.evidence.responsibilities.some(duty => typeof duty !== "string")) {
      throw new Error("Operational export contains a malformed case, unverified Apply URL or unexpected field");
    }
    const { verifiedApplyUrl, observedRevisionId, revisionId, recordRevision, proposalSetRevision, availability } = row;
    const { sourceUrl, opportunityId, sourceRevision: capturedSourceRevision, evidenceRevision } = input;
    const hasDutyEvidence = input.evidence.responsibilities.some(duty => /\p{L}.*\s.*\p{L}/u.test(duty.replace(/\s+/g, " ").trim()));
    const binding = { id: opportunityId, observedRevisionId, revisionId, sourceRevision: capturedSourceRevision, evidenceRevision,
      recordRevision, proposalSetRevision, availability, verifiedApplyDigest: digest(verifiedApplyUrl), sourceUrlDigest: digest(sourceUrl) };
    if (availability !== "active") return { hasDutyEvidence, binding };

    const { request, inferenceKey } = adapter.prepare(input);
    return {
      ...prepareEvaluationAttempt(request.packet, request.body, config),
      hasDutyEvidence,
      binding: { ...binding, inferenceKey },
    };
  }).sort((a, b) => a.binding.id.localeCompare(b.binding.id));

  if (new Set(cases.map(item => item.binding.id)).size !== config.maxCases ||
      new Set(cases.map(item => item.binding.observedRevisionId)).size !== config.maxCases ||
      new Set(cases.map(item => item.binding.revisionId)).size !== config.maxCases) {
    throw new Error("The sealed run must contain 15 distinct case and revision IDs");
  }

  const activeCases = cases.filter(row => row.binding.availability === "active");
  const expectedMaximumReserveNanoUsd = activeCases.reduce((sum, row) => sum + row.reserveNanoUsd, 0);
  if (expectedMaximumReserveNanoUsd > config.budgetUsd * 1e9) throw new Error("Batch exceeds the proposed cost ceiling");
  const missingDutyEvidence = activeCases.filter(row => !row.hasDutyEvidence).length;
  const uncertainAvailability = cases.filter(row => row.binding.availability === "uncertain").length;
  const status = uncertainAvailability ? "held-uncertain-availability" : missingDutyEvidence ? "held-missing-duty-evidence" :
    activeCases.length ? "requires-explicit-approval" : "no-active-cases";
  const ready = status === "requires-explicit-approval";
  const maxSpendNanoUsd = ready ? expectedMaximumReserveNanoUsd : 0;
  const runConfig = { ...config, budgetUsd: maxSpendNanoUsd / 1e9 };
  const manifest = {
    protocol: "acd-hosted-editorial-review/1.0.0", status,
    cohort: "hosted-operational-shadow", day: batch.day, inputHash: batch.inputHash,
    provider: "openai-responses", config: runConfig, missingDutyEvidence, uncertainAvailability,
    maxSpendNanoUsd, expectedMaximumReserveNanoUsd,
    prompt: CALIBRATION_REVIEW_PROMPT, validator: CALIBRATION_REVIEW_VALIDATOR, taxonomy: ACD_V2_TAXONOMY_VERSION,
    cases: cases.map(({ binding, hasDutyEvidence, requestDigest, inputTokenCeiling, reserveNanoUsd }) =>
      ({ ...binding, hasDutyEvidence, requestDigest, inputTokenCeiling, reserveNanoUsd })),
  };
  return { config: runConfig, cases: activeCases, manifest: { ...manifest, approvalDigest: ready ? digest(manifest) : null } };
}
