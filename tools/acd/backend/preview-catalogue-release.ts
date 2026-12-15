import type { Pool } from "pg";
import type { Opportunity, RoleType } from "../../../src/types/index.ts";
import { getApprovedCareerClassification, type CareerClassification } from "../../../src/lib/career-classification.ts";
import { publicationDay } from "../../../src/lib/job-freshness.ts";
import { sources } from "../registry.ts";
import { vacancyUrlKey } from "../monitoring-result.ts";
import { candidateCountryMatchKey, CANDIDATE_COUNTRIES } from "./candidate-locations.ts";
import type { EditorialEnvelope, EditorialInput } from "./editorial.ts";
import type { ShadowSourceReview } from "./daily-shadow-policy.ts";
import { isShadowCycle, legacyShadowCycle, readCurrentMorningProofs, refreshedSourceReview } from "./daily-shadow.ts";
import { simulateAutonomousPublication, type SimulationManifest } from "./autonomous-publication-simulation.ts";
import { transaction } from "./database.ts";
import { reconcileSnapshot } from "./reconcile.ts";
import { jsonHash } from "./revisions.ts";
import { type SourceSnapshot } from "./snapshot.ts";
import { syncSnapshot } from "./sync.ts";

const roleTypes = {
  "private-markets": "Private Equity, VC & Private Credit",
  "development-finance": "Development Finance & Multilaterals",
  "investment-banking-advisory": "Investment Banking & Advisory",
  "asset-management-research": "Fund Management, Treasury & Investor Relations",
  "global-markets-structuring": "Investment Banking & Advisory",
  "banking-structured-finance": "Infrastructure & Project Finance",
  "corporate-finance-strategy": "Corporate Development, M&A & Strategy",
} satisfies Record<CareerClassification["areaId"], RoleType>;

const caseKey = /^discovery:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validTime = (now: Date, observed: string) => {
  const age = now.getTime() - Date.parse(observed);
  return Number.isFinite(age) && age >= 0 && age < 86_400_000;
};

export interface PreviewReleaseRequest {
  day: string;
  cycleId?: string;
  expectedParent: string;
  sourceCommit: string;
  caseIds: string[];
  evaluation?: SimulationManifest;
}

interface ReleaseCase {
  id: string;
  source_id: string;
  revision_id: string;
  record_revision: string;
  evidence_revision: string;
  proposal_set: string;
  editorial_decision: string | null;
  decision_at: Date | null;
  decision_actor: string | null;
  verified_editorial: boolean;
  verified_reuse: boolean;
  proposal_id: string;
  matched_observation: boolean;
  source_review: ShadowSourceReview;
  last_negative_check: Date | null;
  input: EditorialInput;
  scope: string;
  result: EditorialEnvelope["proposal"]["result"] | null;
  source_url: string;
  apply_url: string;
  employer: string;
  location: string | null;
  country: string | null;
  deadline: string | null;
}

type Reader = Pick<Pool, "query">;

export async function selectPreviewReleaseVacancy(storage: Reader, day: string, cycleId: string, target: string) {
  const key = vacancyUrlKey(target);
  if (!key || !isShadowCycle(cycleId) || cycleId === legacyShadowCycle) {
    throw new Error("Supply the official vacancy and its pinned collection cycle");
  }
  const { rows } = await storage.query<{ case_id: string; source_url: string }>(`
    SELECT i.case_id,r.payload#>>'{classificationInput,sourceUrl}' AS source_url
    FROM acd.daily_shadow_items i
    JOIN acd.daily_shadow_runs run USING (day,cycle_id)
    JOIN acd.editorial_discovery_revisions r ON r.id=i.revision_id
    WHERE i.day=$1 AND i.cycle_id=$2 AND run.state='complete' AND i.outcome='accepted'
      AND i.policy_route->>'publicationReadiness'='requires-separate-approval'`, [day, cycleId]);
  const matches = rows.filter(row => vacancyUrlKey(row.source_url) === key);
  if (matches.length !== 1) throw new Error("The requested vacancy did not produce one current automated release candidate");
  return { day, cycleId, caseIds: [matches[0].case_id] };
}

export async function planPreviewCatalogueRelease(storage: Reader, request: PreviewReleaseRequest, now = new Date()) {
  const { day, cycleId = legacyShadowCycle, expectedParent, sourceCommit, caseIds } = request;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || publicationDay(day) === null || day > today || !isShadowCycle(cycleId) ||
      !uuid.test(expectedParent) || !/^[a-f0-9]{40}$/.test(sourceCommit) || !Array.isArray(caseIds) ||
      caseIds.length < 1 || caseIds.length > 15 || new Set(caseIds).size !== caseIds.length ||
      caseIds.some(id => !caseKey.test(id))) throw new Error("Supply a bounded exact preview release request");

  if (request.evaluation && request.evaluation.day !== day) throw new Error("The evaluation and release dates differ");
  const simulated = request.evaluation ? await simulateAutonomousPublication(storage, request.evaluation, now) : null;
  const autoEligible = new Set(simulated?.routes.filter(item => item.simulatedPublication).map(item => item.id));
  const evaluationCases = request.evaluation?.cases ?? [];

  const { rows: [before] } = await storage.query<{ selected: string; records: Opportunity[]; boards: SourceSnapshot["boards"]; redirects: SourceSnapshot["redirects"] }>(`
    SELECT active.snapshot_id AS selected,
      (SELECT jsonb_agg(r.payload ORDER BY r.ordinal) FROM acd.opportunity_revisions r WHERE r.snapshot_id=active.snapshot_id) AS records,
      (SELECT jsonb_object_agg(sections.section,coalesce((
         SELECT jsonb_agg(m.opportunity_id ORDER BY m.ordinal) FROM acd.board_memberships m
         WHERE m.snapshot_id=active.snapshot_id AND m.section=sections.section), '[]'::jsonb))
       FROM unnest(ARRAY['Jobs','Programmes','Open Applications']) AS sections(section)) AS boards,
      (SELECT coalesce(jsonb_object_agg(a.original_slug,a.destination_slug),'{}'::jsonb) FROM acd.url_aliases a
       WHERE a.snapshot_id=active.snapshot_id) AS redirects
    FROM acd.reconciled_selection active`);
  if (before?.selected !== expectedParent || !Array.isArray(before.records)) throw new Error("The selected preview catalogue changed");

  const { rows } = await storage.query<ReleaseCase>(`
    SELECT s.id,i.source_review,d.source_id,r.id AS revision_id,s.record_revision,s.evidence_revision,
      s.set_revision AS proposal_set,decision.id AS editorial_decision,decision.recorded_at AS decision_at,
      decision.actor_id AS decision_actor,coalesce(decision.proposal_id,auto.id,reused.id) proposal_id,
      CASE WHEN decision.id IS NOT NULL THEN decision.result
        ELSE coalesce(auto.envelope,reused.envelope)#>'{proposal,result}' END AS result,
      CASE WHEN decision.id IS NOT NULL THEN decision.request->>'eligibility'
        ELSE coalesce(auto.envelope,reused.envelope)#>>'{proposal,scopeRecommendation}' END AS scope,s.input,
      reused.id IS NOT NULL AS verified_reuse,
      (decision.id IS NOT NULL AND decision.record_revision=s.record_revision AND decision.proposal_set_revision=s.set_revision
        AND decision.request->>'verifiedApplyUrl'=r.payload->>'applyUrl'
        AND decision.request->>'action' IN ('accept','correct')
        AND (NOT s.legal_required OR decision.request->>'legalReviewAcknowledged'='true')
        AND s.publication_readiness='requires-separate-publication-approval') AS verified_editorial,
      s.input->>'sourceUrl' AS source_url,r.payload->>'applyUrl' AS apply_url,r.payload->>'locationDisplay' AS location,
      r.payload->>'country' AS country,r.payload->>'deadlineDate' AS deadline,r.payload#>>'{provenance,employerId}' AS employer,
      (SELECT max(checks.checked_at) FROM acd.daily_shadow_morning_checks checks
        WHERE checks.case_id=s.id AND checks.outcome<>'verified') AS last_negative_check,
      (i.revision_id=r.id AND i.outcome<>'blocked' AND r.payload->>'availability'='available'
        AND r.payload->>'boardSection'='Jobs'
        AND cardinality(i.identity_keys)>0
        AND NOT EXISTS (SELECT 1 FROM acd.daily_shadow_items other
          WHERE other.case_id<>i.case_id AND other.identity_keys && i.identity_keys)) AS matched_observation
    FROM acd.daily_shadow_items i
    JOIN acd.daily_shadow_runs run ON run.day=i.day AND run.cycle_id=i.cycle_id AND run.state='complete'
    JOIN acd.editorial_discoveries d ON d.id=i.discovery_id
    JOIN acd.editorial_discovery_revisions r ON r.id=d.current_revision
    JOIN acd.editorial_state s ON s.id=i.case_id
    LEFT JOIN acd.editorial_decisions decision ON decision.id=s.decision_id
    LEFT JOIN jsonb_to_recordset($3::jsonb) bind(id text,"inferenceKey" text) ON bind.id=s.id
    LEFT JOIN acd.preview_editorial_evaluation_scope scope ON scope.approval_digest=$4 AND scope.case_id=s.id
      AND scope.inference_key=bind."inferenceKey" AND scope.observation_day=i.day AND scope.cycle_id=i.cycle_id AND scope.input_hash=run.input_hash
      AND scope.revision_id=r.id AND scope.source_revision=s.source_revision AND scope.evidence_revision=s.evidence_revision
      AND scope.record_revision=s.record_revision
    LEFT JOIN acd.editorial_proposals auto ON auto.case_id=s.id
      AND auto.request_key='inference/1:'||scope.inference_key
      AND auto.actor_id='acd-preview-editorial-evaluation'
      AND auto.source_revision=s.source_revision AND auto.evidence_revision=s.evidence_revision
    LEFT JOIN LATERAL (
      SELECT p.id,p.envelope FROM acd.editorial_proposals p
      WHERE $4::text IS NULL AND p.id=i.proposal_id AND p.case_id=i.case_id
        AND p.actor_id='acd-preview-editorial-evaluation'
        AND p.source_revision=s.source_revision AND p.evidence_revision=s.evidence_revision
        AND i.outcome='accepted' AND i.proposal_set_revision=s.set_revision
        AND i.policy_route->>'publicationReadiness'='requires-separate-approval'
        AND i.policy_route->>'outcome'='include' AND i.policy_route->>'proposalId'=p.id::text
        AND i.policy_route->>'sourceRevision'=s.source_revision AND i.policy_route->>'evidenceRevision'=s.evidence_revision
        AND i.policy_route->>'recordRevision'=s.record_revision
        AND NOT s.conflicting AND NOT s.legal_required
        AND EXISTS (SELECT 1 FROM acd.preview_editorial_evaluation_scope admitted
          WHERE admitted.case_id=p.case_id AND 'inference/1:'||admitted.inference_key=p.request_key
            AND admitted.source_revision=p.source_revision AND admitted.evidence_revision=p.evidence_revision)
    ) reused ON true
    WHERE i.day=$1 AND i.case_id=ANY($2::text[]) AND i.cycle_id=$5 ORDER BY s.id`,
  [day, caseIds, JSON.stringify(evaluationCases), request.evaluation?.approvalDigest ?? null, cycleId]);
  if (rows.length !== caseIds.length) throw new Error("A release case lacks a current observation");

  const morning = await readCurrentMorningProofs(storage, day, caseIds, cycleId);

  const ids = new Set(before.records.map(record => record.id));
  const existingUrls = new Set(before.records.flatMap(record => [vacancyUrlKey(record.sourceUrl), vacancyUrlKey(record.applyUrl)]));
  const additions = rows.map(row => {
    const source = sources.find(entry => entry.id === row.source_id && entry.employerId === row.employer);
    const receipt = refreshedSourceReview(row.source_review, morning.get(row.id));
    const editorial = row.verified_editorial && !!row.decision_at && validTime(now, row.decision_at.toISOString());
    const automatic = row.editorial_decision === null && (autoEligible.has(row.id) || row.verified_reuse);
    const classification = row.result?.kind === "mapped" && getApprovedCareerClassification({ ...row.result.classification,
      status: "approved", approvedBy: row.decision_actor ?? "acd-preview-release-approval",
      approvedAt: row.decision_at?.toISOString() ?? today,
    });
    const workUrl = vacancyUrlKey(row.source_url), applyUrl = vacancyUrlKey(row.apply_url);
    const evidence = row.input.evidence;
    const summary = evidence.summary.trim() && evidence.summary.trim() !== row.input.title.trim()
      ? evidence.summary : evidence.aboutRole.trim() || evidence.responsibilities[0]?.trim();
    if (!(editorial || automatic)) throw new Error("A release case lacks a current authenticated editorial decision or an eligible automatic route");
    if (!row.matched_observation || !receipt || !/^[a-f0-9]{64}$/.test(receipt.contentHash) || receipt.conflictingEvidence ||
        receipt.verifiedApplyUrl !== row.apply_url || receipt.sourceUrl !== row.source_url || receipt.identity !== "confirmed" ||
        receipt.availability !== "active" || !validTime(now, receipt.checkedAt) ||
        (row.last_negative_check && row.last_negative_check.getTime() >= Date.parse(receipt.checkedAt)) ||
        !source || !["official_ats", "official_careers"].includes(source.type) || row.scope !== "in-scope" ||
        !classification || classification.sourceUrl !== row.source_url || !workUrl || !applyUrl || ids.has(row.id) ||
        existingUrls.has(workUrl) || existingUrls.has(applyUrl) || (row.deadline && row.deadline < today) ||
        !summary || !evidence.responsibilities.some(duty => duty.trim())) throw new Error("A vacancy is unverified, stale, duplicated or missing approved content");
    ids.add(row.id);
    existingUrls.add(workUrl);
    existingUrls.add(applyUrl);
    if (row.country && receipt.verifiedCountry && candidateCountryMatchKey(row.country) !== candidateCountryMatchKey(receipt.verifiedCountry)) {
      throw new Error("The verified country conflicts with the retained vacancy");
    }
    const statedCountry = receipt.verifiedCountry ?? row.country;
    const country = statedCountry && CANDIDATE_COUNTRIES.find(item => candidateCountryMatchKey(item) === candidateCountryMatchKey(statedCountry));
    const slug = row.input.title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 65).replace(/-$/, "") || "vacancy";
    return {
      boardSection: "Jobs", id: row.id, slug: slug + "-" + row.id.slice("discovery:".length),
      employerId: row.employer, title: row.input.title, company: row.input.company,
      companyInitials: row.input.company.trim().split(/\s+/u).slice(0, 2).map(word => [...word][0] ?? "").join("").toUpperCase(),
      roleType: roleTypes[classification.areaId], careerClassification: classification, locationDisplay: row.location || country || "Location not specified",
      ...(country && { country, locations: [{ scope: "country", country }] }),
      ...(row.deadline && { deadlineDate: row.deadline, deadlineDisplay: row.deadline }),
      summary, ...(evidence.aboutRole.trim() !== summary.trim() && evidence.aboutRole.trim() && { aboutRole: evidence.aboutRole }),
      responsibilities: [...evidence.responsibilities], requirements: [...evidence.requirements],
      applyUrl: row.apply_url, sourceUrl: row.source_url, sourceType: source.type === "official_ats" ? "Official ATS" : "Company website",
      applyButtonText: "Apply", publishedAt: today, lastChecked: receipt.checkedAt.slice(0, 10),
      status: "Active", publicationStatus: "live", lifecycleStatus: "active",
    } satisfies Opportunity;
  });

  const source: SourceSnapshot = { sourceCommit, projectionDate: today, records: [...before.records, ...additions],
    boards: { ...before.boards, Jobs: [...additions.map(job => job.id), ...before.boards.Jobs] }, redirects: before.redirects };
  const bindings = rows.map(row => ({
    caseId: row.id, revisionId: row.revision_id, evidenceRevision: row.evidence_revision, recordRevision: row.record_revision,
    proposalSet: row.proposal_set, decisionId: row.editorial_decision, proposalId: row.proposal_id,
    contentHash: row.source_review.contentHash,
    checkedAt: refreshedSourceReview(row.source_review, morning.get(row.id))!.checkedAt,
  }));
  const manifest = { version: 1, target: "acd-protected-owner-preview", day, ...(cycleId !== legacyShadowCycle && { cycleId }),
    parent: expectedParent, sourceHash: jsonHash(source),
    evaluationDigest: request.evaluation?.approvalDigest ?? null, bindings };
  return { manifest, approvalDigest: jsonHash(manifest), additions: additions.map(({ id, slug, title }) => ({ id, slug, title })), source };
}

/** Stage and reconcile first. Recheck the exact approval under catalogue and case locks before changing selection. */
export async function releasePreviewCatalogue(storage: Pool, request: PreviewReleaseRequest, approvedDigest: string) {
  const plan = await planPreviewCatalogueRelease(storage, request);
  if (plan.approvalDigest !== approvedDigest) throw new Error("The exact preview catalogue release requires approval");
  const staged = await syncSnapshot(storage, plan.source, request.expectedParent);
  const reconciliation = await reconcileSnapshot(storage, staged.id, plan.source);
  if (!reconciliation.ok) throw new Error("Preview catalogue reconciliation failed");
  await transaction(storage, async client => {
    const { rows: [parent] } = await client.query("SELECT snapshot_id FROM acd.active_snapshot WHERE singleton FOR UPDATE");
    if (parent?.snapshot_id !== request.expectedParent) throw new Error("The selected preview catalogue changed");
    for (const id of [...request.caseIds].sort()) await client.query("SELECT acd.lock_editorial_case($1)", [id]);
    const refreshed = await planPreviewCatalogueRelease(client, request);
    if (refreshed.approvalDigest !== approvedDigest) throw new Error("The approved release changed during reconciliation");
    await client.query("SELECT acd.activate_preview_catalogue_release($1,$2)", [approvedDigest, staged.id]);
  });
  return { selectedSnapshot: staged.id, approvalDigest: approvedDigest, additions: plan.additions };
}
