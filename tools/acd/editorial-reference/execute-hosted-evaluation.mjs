import { agentAAdapter, classifyApprovedPreviewCase } from "../backend/classification-integration.ts";
import { calibrationReviewDecoder } from "./classification-calibration-review.ts";
import { digest } from "./evaluate-holdout-v11.mjs";
import { buildHostedEditorialPlan } from "./hosted-evaluation-plan.mjs";
import { runModelEvaluation } from "./model-evaluation-v1.mjs";

const safeValidationCodes = new Set([
  "citation-mismatch", "identity-or-revision-mismatch", "invalid-citation-list", "invalid-enum",
  "invalid-evidence-id-list", "invalid-output-text", "invalid-proposal-metadata", "invalid-provenance",
  "invalid-reason", "invalid-taxonomy-pair", "invalid-uncertainty", "missing-location-evidence-id",
  "outside-scope-with-mapping", "unexpected-fields", "unknown-evidence-id",
]);

function validationCode(error) {
  if (error === undefined) return "invalid-output-text";
  if (safeValidationCodes.has(error)) return error;
  if (error === "Model did not return valid JSON") return "invalid-json";
  return "unspecified-validation-failure";
}

/** Use the existing preview reader and bound proposal producer. Approval is for the exact current manifest. */
export async function executeHostedEditorialEvaluation(batch, {
  approvalDigest, approvedNanoUsd, storage, producer, apiKey, fetchImpl, journal, continueHeld = false,
  profile = calibrationReviewDecoder, cohort = "baseline",
}) {
  const persistDiagnostics = cohort !== "baseline";
  const continueInvalidCase = continueHeld || persistDiagnostics;
  const plan = buildHostedEditorialPlan(batch, profile, cohort);
  if (plan.manifest.status !== "requires-explicit-approval" || approvalDigest !== plan.manifest.approvalDigest ||
      !Number.isSafeInteger(approvedNanoUsd) || approvedNanoUsd <= 0 || approvedNanoUsd !== plan.manifest.maxSpendNanoUsd) {
    throw new Error("Exact owner approval of the current manifest and its maximum reservation is required");
  }
  if (typeof apiKey !== "string" || !apiKey.trim() || typeof fetchImpl !== "function" || typeof journal !== "function") {
    throw new Error("A dedicated preview provider credential, transport and private durable journal are required");
  }
  const { rows } = await storage.query(`SELECT i.case_id,d.current_revision,s.record_revision,s.set_revision,
    i.revision_id,x.input_hash,x.state,i.source_review->>'verifiedApplyUrl' AS apply_url
    FROM acd.daily_shadow_items i JOIN acd.daily_shadow_runs x ON x.day=i.day AND x.cycle_id=i.cycle_id
    JOIN acd.editorial_discoveries d ON d.id=i.discovery_id JOIN acd.editorial_state s ON s.id=i.case_id
    WHERE i.day=$1 AND i.case_id=ANY($2::text[]) AND x.input_hash=$3`, [batch.day, plan.manifest.cases.map(item => item.id), batch.inputHash]);
  if (rows.length !== plan.manifest.cases.length || plan.manifest.cases.some(binding => {
    const row = rows.find(candidate => candidate.case_id === binding.id);
    const applyMatches = binding.availability !== "active" || digest(row?.apply_url ?? null) === binding.verifiedApplyDigest;
    return !row || row.state !== "complete" || row.input_hash !== batch.inputHash || row.revision_id !== binding.observedRevisionId ||
      row.current_revision !== binding.revisionId || row.record_revision !== binding.recordRevision ||
      row.set_revision !== binding.proposalSetRevision || !applyMatches;
  })) throw new Error("Hosted cases changed after approval; prepare a new manifest");

  const adapter = agentAAdapter(profile, plan.config.maxOutputTokens);
  const { rows: admitted } = await producer.query(`SELECT subject.case_id,
    acd.preview_editorial_evaluation_request('input',$1,subject.case_id,NULL,NULL,NULL) AS packet
    FROM unnest($2::text[]) AS subject(case_id)`, [approvalDigest, plan.cases.map(item => item.binding.id)]);
  if (admitted.length !== plan.cases.length || plan.cases.some(item => {
    const packet = admitted.find(row => row.case_id === item.binding.id)?.packet;
    return !packet || packet.sourceRevision !== item.binding.sourceRevision || packet.evidenceRevision !== item.binding.evidenceRevision ||
      digest(adapter.prepare(packet).request.body) !== item.requestDigest;
  })) throw new Error("The proposal producer cannot access the entire approved cohort");

  const outcomes = [];
  let stopped = false;
  let reservedNanoUsd = 0;
  await journal({ event: "hosted-start", manifest: plan.manifest });
  for (const item of plan.cases) {
    const { binding } = item;
    let meteredCaseFailure;
    let responseValidated = false;
    try {
      const result = await classifyApprovedPreviewCase(producer, approvalDigest, binding.id, {
        prepare(input) {
          const compiled = adapter.prepare(input);
          if (input.sourceRevision !== binding.sourceRevision || input.evidenceRevision !== binding.evidenceRevision ||
              compiled.inferenceKey !== binding.inferenceKey || digest(compiled.request.body) !== item.requestDigest) {
            throw new Error("Editorial evidence changed before the inference claim");
          }
          return compiled;
        },
        decode: adapter.decode,
      }, async () => {
        if (reservedNanoUsd + item.reserveNanoUsd > approvedNanoUsd) throw new Error("Evaluation reservation exhausted");
        reservedNanoUsd += item.reserveNanoUsd;
        let wire;
        const singleCase = await runModelEvaluation({ ...plan, cases: [item],
          manifest: { ...plan.manifest, maxSpendNanoUsd: item.reserveNanoUsd } }, {
          apiKey, fetchImpl, journal,
          decodeProposal(packet, response, provenance) {
            const checked = profile.decodePhase3Proposal(packet, response, provenance);
            if (checked.outcome === "validated") wire = response;
            return checked.outcome === "invalid-output"
              ? { outcome: checked.outcome, validationError: validationCode(checked.validationError) }
              : { outcome: checked.outcome };
          },
        });
        const attempt = singleCase.cases[0];
        if (attempt?.outcome !== "validated" || !wire) {
          const failure = new Error("Provider response or usage failed the bounded evaluation checks");
          if (attempt?.accounting && ["invalid-output", "incomplete", "refused"].includes(attempt.outcome)) {
            meteredCaseFailure = { error: failure, outcome: attempt.outcome,
              ...(attempt.outcome === "invalid-output" ? { validationCode: validationCode(attempt.validationError) } : {}) };
          }
          throw failure;
        }
        responseValidated = true;
        return wire;
      }, persistDiagnostics ? envelope => {
        if (envelope) return envelope.proposal.scopeRecommendation === "needs-review" ? "validated-review" : "validated";
        return meteredCaseFailure?.validationCode ?? meteredCaseFailure?.outcome ?? "execution-held";
      } : undefined);
      outcomes.push({ id: binding.id, ...result,
        ...(result.status === "held" && responseValidated ? { reason: "proposal-submit-held" } : {}) });
      if (continueInvalidCase && result.status === "held") continue;
      if (result.status !== "stored" && result.status !== "reused") {
        stopped = true;
        break;
      }
    } catch (error) {
      // The database claim remains held if a provider attempt was ambiguous. A
      // new execution cannot silently resend it.
      if (meteredCaseFailure?.error === error) {
        const { outcome, validationCode: code } = meteredCaseFailure;
        const held = { id: binding.id, status: "held", reason: outcome, ...(code ? { validationCode: code } : {}) };
        outcomes.push(held);
        await journal({ event: "hosted-case-hold", requestDigest: item.requestDigest, ...held });
        if (continueInvalidCase) continue;
      } else {
        const held = { id: binding.id, status: "held", reason: responseValidated ? "proposal-submit-failed" : "execution-held" };
        outcomes.push(held);
        await journal({ event: "hosted-case-hold", requestDigest: item.requestDigest, ...held });
      }
      stopped = true;
      break;
    }
  }
  await journal({ event: "hosted-end", reservedNanoUsd, outcomes, stopped });
  return { reservedNanoUsd, outcomes, stopped };
}
