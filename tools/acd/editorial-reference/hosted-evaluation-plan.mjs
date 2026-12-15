import { agentAAdapter } from "../backend/classification-integration.ts";
import { ACD_V2_TAXONOMY_VERSION } from "../../../src/contracts/acd-v2.ts";
import { digest } from "./evaluate-holdout-v11.mjs";
import { prepareEvaluationAttempt, validateConfig } from "./model-evaluation-v1.mjs";
import { calibrationReviewDecoder } from "./classification-calibration-review.ts";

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
const sha256 = /^[a-f0-9]{64}$/;
const sourceRevision = /^classification-v1:[a-f0-9]{64}$/;
const baselineDay = "2026-12-13";
export const evaluationCohorts = ["baseline", "regression", "fresh", "operations"];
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

export async function readHostedEditorialBatch(storage, cohort = "baseline", selection) {
  if (!evaluationCohorts.includes(cohort)) throw new Error("Unknown editorial evaluation cohort");
  const fresh = cohort === "fresh";
  const operations = cohort === "operations";
  const completedApproval = operations ? selection?.completedApproval : undefined;
  if (completedApproval && !matches(sha256, completedApproval)) throw new Error("Invalid completed operational approval");
  if (operations && (!/^\d{4}-\d{2}-\d{2}$/.test(selection?.day ?? "") ||
      !matches(sha256, selection.cycleId) || !Array.isArray(selection.sourceUrls) ||
      selection.sourceUrls.length < 1 || selection.sourceUrls.length > config.maxCases ||
      new Set(selection.sourceUrls).size !== selection.sourceUrls.length || !selection.sourceUrls.every(officialHttps))) {
    throw new Error("Supply the exact operational cycle and official vacancies");
  }
  const cycle = operations ? { day: selection.day, cycle_id: selection.cycleId }
    : fresh ? (await storage.query(`SELECT day::text AS day,cycle_id FROM acd.daily_shadow_runs
    WHERE state='complete' AND day>$1 ORDER BY day DESC,created_at DESC,cycle_id DESC LIMIT 1`, [baselineDay])).rows[0]
    : { day: baselineDay, cycle_id: "legacy" };
  if (!cycle) return null;
  const day = cycle.day;
  // The publisher can only reconstruct an already-executed operational approval.
  // Its scope row below binds the original packet and both revision checks.
  const captureMatch = completedApproval ? "r.id=i.revision_id" : "acd.preview_editorial_capture_matches(r.id,i.revision_id,i.source_review)";
  const { rows } = await storage.query(`SELECT i.case_id,i.revision_id AS observed_revision,r.id AS current_revision,
    r.previous_revision,x.input_hash,x.state,i.source_review,s.record_revision,s.set_revision,r.payload,
    ${captureMatch} AS capture_matches,
    jsonb_build_object('opportunityId',s.id,'sourceRevision',s.source_revision,'evidenceRevision',s.evidence_revision,
      'evidence',s.input->'evidence','title',s.input->'title','company',s.input->'company','sourceUrl',s.input->'sourceUrl',
      'boardSection',s.payload->'boardSection','investmentLegalReview',s.legal_required,
      'excerpts',acd.editorial_excerpts(s.input,s.payload),'producerActorId','acd-preview-editorial-evaluation') AS packet
    FROM acd.daily_shadow_items i JOIN acd.daily_shadow_runs x ON x.day=i.day AND x.cycle_id=i.cycle_id
    JOIN acd.editorial_discoveries d ON d.id=i.discovery_id JOIN acd.editorial_state s ON s.id=i.case_id
    JOIN acd.editorial_discovery_revisions r ON r.id=d.current_revision
    WHERE i.day=$1 AND i.cycle_id=$3 AND ($4::boolean=false OR (
      i.outcome='review' AND NOT s.legal_required AND NOT s.conflicting AND s.decision_id IS NULL
      AND i.revision_id=r.id AND r.payload->>'boardSection'='Jobs'
      AND s.input->>'sourceUrl'=ANY($5::text[])
      AND (i.source_review->>'checkedAt')::timestamptz BETWEEN now()-interval '24 hours' AND now()
    )) AND (NOT $2::boolean OR (
      i.outcome<>'blocked' AND cardinality(i.identity_keys)>0
      AND i.source_review->>'identity'='confirmed' AND i.source_review->>'availability'='active'
      AND i.source_review->>'contentHash' ~ '^[a-f0-9]{64}$'
      AND i.source_review->>'sourceUrl'=r.payload#>>'{classificationInput,sourceUrl}'
      AND i.source_review->>'verifiedApplyUrl'=r.payload->>'applyUrl'
      AND (r.payload->>'deadlineDate' IS NULL OR (r.payload->>'deadlineDate')::date >=
        (now() AT TIME ZONE 'Europe/Zurich')::date)
      AND jsonb_array_length(s.input#>'{evidence,responsibilities}')>0
      AND ($4::boolean OR NOT EXISTS (SELECT 1 FROM acd.daily_shadow_items old
        WHERE (old.day<i.day OR (old.day=i.day AND old.cycle_id<>i.cycle_id))
          AND (old.case_id=i.case_id OR old.identity_keys && i.identity_keys)))
      AND ($6::boolean OR NOT EXISTS (SELECT 1 FROM acd.editorial_proposals p WHERE p.case_id=i.case_id
        AND (NOT $4::boolean OR (p.source_revision=s.source_revision AND p.evidence_revision=s.evidence_revision))))
    )) ORDER BY
      CASE WHEN $2::boolean THEN row_number() OVER (
        PARTITION BY r.payload#>>'{provenance,employerId}' ORDER BY i.case_id
      ) END, i.case_id LIMIT 15`, [day, fresh || operations, cycle.cycle_id, operations, selection?.sourceUrls ?? [], Boolean(completedApproval)]);
  if ((fresh || operations) && rows.length === 0) return null;
  if ((operations && rows.length !== selection.sourceUrls.length) || (!fresh && !operations && rows.length !== 15) ||
      rows.some(row => row.state !== "complete" || row.input_hash !== rows[0].input_hash ||
      !row.capture_matches || row.case_id !== row.packet?.opportunityId ||
      (cohort === "baseline" && row.previous_revision !== row.observed_revision))) {
    throw new Error("Expected every current editorial packet to bind to the sealed observation");
  }
  if (completedApproval) {
    // Only the restricted publisher uses this path. The provider runner still
    // cannot read approval rows and continues to exclude current proposals.
    const { rows: approved } = await storage.query(`SELECT a.*
      FROM acd.preview_editorial_evaluation_scope a JOIN acd.editorial_proposals p
        ON p.case_id=a.case_id AND p.actor_id='acd-preview-editorial-evaluation'
        AND p.request_key='inference/1:'||a.inference_key
        AND p.source_revision=a.source_revision AND p.evidence_revision=a.evidence_revision
      WHERE a.approval_digest=$1 AND a.observation_day=$2 AND a.cycle_id=$3 AND a.input_hash=$4`,
    [completedApproval, day, cycle.cycle_id, rows[0].input_hash]);
    if (approved.length !== rows.length) throw new Error("The completed evaluation does not cover the exact release request");
    for (const row of rows) {
      const binding = approved.find(item => item.case_id === row.case_id);
      if (!binding || binding.revision_id !== row.current_revision || binding.record_revision !== row.record_revision
        || binding.source_revision !== row.packet.sourceRevision || binding.evidence_revision !== row.packet.evidenceRevision) {
        throw new Error("The completed operational evaluation is no longer current");
      }
      row.set_revision = binding.proposal_set_revision;
    }
  }
  const cases = rows.map(row => {
    const receipt = row.source_review;
    const deadline = row.payload?.deadlineDate;
    const expiryProof = row.payload?.provenance?.deadlineVerification;
    const verified = receipt?.identity === "confirmed" && receipt?.availability === "active" && matches(sha256, receipt.contentHash) &&
      receipt.sourceUrl === row.packet.sourceUrl && receipt.verifiedApplyUrl === row.payload.applyUrl && officialHttps(receipt.verifiedApplyUrl);
    const expired = verified && deadline && deadline < day && expiryProof?.contentHash === receipt.contentHash &&
      expiryProof.workflowRunId === "49105180919" && expiryProof.workflowAttempt === 2;
    const availability = expired ? "expired" : verified && (!deadline || deadline >= day) ? "active" : "uncertain";
    return { observedRevisionId:row.observed_revision, revisionId:row.current_revision, recordRevision:row.record_revision,
      proposalSetRevision:row.set_revision, verifiedApplyUrl:verified ? receipt.verifiedApplyUrl : null, availability, input:row.packet };
  });
  return { day, inputHash:rows[0].input_hash, cases };
}

/** Compile the fixed sealed-run export offline. No database, provider or filesystem access. */
export function buildHostedEditorialPlan(batch, profile = calibrationReviewDecoder, cohort = "baseline") {
  const fresh = cohort === "fresh" || cohort === "operations";
  if (!evaluationCohorts.includes(cohort) || !exactFields(batch, ["day", "inputHash", "cases"]) ||
      !(fresh ? /^\d{4}-\d{2}-\d{2}$/.test(batch.day) && batch.day > baselineDay : batch.day === baselineDay) ||
      !matches(sha256, batch.inputHash) || !Array.isArray(batch.cases) ||
      (fresh ? batch.cases.length < 1 || batch.cases.length > config.maxCases : batch.cases.length !== config.maxCases)) {
    throw new Error("Supply a sealed operational export for the selected evaluation cohort");
  }

  const adapter = agentAAdapter(profile, config.maxOutputTokens);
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

  if (new Set(cases.map(item => item.binding.id)).size !== cases.length ||
      new Set(cases.map(item => item.binding.observedRevisionId)).size !== cases.length ||
      new Set(cases.map(item => item.binding.revisionId)).size !== cases.length) {
    throw new Error("The sealed run must contain distinct case and revision IDs");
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
    protocol: cohort === "baseline" ? "acd-hosted-editorial-review/1.0.0" : "acd-hosted-editorial-review/1.1.0", status,
    cohort: cohort === "baseline" ? "hosted-operational-shadow" : cohort, day: batch.day, inputHash: batch.inputHash,
    provider: "openai-responses", config: runConfig, missingDutyEvidence, uncertainAvailability,
    maxSpendNanoUsd, expectedMaximumReserveNanoUsd,
    prompt: profile.promptVersion, validator: profile.validatorVersion, taxonomy: ACD_V2_TAXONOMY_VERSION,
    cases: cases.map(({ binding, hasDutyEvidence, requestDigest, inputTokenCeiling, reserveNanoUsd }) =>
      ({ ...binding, hasDutyEvidence, requestDigest, inputTokenCeiling, reserveNanoUsd })),
  };
  return { config: runConfig, cases: activeCases, manifest: { ...manifest, approvalDigest: ready ? digest(manifest) : null } };
}
