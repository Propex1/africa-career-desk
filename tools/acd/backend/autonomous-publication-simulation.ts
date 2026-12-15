import type { Pool } from "pg";
import { digest } from "../editorial-reference/evaluate-holdout-v11.mjs";
import { sources } from "../registry.ts";
import { publicationDay } from "../../../src/lib/job-freshness.ts";
import { loadShadowEditorialPolicy, type ShadowPolicyInput, type ShadowSourceReview } from "./daily-shadow-policy.ts";
import { readCurrentMorningProofs, refreshedSourceReview } from "./daily-shadow.ts";

interface SimulationCase {
  id: string;
  observedRevisionId: string;
  revisionId: string;
  sourceRevision: string;
  evidenceRevision: string;
  recordRevision: string;
  inferenceKey: string;
  availability: string;
  verifiedApplyDigest: string;
  sourceUrlDigest: string;
}
export interface SimulationManifest {
  approvalDigest: string;
  cohort: string;
  day: string;
  inputHash: string;
  cases: SimulationCase[];
}

interface StoredObservation {
  id: string;
  cycle_id: string;
  source_id: string;
  current: boolean;
  blocked_reason: string | null;
  availability: string;
  deadline: string | null;
  sourceUrl: string;
  applyUrl: string;
  boardSection: string;
  sourceReview: ShadowSourceReview;
  lastNegativeCheck: Date | null;
  legalRequired: boolean;
  conflicting: boolean;
  excerpts: ShadowPolicyInput["excerpts"];
  proposal: ShadowPolicyInput["storedProposal"] | null;
}

const hash = /^[a-f0-9]{64}$/;
const caseId = /^discovery:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function simulationScope(manifest: SimulationManifest) {
  const { approvalDigest, ...record } = manifest;
  if (!["fresh", "operations"].includes(manifest.cohort) || publicationDay(manifest.day) === null || manifest.day <= "2026-12-13" ||
      !hash.test(manifest.inputHash) || !hash.test(approvalDigest) || digest(record) !== approvalDigest ||
      !Array.isArray(manifest.cases) || !manifest.cases.length || manifest.cases.length > 15 ||
      new Set(manifest.cases.map(item => item.id)).size !== manifest.cases.length ||
      manifest.cases.some(item => !caseId.test(item.id) || !hash.test(item.inferenceKey) || item.availability !== "active")) {
    throw new Error("Supply a sealed, approval-bound editorial evaluation manifest");
  }
  return record;
}

/** Read the sealed observations and the exact matching proposals. This cannot publish or change editorial state. */
export async function simulateAutonomousPublication(storage: Pick<Pool, "query">, manifest: SimulationManifest, now = new Date()) {
  const { day, inputHash, cases } = simulationScope(manifest);
  const policy = await loadShadowEditorialPolicy();
  const { rows } = await storage.query<StoredObservation>(`
    SELECT binding.id,d.source_id,i.cycle_id,
      (i.revision_id=binding."observedRevisionId"::uuid AND d.current_revision=binding."revisionId"::uuid
        AND s.source_revision=binding."sourceRevision" AND s.evidence_revision=binding."evidenceRevision"
        AND s.record_revision=binding."recordRevision") AS current,
      CASE WHEN i.outcome='blocked' THEN i.reason END AS blocked_reason,
      r.payload->>'availability' availability,r.payload->>'deadlineDate' deadline,
      r.payload#>>'{classificationInput,sourceUrl}' AS "sourceUrl",r.payload->>'applyUrl' AS "applyUrl",
      r.payload->>'boardSection' AS "boardSection",i.source_review AS "sourceReview",
      (SELECT max(checks.checked_at) FROM acd.daily_shadow_morning_checks checks
        WHERE checks.case_id=s.id AND checks.outcome<>'verified') AS "lastNegativeCheck",
      s.legal_required AS "legalRequired",s.conflicting,acd.editorial_excerpts(s.input,s.payload) AS excerpts,
      CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('id',p.id,'envelope',p.envelope) END AS proposal
    FROM jsonb_to_recordset($3::jsonb) AS binding(id text,"observedRevisionId" text,"revisionId" text,
      "sourceRevision" text,"evidenceRevision" text,"recordRevision" text,"inferenceKey" text)
    JOIN acd.daily_shadow_items i ON i.day=$1 AND i.case_id=binding.id
    JOIN acd.daily_shadow_runs run ON run.day=i.day AND run.cycle_id=i.cycle_id AND run.input_hash=$2 AND run.state='complete'
    JOIN acd.editorial_discoveries d ON d.id=i.discovery_id
    JOIN acd.editorial_discovery_revisions r ON r.id=d.current_revision
    JOIN acd.editorial_state s ON s.id=i.case_id
    LEFT JOIN acd.editorial_proposals p ON p.case_id=s.id AND p.source_revision=s.source_revision
      AND p.evidence_revision=s.evidence_revision AND p.actor_id='acd-preview-editorial-evaluation'
      AND p.request_key='inference/1:'||binding."inferenceKey"
    ORDER BY binding.id`, [day, inputHash, JSON.stringify(cases)]);
  if (rows.length !== cases.length) throw new Error("The manifest no longer matches the sealed discovery batch");
  const bindingById = new Map(cases.map(item => [item.id, item]));
  const morning = await readCurrentMorningProofs(storage, day, cases.map(item => item.id), rows[0].cycle_id);
  const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const routes = rows.map(row => {
    const binding = bindingById.get(row.id)!;
    const review = refreshedSourceReview(row.sourceReview, morning.get(row.id));
    const registered = sources.find(source => source.id === row.source_id);
    const authority = registered?.type === "official_ats" ? "official_ats" : registered?.type === "official_careers" ? "employer" : undefined;
    if (!row.current || digest(row.sourceUrl) !== binding.sourceUrlDigest || digest(row.applyUrl) !== binding.verifiedApplyDigest) {
      return { id: row.id, route: "review", reason: "stale-manifest-binding", simulatedPublication: false };
    }
    if (row.blocked_reason || row.availability !== "available" || (row.deadline && row.deadline < localDate)) {
      return { id: row.id, route: "skip", reason: row.blocked_reason ?? "vacancy-unavailable", simulatedPublication: false };
    }
    if (row.lastNegativeCheck && (!review || row.lastNegativeCheck.getTime() >= Date.parse(review.checkedAt))) {
      return { id: row.id, route: "review", reason: "morning-verification-hold", simulatedPublication: false };
    }
    const decision = policy.recommend({
      caseId: row.id, sourceRevision: binding.sourceRevision, evidenceRevision: binding.evidenceRevision,
      recordRevision: binding.recordRevision, sourceUrl: row.sourceUrl, applyUrl: row.applyUrl, boardSection: row.boardSection,
      identity: review?.identity ?? "ambiguous", excerpts: row.excerpts, investmentLegalReview: row.legalRequired,
      conflictingEvidence: review?.conflictingEvidence ?? false, conflictingProposals: row.conflicting,
      verification: authority && review?.verifiedApplyUrl === row.applyUrl ?
        { authority, sourceRevision: binding.sourceRevision, recordRevision: binding.recordRevision,
          sourceUrl: review.sourceUrl, checkedAt: review.checkedAt, availability: review.availability, verifiedApplyUrl: review.verifiedApplyUrl } : undefined,
      africa: review?.africa, exclusion: review?.exclusion, storedProposal: row.proposal ?? undefined, now: now.toISOString(),
    });
    return { id: row.id, route: decision.outcome, reason: decision.reason,
      simulatedPublication: decision.publicationReadiness === "requires-separate-approval" };
  });
  return {
    mode: "publication-simulation", day, approvalDigest: manifest.approvalDigest, policyVersion: policy.version,
    evaluatedAt: now.toISOString(), liveInferenceRequests: 0, publicWrites: 0,
    manualReview: routes.filter(row => row.route === "review" || row.route === "include" && !row.simulatedPublication).length,
    separatePublicationApproval: routes.filter(row => row.simulatedPublication).length, routes,
  };
}
