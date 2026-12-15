import { CANDIDATE_COUNTRIES, candidateCountryMatchKey } from "./candidate-locations.ts";
import { sourceJobBase } from "./source-geography.ts";
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { MonitoringSourceResult } from "../../../src/contracts/acd-v2.ts";
import { publicationDay } from "../../../src/lib/job-freshness.ts";
import { atsRequisitionUrlKey, normalizeUrl } from "../normalize.ts";
import type { Employer, Source } from "../types.ts";
import { InvalidEditorialProposal, classifyEditorialCase, type ClassificationAdapter } from "./classification-integration.ts";
import { transaction } from "./database.ts";
import { ingestCollectedVacancy, type CollectionHandoff } from "./discovery-handoff.ts";
import { EARLY_RELEVANCE_VERSION, screenEarlyRelevance } from "./early-relevance.ts";
import { monitorText } from "./official-application.ts";
import { withSourceDuties } from "./source-duty-evidence.ts";
import type { ShadowEditorialPolicy, ShadowPolicyInput, ShadowPolicyRoute, ShadowSourceReview } from "./daily-shadow-policy.ts";
import type { EditorialEnvelope } from "./editorial.ts";
import { jsonHash } from "./revisions.ts";

export interface SourceCheck {
  sourceId: string;
  result: MonitoringSourceResult;
  vacancies: readonly CollectionHandoff[];
  sourceReviews?: readonly ShadowSourceReview[];
}

type MorningOutcome = "verified" | "failed" | "unknown" | "conflicting" | "closed" | "expired";

interface MorningBinding {
  revisionId: string;
  sourceRevision: string;
  evidenceRevision: string;
  recordRevision: string;
  proposalSetRevision: string;
  proposalId: string | null;
  editorialDecisionId: string | null;
}

/** The trusted operator supplies the actual checks of the official posting and Apply route. */
export interface ShadowMorningCheck extends MorningBinding {
  day: string;
  cycleId?: string;
  caseId: string;
  checkKey: string;
  sourceId: string;
  sourceVacancyKey: string;
  requisitionId: string;
  checkedAt: string;
  outcome: MorningOutcome;
  reason: string;
  verification?: {
    sourceCheckedAt: string;
    applyCheckedAt: string;
    sourceUrl: string;
    applyUrl: string;
    requisitionId: string;
    contentHash: string;
    deadline: string | null;
  };
}

interface MorningReceipt {
  outcome: MorningOutcome;
  requiresCurrentReview: boolean;
  attestation: ShadowMorningCheck;
  recordedAt: string;
}

type Registry = { employers: readonly Employer[]; sources: readonly Source[] };
type Outcome = "accepted" | "excluded" | "review" | "blocked";

export const legacyShadowCycle = "legacy";
export const isShadowCycle = (value: string) => value === legacyShadowCycle || /^[a-f0-9]{64}$/.test(value);

interface ShadowClassifier<Request> {
  producer: Pool;
  adapter: ClassificationAdapter<Request>;
  /** This workflow is exercised with offline replies. No transport is configured here. */
  respond: (request: Request) => Promise<unknown>;
}

const zurich = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", hourCycle: "h23",
});

function localTime(at: Date) {
  const parts = Object.fromEntries(zurich.formatToParts(at).map(part => [part.type, part.value]));
  return { day: [parts.year, parts.month, parts.day].join("-"), hour: Number(parts.hour) };
}

function timestamp(text: string) {
  if (typeof text !== "string" || !/(?:Z|[+-]\d\d:\d\d)$/i.test(text) || !Number.isFinite(Date.parse(text))) {
    throw new Error("Supply an offset timestamp for each source check and vacancy observation");
  }
  return new Date(text);
}

function nextDay(day: string) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function https(value: string | undefined) {
  if (!value || !/^https:\/\//i.test(value) || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}

function collectedText(title: string, location: string | null | undefined, description: string | undefined) {
  return [title, location, description].filter(Boolean).join("\n\n");
}

function identityKeys(handoff: CollectionHandoff) {
  const { employerId, requisitionId, sourceUrl, applyUrl } = handoff.vacancy;
  const keys = requisitionId?.trim() ? [jsonHash(["requisition", employerId, requisitionId.trim().toLowerCase()])] : [];
  for (const value of [sourceUrl, applyUrl]) {
    if (!https(value)) continue;
    const canonical = normalizeUrl(value);
    if (!canonical) continue;
    const requisition = atsRequisitionUrlKey(value);
    if (requisition) keys.push(jsonHash(["ats-requisition-url", requisition]));
    const url = new URL(canonical);
    if (url.pathname !== "/" && !/\/(?:careers?|jobs?|apply|vacancies|opportunities|recruitment|openings|postings)(?:\.php|\.html?)?\/?$/i.test(url.pathname)) {
      keys.push(jsonHash(["vacancy-url", canonical]));
    }
  }
  return [...new Set(keys)];
}

function verifyInput(checks: readonly SourceCheck[], registry: Registry, day: string, now: Date) {
  if (!checks.length || new Set(checks.map(check => check.sourceId)).size !== checks.length) {
    throw new Error("Supply exactly one result for each source checked");
  }
  return checks.flatMap(check => {
    const source = registry.sources.find(row => row.id === check.sourceId);
    const { result } = check;
    const checkedAt = timestamp(result.checkedAt);
    const reviews = new Map(check.sourceReviews?.map(review => [review.sourceVacancyKey, review]));
    const failed = result.outcome === "failed" || result.outcome === "manual-review-required";
    if (!source || source.employerId !== result.employerId || source.url !== result.sourceUrl
      || !result.runId?.trim() || localTime(checkedAt).day !== day || checkedAt > now
      || !["success", "partial", "failed", "manual-review-required"].includes(result.outcome)
      || !result.issues.every(issue => typeof issue === "string" && issue.trim())
      || (result.outcome !== "success" && !result.issues.length)
      || (failed && result.observations.length)
      || reviews.size !== (check.sourceReviews?.length ?? 0)
      || [...reviews.keys()].some(key => !result.observations.some(item => item.sourceVacancyKey === key))
      || result.observations.length !== check.vacancies.length
      || new Set(result.observations.map(item => item.sourceVacancyKey)).size !== result.observations.length
      || new Set(check.vacancies.map(item => item.vacancy.sourceKey)).size !== check.vacancies.length) {
      throw new Error("Source check and vacancy handoffs disagree for " + check.sourceId);
    }
    return check.vacancies.map(observedHandoff => {
      const { vacancy } = observedHandoff;
      const observation = result.observations.find(row => row.sourceVacancyKey === vacancy.sourceKey);
      // Agent D's monitoringResult hashes this exact text from the same raw vacancy.
      const text = collectedText(vacancy.title, vacancy.location, vacancy.description);
      if (!observation || vacancy.sourceId !== source.id || vacancy.employerId !== source.employerId
        || observation.sourceUrl !== vacancy.sourceUrl || observation.fetchedAt !== vacancy.discoveredAt
        || observation.sourceText !== text || observation.contentHash !== createHash("sha256").update(text).digest("hex")
        || localTime(timestamp(observation.fetchedAt)).day !== day || timestamp(observation.fetchedAt) > checkedAt) {
        throw new Error("Raw vacancy does not match its registered source observation");
      }
      const authority = source.type === "official_ats" ? "official_ats" as const
        : source.type === "official_careers" ? "employer" as const : undefined;
      // The observation and sealed input hash stay byte-for-byte stable. Only the
      // evidence for a new editorial revision is derived from the verified capture.
      const evidence = authority && !vacancy.descriptionTruncated
        ? withSourceDuties(observedHandoff.evidence, vacancy.description) : observedHandoff.evidence;
      let handoff = evidence === observedHandoff.evidence ? observedHandoff : { ...observedHandoff, evidence };
      let review = reviews.get(vacancy.sourceKey);
      if (review && (!authority || review.contentHash !== observation.contentHash || review.sourceUrl !== vacancy.sourceUrl
        || timestamp(review.checkedAt) < timestamp(observation.fetchedAt) || timestamp(review.checkedAt) > now
        || !["active", "closed", "expired", "uncertain"].includes(review.availability)
        || !["confirmed", "ambiguous"].includes(review.identity)
        || (review.verifiedApplyUrl !== null && (review.verifiedApplyUrl !== vacancy.applyUrl || !https(review.verifiedApplyUrl))))) {
        throw new Error("Source review does not match the exact official vacancy observation and Apply destination");
      }
      const verifiedActive = review?.availability === "active" && Boolean(review.verifiedApplyUrl);
      if (verifiedActive && review?.identity === "confirmed" && !vacancy.location
          && !handoff.country && !vacancy.descriptionTruncated) {
        const location = sourceJobBase(vacancy.description);
        if (location) handoff = { ...handoff, country: location.country,
          locationVerification: { ...location, contentHash: observation.contentHash } };
      }
      if (verifiedActive && review?.identity === "confirmed" && !review.africa && !review.conflictingEvidence &&
          !vacancy.descriptionTruncated) {
        const simpleLocation = vacancy.location?.match(/^(?:[\p{L}.'’ -]+,\s*)?([\p{L}.'’ -]+)$/u)?.[1].trim();
        const stated = handoff.locationVerification?.country ?? simpleLocation;
        const market = stated && CANDIDATE_COUNTRIES.some(item => candidateCountryMatchKey(item) === candidateCountryMatchKey(stated));
        if (stated && market && (!handoff.country || candidateCountryMatchKey(handoff.country) === candidateCountryMatchKey(stated))) {
          handoff = { ...handoff, country: stated };
          review = { ...review, africa: { basis: "african-location", citation: { ref: "country", quote: stated } } };
        }
      }
      const official = Boolean(authority)
        && (verifiedActive || vacancy.applicationRouteStatus === "available") && https(vacancy.sourceUrl) && https(vacancy.applyUrl)
        && (!vacancy.deadline || publicationDay(vacancy.deadline) !== null);
      const description = monitorText(vacancy.description);
      const retainedDuties = handoff.evidence.responsibilities.length > 0
        && handoff.evidence.responsibilities.every(duty => {
          const quote = monitorText(duty);
          return quote && (vacancy.description?.includes(duty) || description.includes(quote));
        });
      return { handoff: verifiedActive && handoff.availability === undefined ? { ...handoff, availability: "available" as const } : handoff,
        official, retainedDuties, originalEvidence: observedHandoff.evidence, sourceText: text, checkedAt: result.checkedAt, review, authority,
        existing: Boolean(observation.existingOpportunityId), keys: identityKeys(handoff) };
    });
  });
}

interface CaseState {
  source_revision: string;
  evidence_revision: string;
  record_revision: string;
  set_revision: string;
  legal_required: boolean;
  conflicting: boolean;
  current_revision: string;
  envelope: EditorialEnvelope | null;
  proposal_id: string | null;
  decision_id: string | null;
  excerpts: ShadowPolicyInput["excerpts"];
}

async function latestPause(client: PoolClient) {
  const { rows: [row] } = await client.query<{ paused: boolean; reason: string }>(
    "SELECT paused, reason FROM acd.daily_shadow_inference_control ORDER BY id DESC LIMIT 1",
  );
  return row?.paused ? row.reason : null;
}

async function serial<T>(pool: Pool, work: (client: PoolClient) => Promise<T>) {
  // One operator at a time across dates, including pause/resume and morning output.
  const client = await pool.connect();
  let destroy = false;
  try {
    const { rows: [row] } = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(1120305) AS locked");
    if (!row.locked) throw new Error("Another daily shadow operation is running; retry later");
    try {
      return await work(client);
    } finally {
      try { await client.query("SELECT pg_advisory_unlock(1120305)"); }
      catch (error) { destroy = true; throw error; }
    }
  } finally {
    client.release(destroy);
  }
}

function checkedReason(reason: string) {
  if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 500) throw new Error("An operator reason is required");
  return reason.trim();
}

export function setDailyInferencePause(storage: Pool, paused: boolean, reason: string) {
  return serial(storage, async client => {
    await client.query("INSERT INTO acd.daily_shadow_inference_control (paused, reason) VALUES ($1,$2)",
      [paused, checkedReason(reason)]);
  });
}

export function abortDailyShadow(storage: Pool, day: string, reason: string, cycleId = legacyShadowCycle) {
  return serial(storage, async client => {
    const result = await client.query(
      "UPDATE acd.daily_shadow_runs SET state='aborted', finished_at=clock_timestamp(), abort_reason=$2 WHERE day=$1 AND cycle_id=$3 AND state <> 'aborted'",
      [day, checkedReason(reason), cycleId],
    );
    if (!result.rowCount) throw new Error("No active shadow run to abort for that day");
  });
}

type RoutedItem = { outcome: Outcome; reason: string; route?: ShadowPolicyRoute };
const earlyRelevancePrefix = "early-relevance:";

function applyPolicy(policy: ShadowEditorialPolicy | undefined, input: ShadowPolicyInput, retainedDuties: boolean): RoutedItem {
  if (!policy) return { outcome: "review", reason: "manual-review" };
  const route = policy.recommend(input);
  if (route.caseId !== input.caseId || route.proposalId !== (input.storedProposal?.id ?? null)
    || route.policyVersion !== policy.version || route.sourceRevision !== input.sourceRevision
    || route.evidenceRevision !== input.evidenceRevision || route.recordRevision !== input.recordRevision
    || !["include", "exclude", "review", "skip"].includes(route.outcome)
    || !["held", "requires-separate-approval"].includes(route.publicationReadiness)) {
    throw new Error("Editorial policy returned a route for a different case or revision");
  }
  if (route.outcome === "include" || route.outcome === "exclude") {
    const eligible = input.storedProposal?.envelope.proposal.scopeRecommendation;
    const check = input.verification;
    const age = check ? Date.parse(input.now) - Date.parse(check.checkedAt) : NaN;
    const supported = route.outcome === "include"
      ? input.africa && eligible === "in-scope" && input.applyUrl && check?.verifiedApplyUrl === input.applyUrl
      : input.exclusion && eligible === "outside-future-scope";
    if (!retainedDuties || !supported || input.identity !== "confirmed" || input.verification?.availability !== "active"
      || !(age >= 0 && age <= 86_400_000)
      || input.investmentLegalReview || input.conflictingEvidence || input.conflictingProposals) {
      throw new Error("Editorial policy returned an automatic route without the required source evidence");
    }
  }
  const outcomes = { include: "accepted", exclude: "excluded", review: "review", skip: "blocked" } as const;
  return { outcome: outcomes[route.outcome], reason: checkedReason(route.reason), route };
}

export interface RolloverPlanRequest {
  day: string;
  cycleId?: string;
  cases: readonly {
    caseId: string;
    expectedRevisionId: string;
    expectedProposalSetRevision: string;
  }[];
}

interface RolloverBinding {
  caseId: string;
  sourceId: string;
  sourceVacancyKey: string;
  requisitionId: string | null;
  previousRevisionId: string;
  sourceRevision: string;
  evidenceRevision: string;
  recordRevision: string;
  proposalSetRevision: string;
  proposalIds: string[];
  editorialDecisionId: string | null;
}

/** Inspect exact predecessors using the existing trusted, local operator pool. */
export function planDailyShadowRollover(storage: Pool, request: RolloverPlanRequest, now = new Date()) {
  if (request?.day !== localTime(now).day) throw new Error("Rollover requires the current Zurich observation day");
  const { day, cases, cycleId = legacyShadowCycle } = request;
  if (!isShadowCycle(cycleId)) throw new Error("Supply an exact capture digest");
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  if (!Array.isArray(cases) || !cases.length || cases.some(row =>
    typeof row?.caseId !== "string" || !row.caseId.startsWith("discovery:") || !uuid.test(row.caseId.slice("discovery:".length))
    || typeof row.expectedRevisionId !== "string" || !uuid.test(row.expectedRevisionId)
    || typeof row.expectedProposalSetRevision !== "string" || !/^[a-f0-9]{64}$/.test(row.expectedProposalSetRevision))) {
    throw new Error("Supply exact discovery case IDs, predecessor revisions and proposal-set revisions");
  }
  const ids = cases.map(row => row.caseId);
  if (new Set(ids).size !== ids.length) throw new Error("Rollover case IDs must be distinct");

  return transaction(storage, async client => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: [run] } = await client.query<{ state: string; input_hash: string }>(
      "SELECT state, input_hash FROM acd.daily_shadow_runs WHERE day=$1 AND cycle_id=$2", [day, cycleId],
    );
    if (run && run.state !== "running") throw new Error("The Zurich observation day is already sealed");
    const { rows } = await client.query<RolloverBinding>(`
      SELECT s.id AS "caseId", d.source_id AS "sourceId", d.source_key AS "sourceVacancyKey",
        s.payload#>>'{provenance,requisitionId}' AS "requisitionId",
        d.current_revision AS "previousRevisionId", s.source_revision AS "sourceRevision",
        s.evidence_revision AS "evidenceRevision", s.record_revision AS "recordRevision",
        s.set_revision AS "proposalSetRevision", p.ids AS "proposalIds", s.decision_id AS "editorialDecisionId"
      FROM unnest($1::text[]) WITH ORDINALITY AS requested(case_id, ordinal)
      JOIN acd.editorial_state s ON s.id=requested.case_id
      JOIN acd.editorial_discoveries d ON s.id='discovery:'||d.id
      CROSS JOIN LATERAL (
        SELECT coalesce(jsonb_agg(id ORDER BY id), '[]'::jsonb) AS ids
        FROM acd.editorial_proposals
        WHERE case_id=s.id AND source_revision=s.source_revision AND evidence_revision=s.evidence_revision
      ) p
      ORDER BY requested.ordinal
    `, [ids]);
    if (rows.length !== cases.length || rows.some((row, index) =>
      row.previousRevisionId !== cases[index].expectedRevisionId
      || row.proposalSetRevision !== cases[index].expectedProposalSetRevision)) {
      throw new Error("A rollover case is missing or its predecessor or proposal set changed");
    }
    return { day, ...(run ? { action: "resume" as const, inputHash: run.input_hash } : { action: "start" as const }), cases: rows };
  });
}

export interface ResearchRunReceipt {
  evidenceHash: string;
  employersExpected: number;
  employersCompleted: number;
  limitedEmployers: number;
  researchLeads: number;
  officialAdditions: number;
  leadsAwaitingOfficialMatch: number;
}

export type HostedShadowResumeInput = { checks: SourceCheck[]; research?: ResearchRunReceipt };

export function runDailyShadow<Request>(storage: Pool, input: {
  day: string;
  cycleId?: string;
  checks: readonly SourceCheck[];
  registry: Registry;
  classification?: ShadowClassifier<Request>;
  policy?: ShadowEditorialPolicy;
  earlyRelevance?: boolean;
  now?: Date;
  research?: ResearchRunReceipt;
}) {
  const now = input.now ?? new Date();
  const { day, cycleId = legacyShadowCycle, checks, registry, classification, policy, research, earlyRelevance } = input;
  if (!isShadowCycle(cycleId)) throw new Error("Supply an exact capture digest");
  const local = localTime(now);
  if (local.day !== day && !(local.day === nextDay(day) && local.hour < 7)) {
    throw new Error("Process observations during their Zurich collection day or before the next morning window");
  }
  const candidates = verifyInput(checks, registry, day, now);
  const policyVersion = policy ? checkedReason(policy.version) : null;
  const hash = jsonHash({ checks, policyVersion, ...(research && { research }),
    ...(earlyRelevance && { earlyRelevance: EARLY_RELEVANCE_VERSION }) });
  const checksForReport = checks.map(({ sourceId, result }, index) => ({
    sourceId, runId: result.runId, checkedAt: result.checkedAt, outcome: result.outcome,
    issues: result.issues, observations: result.observations.length,
    ...(index === 0 && research && { research }),
  }));

  return serial(storage, async client => {
    await client.query(
      "INSERT INTO acd.daily_shadow_runs(day, input_hash, policy_version, source_checks, cycle_id, resume_input) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
      [day, hash, policyVersion, JSON.stringify(checksForReport), cycleId,
        cycleId === legacyShadowCycle ? null : JSON.stringify({ checks, research })],
    );
    const { rows: [run] } = await client.query<{ input_hash: string; state: string }>(
      "SELECT input_hash, state FROM acd.daily_shadow_runs WHERE day=$1 AND cycle_id=$2", [day, cycleId],
    );
    if (!run || run.input_hash !== hash) throw new Error("Resume with the same pinned observations and policy version");
    if (run.state !== "running") return run.state;

    const seen = new Map<string, number>();
    for (const item of candidates) for (const key of item.keys) seen.set(key, (seen.get(key) ?? 0) + 1);
    for (const candidate of candidates) {
      const { handoff, official, originalEvidence, sourceText, existing, keys, checkedAt, review, authority } = candidate;
      let retainedDuties = candidate.retainedDuties;
      if (handoff.evidence !== originalEvidence) {
        // A run interrupted before this release may already have stored the original
        // empty packet for this capture key. Resume it without changing its revision.
        const { rows: [prior] } = await client.query<{ same: boolean }>(`
          SELECT r.payload#>'{classificationInput,evidence}' = $4::jsonb AS same
          FROM acd.editorial_discoveries d JOIN acd.editorial_discovery_revisions r ON r.discovery_id=d.id
          WHERE d.source_id=$1 AND d.source_key=$2 AND r.capture_key=$3`,
        [handoff.vacancy.sourceId, handoff.vacancy.sourceKey, handoff.captureKey, JSON.stringify(originalEvidence)]);
        if (prior?.same) {
          handoff.evidence = originalEvidence;
          retainedDuties = false;
        }
      }
      const stored = await ingestCollectedVacancy(storage, handoff, registry);
      const { caseId, revisionId } = stored;
      const { rows: [finished] } = await client.query(
        "SELECT 1 FROM acd.daily_shadow_items WHERE day=$1 AND case_id=$2 AND cycle_id=$3", [day, caseId, cycleId],
      );
      if (finished) continue;
      const { rows: [peer] } = await client.query(
        "SELECT 1 FROM acd.daily_shadow_items WHERE case_id <> $1 AND identity_keys && $2::text[] LIMIT 1", [caseId, keys],
      );
      const duplicate = existing || Boolean(peer) || keys.some(key => seen.get(key)! > 1)
        || handoff.availability === "duplicate";
      const deadline = handoff.vacancy.deadline;
      const expired = deadline && publicationDay(deadline) !== null && deadline < day;
      const blocked = duplicate ? "duplicate-identity" : expired || review?.availability === "expired" ? "deadline-passed"
        : handoff.availability === "withdrawn" || review?.availability === "closed" ? "withdrawn"
        : !handoff.vacancy.description?.trim() && !retainedDuties ? "insufficient-source-evidence"
        : !official || handoff.availability === "unverified" ? "unverified-official-application" : null;
      let screen = earlyRelevance && !blocked && review?.identity === "confirmed" && review.availability === "active"
        ? screenEarlyRelevance({ description: handoff.vacancy.description, evidence: handoff.evidence,
          location: handoff.country ?? handoff.vacancy.location,
          completeOfficialSource: Boolean(authority) && !handoff.vacancy.descriptionTruncated && !handoff.retainedListing,
          investmentLegalReview: handoff.investmentLegalReview, conflictingEvidence: review.conflictingEvidence }) : undefined;
      if (screen?.disposition === "screen-out") {
        const { rows: [prior] } = await client.query<{ unreviewed: boolean }>(
          "SELECT NOT legal_required AND NOT conflicting AND proposal_count=0 AND decision_id IS NULL AS unreviewed"
          + " FROM acd.editorial_state WHERE id=$1", [caseId],
        );
        if (!prior?.unreviewed) screen = undefined;
      }
      let inference = "not-requested";
      if (!blocked && screen?.disposition !== "screen-out" && classification) {
        if (await latestPause(client)) inference = "paused";
        else {
          try {
            inference = (await classifyEditorialCase(classification.producer, caseId, classification.adapter, classification.respond)).status;
          } catch (error) {
            inference = error instanceof InvalidEditorialProposal ? "invalid-output" : "error";
          }
          if (["error", "held", "in-progress"].includes(inference)) {
            await client.query("INSERT INTO acd.daily_shadow_inference_control (paused, reason) VALUES (true, $1)",
              ["Inference " + inference + " for " + caseId + "; inspect the durable claim before resuming"]);
            // Leave this item pending. After an explicit resume, a held claim stays
            // held and can be routed manually by running without a classifier.
            return "paused";
          }
        }
        if (inference === "paused") return "paused";
      }
      await transaction(storage, async tx => {
        await tx.query("SELECT acd.lock_editorial_case($1)", [caseId]);
        const { rows: [state] } = await tx.query<CaseState>(
          "SELECT s.source_revision, s.evidence_revision, s.record_revision, s.set_revision, s.legal_required, s.conflicting, d.current_revision, s.decision_id,"
          + " p.id AS proposal_id, p.envelope, acd.editorial_excerpts(s.input, s.payload) AS excerpts FROM acd.editorial_state s"
          + " JOIN acd.editorial_discoveries d ON s.id = 'discovery:' || d.id"
          + " LEFT JOIN LATERAL (SELECT id, envelope FROM acd.editorial_proposals"
          + "   WHERE case_id = s.id AND source_revision = s.source_revision AND evidence_revision = s.evidence_revision"
          + "   ORDER BY received_at DESC, id DESC LIMIT 1) p ON true WHERE s.id=$1", [caseId],
        );
        if (state?.current_revision !== revisionId) throw new Error("Discovery changed during daily routing; inspect the current revision");
        const { sourceUrl, applyUrl } = handoff.vacancy;
        const sourceRevision = state.source_revision;
        const recordRevision = state.record_revision;
        const sourceBound = (finding: { citation: { quote: string } } | undefined) =>
          finding?.citation.quote.trim() && sourceText.includes(finding.citation.quote);
        const verifiedLocation = review?.africa?.basis === "african-location" && review.africa.citation.ref === "locationDisplay"
          && review.africa.citation.quote === handoff.vacancy.location
          && Boolean(handoff.country || CANDIDATE_COUNTRIES.some(country => country === review.verifiedCountry));
        const excerpts = retainedDuties ? state.excerpts : Object.fromEntries(
          Object.entries(state.excerpts).filter(([ref]) => !ref.startsWith("duty:")),
        );
        const screened = screen?.disposition === "screen-out" && !state.legal_required && !state.conflicting && !state.proposal_id && !state.decision_id
          ? screen : undefined;
        const screenReason = screened && earlyRelevancePrefix + screened.reason;
        const result: RoutedItem = blocked ? { outcome: "blocked", reason: blocked }
          : screenReason && screened ? { outcome: "blocked", reason: screenReason,
            route: { caseId, sourceRevision, evidenceRevision: state.evidence_revision, recordRevision,
              policyVersion: EARLY_RELEVANCE_VERSION, proposalId: null, outcome: "skip", reason: screenReason,
              eligibility: null, classification: null, publicationReadiness: "held", earlyRelevance: screened } }
          : inference === "invalid-output" ? { outcome: "review", reason: "invalid-editorial-response" }
          : applyPolicy(policy, {
          caseId, sourceRevision, recordRevision, evidenceRevision: state.evidence_revision, sourceUrl, applyUrl: applyUrl ?? "",
          boardSection: "Jobs", identity: review?.identity ?? "ambiguous", excerpts, now: now.toISOString(),
          investmentLegalReview: state.legal_required, conflictingEvidence: review?.conflictingEvidence === true,
          conflictingProposals: state.conflicting,
          verification: review && authority ? {
            sourceUrl: review.sourceUrl, sourceRevision, recordRevision, checkedAt: review.checkedAt, authority,
            availability: review.availability, verifiedApplyUrl: review.verifiedApplyUrl,
          } : undefined,
          africa: verifiedLocation || sourceBound(review?.africa) ? review?.africa : undefined,
          exclusion: sourceBound(review?.exclusion) ? review?.exclusion : undefined,
          storedProposal: state.envelope && state.proposal_id ? { id: state.proposal_id, envelope: state.envelope } : undefined,
        }, retainedDuties);
        await tx.query(
          "INSERT INTO acd.daily_shadow_items(day,case_id,revision_id,checked_at,outcome,reason,inference_status,proposal_id,proposal_set_revision,identity_keys,policy_route,source_review,cycle_id)"
          + " VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
          [day, caseId, revisionId, checkedAt, result.outcome, result.reason, inference, inference === "invalid-output" ? null : state.proposal_id,
            state.set_revision, keys, result.route ?? null, review ?? null, cycleId],
        );
      });
    }
    await client.query("UPDATE acd.daily_shadow_runs SET state='complete', finished_at=clock_timestamp(), resume_input=NULL WHERE day=$1 AND cycle_id=$2", [day, cycleId]);
    return "complete";
  });
}

interface ReportRow {
  case_id: string;
  outcome: Outcome;
  reason: string;
  inference_status: string;
  revision_id: string;
  current_revision: string;
  same_proposals: boolean;
  legal_required: boolean;
  conflicting: boolean;
  checked_at: Date;
  apply_url: string | null;
  available: boolean;
  deadline: string | null;
  source_revision: string;
  evidence_revision: string;
  record_revision: string;
  proposal_set_revision: string;
  proposal_id: string | null;
  proposal: EditorialEnvelope | null;
  policy_route: ShadowPolicyRoute | null;
  source_review: ShadowSourceReview | null;
  captured_title: string;
  captured_source_url: string;
  captured_location: string | null;
  capture: { discoveredAt: string; description?: string; requisitionId?: string;
    officialDeadline?: string; employerId: string; registrySourceUrl: string } | null;
  source_id: string;
  source_key: string;
  current_decision_id: string | null;
  decision_proposal_id: string | null;
  publication_readiness: string;
  morning_check: MorningReceipt | null;
  last_negative_check: Date | null;
  requires_current_review: boolean | null;
  decisions: {
    id: string; actorId: string; at: string; request: {
      action: string; eligibility: string; reason: string;
    }; result: unknown; proposalId: string; previousDecisionId: string | null;
    originalPrediction: EditorialEnvelope;
  }[];
}

const reportQuery = "SELECT i.case_id, i.outcome, i.reason, i.inference_status, i.revision_id, i.checked_at,"
  + " d.current_revision, i.proposal_set_revision=s.set_revision AS same_proposals, s.legal_required, s.conflicting,"
  + " s.payload->>'applyUrl' AS apply_url, s.payload->>'availability'='available' AS available,"
  + " s.payload->>'deadlineDate' AS deadline, s.source_revision, s.evidence_revision, s.record_revision,"
  + " s.set_revision AS proposal_set_revision, i.proposal_id, p.envelope AS proposal,"
  + " i.policy_route, i.source_review, r.payload#>>'{classificationInput,title}' AS captured_title,"
  + " r.payload#>>'{classificationInput,sourceUrl}' AS captured_source_url,"
  + " CASE WHEN r.payload#>'{provenance,locationVerification}' IS NULL THEN r.payload->>'locationDisplay' END AS captured_location,"
  + " r.payload->'provenance' AS capture, d.source_id, d.source_key,"
  + " s.decision_id AS current_decision_id, decision.proposal_id AS decision_proposal_id, s.publication_readiness,"
  + " coalesce(feedback.decisions, '[]'::jsonb) AS decisions, refresh.receipt AS morning_check,"
  + " negatives.checked_at AS last_negative_check, negatives.requires_review AS requires_current_review"
  + " FROM acd.daily_shadow_items i JOIN acd.daily_shadow_runs run USING (day,cycle_id)"
  + " JOIN acd.editorial_discovery_revisions r ON r.id=i.revision_id"
  + " JOIN acd.editorial_discoveries d ON i.case_id='discovery:'||d.id"
  + " JOIN acd.editorial_state s ON s.id = i.case_id"
  + " LEFT JOIN acd.editorial_proposals p ON p.id=i.proposal_id"
  + " LEFT JOIN acd.editorial_decisions decision ON decision.id=s.decision_id"
  + " LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object("
  + "  'id', e.id, 'actorId', e.actor_id, 'at', e.recorded_at, 'request', e.request, 'result', e.result,"
  + "  'proposalId', e.proposal_id, 'previousDecisionId', e.previous_id, 'originalPrediction', original.envelope)"
  + "  ORDER BY e.recorded_at,e.id) AS decisions"
  + "  FROM acd.editorial_decisions e JOIN acd.editorial_proposals original ON original.id=e.proposal_id"
  + "  WHERE e.case_id=i.case_id AND e.recorded_at >= run.created_at) feedback ON true"
  + " LEFT JOIN LATERAL (SELECT jsonb_build_object('outcome', m.outcome, 'attestation', m.attestation,"
  + "  'requiresCurrentReview', m.requires_current_review, 'recordedAt', m.recorded_at) AS receipt"
  + "  FROM acd.daily_shadow_morning_checks m WHERE m.day=i.day AND m.cycle_id=i.cycle_id AND m.case_id=i.case_id"
  + "  ORDER BY m.checked_at DESC, (m.outcome <> 'verified') DESC, m.check_key DESC LIMIT 1) refresh ON true"
  // Archived explicit conflicts may have an unset review flag.
  + " LEFT JOIN LATERAL (SELECT max(m.checked_at) AS checked_at,"
  + "  bool_or(m.requires_current_review OR m.outcome IN ('conflicting', 'closed', 'expired')) AS requires_review"
  + "  FROM acd.daily_shadow_morning_checks m WHERE m.day=i.day AND m.cycle_id=i.cycle_id AND m.case_id=i.case_id AND m.outcome <> 'verified') negatives ON true"
  + " WHERE i.day=$1 AND i.cycle_id=$2";

function isCurrent(row: ReportRow) {
  return row.revision_id === row.current_revision && row.same_proposals;
}

function morningBinding(row: ReportRow): MorningBinding {
  return { revisionId: row.revision_id, sourceRevision: row.source_revision, evidenceRevision: row.evidence_revision,
    recordRevision: row.record_revision, proposalSetRevision: row.proposal_set_revision,
    proposalId: row.decision_proposal_id ?? row.proposal_id, editorialDecisionId: row.current_decision_id };
}

function matchesMorningBinding(check: ShadowMorningCheck, row: ReportRow) {
  const expected = morningBinding(row);
  return (Object.keys(expected) as (keyof MorningBinding)[]).every(key => check[key] === expected[key]);
}

/** Only positive checks attached to the sealed evidence and current editorial state can refresh an original receipt. */
export async function readCurrentMorningProofs(storage: Pick<Pool, "query">, day: string, caseIds: string[], cycleId = legacyShadowCycle) {
  const { rows } = await storage.query<{ case_id: string; attestation: ShadowMorningCheck }>(`
    SELECT latest.case_id,latest.attestation FROM (
      SELECT DISTINCT ON (m.case_id) m.case_id,m.outcome,m.attestation,m.checked_at
      FROM acd.daily_shadow_morning_checks m WHERE m.day=$1 AND m.case_id=ANY($2::text[]) AND m.cycle_id=$3
      ORDER BY m.case_id,m.checked_at DESC,(m.outcome <> 'verified') DESC,m.check_key DESC
    ) latest
    JOIN acd.daily_shadow_items i ON i.day=$1 AND i.cycle_id=$3 AND i.case_id=latest.case_id
    JOIN acd.editorial_state s ON s.id=i.case_id
    WHERE latest.outcome='verified'
      AND latest.attestation->>'revisionId'=i.revision_id::text
      AND latest.attestation->>'sourceRevision'=s.source_revision
      AND latest.attestation->>'evidenceRevision'=s.evidence_revision
      AND latest.attestation->>'recordRevision'=s.record_revision
      AND latest.attestation->>'proposalSetRevision'=s.set_revision
      AND latest.attestation->>'editorialDecisionId' IS NOT DISTINCT FROM s.decision_id::text
      AND NOT EXISTS (SELECT 1 FROM acd.daily_shadow_morning_checks conflict
        WHERE conflict.case_id=i.case_id AND conflict.outcome<>'verified'
          AND conflict.checked_at >= (i.source_review->>'checkedAt')::timestamptz
          AND (conflict.checked_at>=latest.checked_at OR conflict.requires_current_review
            OR conflict.outcome IN ('conflicting','closed','expired')))`, [day, caseIds, cycleId]);
  return new Map(rows.map(row => [row.case_id, row.attestation.verification]));
}

export function refreshedSourceReview(review: ShadowSourceReview | null, verification: ShadowMorningCheck["verification"]) {
  return review && verification && verification.sourceUrl === review.sourceUrl &&
    verification.applyUrl === review.verifiedApplyUrl && verification.contentHash === review.contentHash &&
    Date.parse(verification.applyCheckedAt) >= Date.parse(verification.sourceCheckedAt) &&
    Date.parse(verification.sourceCheckedAt) > Date.parse(review.checkedAt)
    ? { ...review, checkedAt: verification.sourceCheckedAt } : review;
}

export function recordDailyShadowMorningCheck(storage: Pool, check: ShadowMorningCheck, registry: Registry, now = new Date()) {
  const cycleId = check.cycleId ?? legacyShadowCycle;
  const checkKey = checkedReason(check.checkKey);
  checkedReason(check.reason);
  const checkedAt = timestamp(check.checkedAt);
  if (!isShadowCycle(cycleId) || checkKey !== check.checkKey || checkedAt > now || !/^\d{4}-\d\d-\d\d$/.test(check.day)
    || !/^discovery:[a-f0-9-]{36}$/.test(check.caseId)
    || !["verified", "failed", "unknown", "conflicting", "closed", "expired"].includes(check.outcome)
    || Boolean(check.verification) !== (check.outcome === "verified")) {
    throw new Error("Supply a dated check of the exact discovery and its actual source and Apply result");
  }
  return serial(storage, () => transaction(storage, async tx => {
    const { rows: [prior] } = await tx.query<Pick<MorningReceipt, "outcome" | "attestation">>(
      `SELECT outcome, attestation FROM acd.daily_shadow_morning_checks
       WHERE day=$1 AND case_id=$2 AND check_key=$3 AND cycle_id=$4`, [check.day, check.caseId, checkKey, cycleId],
    );
    if (prior) {
      if (jsonHash(prior.attestation) !== jsonHash(check)) throw new Error("Morning check key reused with conflicting evidence");
      return { disposition: "already-exists" as const, outcome: prior.outcome };
    }
    await tx.query("SELECT acd.lock_editorial_case($1)", [check.caseId]);
    const { rows: [run] } = await tx.query<{ state: string }>("SELECT state FROM acd.daily_shadow_runs WHERE day=$1 AND cycle_id=$2", [check.day, cycleId]);
    if (run?.state !== "complete") throw new Error("Morning checks require a completed shadow run");
    const { rows: [row] } = await tx.query<ReportRow>(reportQuery + " AND i.case_id=$3", [check.day, cycleId, check.caseId]);
    if (!row || row.revision_id !== row.current_revision || !matchesMorningBinding(check, row)) {
      throw new Error("Morning check does not match the current case, revision, proposal set and decision of the sealed run");
    }
    const { capture } = row;
    const source = registry.sources.find(item => item.id === row.source_id);
    if (!capture?.requisitionId?.trim() || check.requisitionId !== capture.requisitionId
      || check.sourceId !== row.source_id || check.sourceVacancyKey !== row.source_key
      || !source || source.url !== capture.registrySourceUrl || source.employerId !== capture.employerId
      || !["official_ats", "official_careers"].includes(source.type) || checkedAt < row.checked_at) {
      throw new Error("Morning check does not match the registered official posting and requisition");
    }
    let outcome = check.outcome;
    if (check.verification) {
      const proof = check.verification;
      const sourceAt = timestamp(proof.sourceCheckedAt);
      const applyAt = timestamp(proof.applyCheckedAt);
      if (sourceAt < row.checked_at || applyAt < sourceAt
        || checkedAt.getTime() !== applyAt.getTime()
        || !https(proof.sourceUrl) || !https(proof.applyUrl) || !/^[a-f0-9]{64}$/.test(proof.contentHash)
        || !(proof.deadline === null || (typeof proof.deadline === "string" && publicationDay(proof.deadline) !== null))) {
        throw new Error("Invalid source or Apply proof or check time");
      }
      const text = collectedText(row.captured_title, row.captured_location, capture.description);
      if (proof.sourceUrl !== row.captured_source_url || proof.applyUrl !== row.apply_url
        || proof.requisitionId !== capture.requisitionId || proof.deadline !== (capture.officialDeadline ?? null)
        || proof.contentHash !== createHash("sha256").update(text).digest("hex")) {
        outcome = "conflicting";
      }
    }
    const requiresReview = outcome === "conflicting" || outcome === "closed" || outcome === "expired";
    await tx.query(`INSERT INTO acd.daily_shadow_morning_checks(day, case_id, check_key, checked_at, outcome, requires_current_review, attestation,cycle_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [check.day, check.caseId, checkKey, checkedAt, outcome, requiresReview, check, cycleId]);
    return { disposition: "created" as const, outcome };
  }));
}

function hasFreshMorningEvidence(row: ReportRow, now: Date) {
  const fresh = (value: string | Date | undefined) => {
    const age = now.getTime() - (value instanceof Date ? value.getTime() : Date.parse(value ?? ""));
    return age >= 0 && age < 86_400_000;
  };
  if (row.morning_check) {
    const { outcome, attestation } = row.morning_check;
    const proof = attestation.verification;
    const negativeAt = row.last_negative_check?.getTime() ?? -Infinity;
    return outcome === "verified" && !row.requires_current_review && matchesMorningBinding(attestation, row) && !!proof
      && fresh(proof.sourceCheckedAt) && fresh(proof.applyCheckedAt)
      && Date.parse(proof.applyCheckedAt) >= Date.parse(proof.sourceCheckedAt)
      && Date.parse(proof.sourceCheckedAt) > negativeAt && Date.parse(proof.applyCheckedAt) > negativeAt;
  }
  const review = row.source_review;
  return fresh(row.checked_at) && fresh(row.capture?.discoveredAt) && fresh(review?.checkedAt)
    && review?.identity === "confirmed" && review.availability === "active" && !review.conflictingEvidence
    && review.sourceUrl === row.captured_source_url && review.verifiedApplyUrl === row.apply_url;
}

export function dailyShadowReport(storage: Pool, day: string, now = new Date(), cycleId?: string) {
  if (cycleId !== undefined && !isShadowCycle(cycleId)) throw new Error("Supply an exact capture digest");
  return serial(storage, async client => {
    const { rows: [run] } = await client.query<{
      state: string; policy_version: string | null; source_checks: { observations: number; outcome: string }[]; abort_reason: string | null; cycle_id: string;
    }>(`SELECT state, policy_version, source_checks, abort_reason, cycle_id FROM acd.daily_shadow_runs
      WHERE day=$1 AND ($2::text IS NULL OR cycle_id=$2) ORDER BY created_at DESC,cycle_id DESC LIMIT 1`, [day, cycleId ?? null]);
    if (!run) throw new Error("No shadow run for that day");
    const { rows } = await client.query<ReportRow>(reportQuery + " ORDER BY i.case_id", [day, run.cycle_id]);
    const local = localTime(now);
    const evening = run.state !== "aborted" && ((local.day === day && local.hour >= 18)
      || (local.day === nextDay(day) && local.hour < 7));
    const morning = run.state === "complete" && local.day === nextDay(day) && local.hour >= 7 && local.hour < 18;
    const queue = rows.filter(row => {
      if (["unavailable", "expired"].includes(row.publication_readiness)) return false;
      if (row.reason.startsWith(earlyRelevancePrefix)) return !isCurrent(row);
      if (row.outcome === "blocked") return ["unverified-official-application", "insufficient-source-evidence"].includes(row.reason);
      if (!isCurrent(row)) return true;
      return row.outcome === "review" && ["requires-editorial-review", "on-hold", "requires-source-verification"]
        .includes(row.publication_readiness);
    });
    const sample = { reviewed: 0, falseInclusions: 0, falseExclusions: 0 };
    const publish = [];
    for (const row of rows) {
      const human = row.decisions.find(decision => decision.id === row.current_decision_id);
      const eligibility = human?.request.eligibility;
      // Count explicit judgements on the same observed revision and proposal set.
      if (isCurrent(row) && human?.proposalId === row.policy_route?.proposalId && ["accepted", "excluded"].includes(row.outcome)
        && ["in-scope", "outside-future-scope"].includes(eligibility ?? "")
        && ["accept", "correct", "reject"].includes(human?.request.action ?? "")) {
        sample.reviewed++;
        if (row.outcome === "accepted" && eligibility === "outside-future-scope") sample.falseInclusions++;
        if (row.outcome === "excluded" && eligibility === "in-scope") sample.falseExclusions++;
      }
      if (!morning || !isCurrent(row) || row.outcome === "blocked" || !row.available || !https(row.apply_url ?? undefined)
        || (row.deadline && row.deadline < local.day) || !hasFreshMorningEvidence(row, now)) continue;

      const editorial = row.publication_readiness === "requires-separate-publication-approval";
      const automatic = !row.current_decision_id && row.outcome === "accepted" && !row.legal_required && !row.conflicting
        && row.policy_route?.publicationReadiness === "requires-separate-approval"
        && row.policy_route.recordRevision === row.record_revision
        && row.proposal?.proposal.result.kind === "mapped";
      if (!editorial && !automatic) continue;
      publish.push({ caseId: row.case_id, ...morningBinding(row), applyUrl: row.apply_url,
        decision: editorial ? "editorial" : "automatic", state: "requires-separate-publication-approval" });
    }
    const routing = { accepted: 0, excluded: 0, review: 0, blocked: 0 };
    const inference: Record<string, number> = {};
    const blockers: Record<string, number> = {};
    for (const row of rows) {
      routing[row.outcome]++;
      if (row.outcome === "blocked") blockers[row.reason] = (blockers[row.reason] ?? 0) + 1;
      inference[row.inference_status] = (inference[row.inference_status] ?? 0) + 1;
    }
    const policyRoutes = rows.flatMap(row => row.policy_route ? [row.policy_route] : []);
    const samplingPacket = (Object.keys(routing) as Outcome[]).map(outcome => {
      const cohort = rows.filter(row => row.outcome === outcome && isCurrent(row));
      const candidates = cohort.sort((left, right) =>
        left.captured_source_url.localeCompare(right.captured_source_url) || left.case_id.localeCompare(right.case_id))
        .slice(0, 3).map(row => ({
          caseId: row.case_id, title: row.captured_title, sourceUrl: row.captured_source_url, route: row.policy_route,
          reason: row.reason, sourceVerified: row.source_review?.verifiedApplyUrl === row.apply_url && Boolean(row.apply_url),
        }));
      return { outcome, eligibleForSampling: cohort.length, candidates };
    });
    return {
      mode: "shadow" as const, day, cycleId: run.cycle_id, state: run.state, abortReason: run.abort_reason, policyVersion: run.policy_version,
      observed: run.source_checks.reduce((total, check) => total + check.observations, 0),
      sourceChecks: run.source_checks, routing, blockers, staleCases: rows.filter(row => !isCurrent(row)).length, inference, pauseReason: await latestPause(client), sample,
      latestMorningChecks: rows.flatMap(row => row.morning_check ? [{ ...row.morning_check,
        caseRequiresCurrentReview: row.requires_current_review === true }] : []),
      morningCheckTargets: run.state === "complete" ? rows.flatMap(row => row.revision_id === row.current_revision && row.outcome !== "blocked"
        && row.available && row.capture?.requisitionId ? [{ caseId: row.case_id, ...morningBinding(row),
          sourceId: row.source_id, sourceVacancyKey: row.source_key, requisitionId: row.capture.requisitionId,
          sourceUrl: row.captured_source_url, applyUrl: row.apply_url }] : []) : [],
      policyRoutes, samplingPacket,
      feedback: rows.flatMap(row => row.decisions.map(decision => ({
        caseId: row.case_id, prediction: row.proposal, route: row.outcome, routeReason: row.reason, ...decision,
      }))),
      eveningReview: evening ? queue.map(row => ({ caseId: row.case_id,
        reason: isCurrent(row) ? row.reason : "case-or-proposals-changed",
        reviewQueue: row.legal_required ? "investment-legal" : row.outcome === "blocked" || row.reason.startsWith("verify-")
          ? "source-verification" : "editorial",
      })) : [],
      proposedMorningBatch: publish,
    };
  });
}
