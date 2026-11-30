import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { MonitoringSourceResult } from "../../../src/contracts/acd-v2.ts";
import { publicationDay } from "../../../src/lib/job-freshness.ts";
import { normalizeUrl } from "../normalize.ts";
import type { Employer, Source } from "../types.ts";
import { classifyEditorialCase, type ClassificationAdapter } from "./classification-integration.ts";
import { transaction } from "./database.ts";
import { ingestCollectedVacancy, type CollectionHandoff } from "./discovery-handoff.ts";
import type { EditorialEnvelope } from "./editorial.ts";
import { jsonHash } from "./revisions.ts";

export interface SourceCheck {
  sourceId: string;
  result: MonitoringSourceResult;
  vacancies: readonly CollectionHandoff[];
}

type Registry = { employers: readonly Employer[]; sources: readonly Source[] };
type Outcome = "accepted" | "excluded" | "review" | "blocked";

/** Supplied by trusted server code after the policy owner reviews it. Omit for manual routing. */
export interface ShadowEditorialPolicy {
  version: string;
  recommend(envelope: Readonly<EditorialEnvelope>):
    { decision: "include" | "exclude" | "review"; reason: string };
}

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

function identityKeys(handoff: CollectionHandoff) {
  const { employerId, requisitionId, sourceUrl, applyUrl } = handoff.vacancy;
  const keys = requisitionId?.trim() ? [jsonHash(["requisition", employerId, requisitionId.trim().toLowerCase()])] : [];
  for (const value of [sourceUrl, applyUrl]) {
    if (!https(value)) continue;
    const canonical = normalizeUrl(value);
    if (!canonical) continue;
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
    const failed = result.outcome === "failed" || result.outcome === "manual-review-required";
    if (!source || source.employerId !== result.employerId || source.url !== result.sourceUrl
      || !result.runId?.trim() || localTime(checkedAt).day !== day || checkedAt > now
      || !["success", "partial", "failed", "manual-review-required"].includes(result.outcome)
      || !result.issues.every(issue => typeof issue === "string" && issue.trim())
      || (result.outcome !== "success" && !result.issues.length)
      || (failed && result.observations.length)
      || result.observations.length !== check.vacancies.length
      || new Set(result.observations.map(item => item.sourceVacancyKey)).size !== result.observations.length
      || new Set(check.vacancies.map(item => item.vacancy.sourceKey)).size !== check.vacancies.length) {
      throw new Error("Source check and vacancy handoffs disagree for " + check.sourceId);
    }
    return check.vacancies.map(handoff => {
      const { vacancy } = handoff;
      const observation = result.observations.find(row => row.sourceVacancyKey === vacancy.sourceKey);
      // Agent D's monitoringResult hashes this exact text from the same raw vacancy.
      const text = [vacancy.title, vacancy.location, vacancy.description].filter(Boolean).join("\n\n");
      if (!observation || vacancy.sourceId !== source.id || vacancy.employerId !== source.employerId
        || observation.sourceUrl !== vacancy.sourceUrl || observation.fetchedAt !== vacancy.discoveredAt
        || observation.sourceText !== text || observation.contentHash !== createHash("sha256").update(text).digest("hex")
        || localTime(timestamp(observation.fetchedAt)).day !== day || timestamp(observation.fetchedAt) > checkedAt) {
        throw new Error("Raw vacancy does not match its registered source observation");
      }
      const official = ["official_ats", "official_careers"].includes(source.type)
        && vacancy.applicationRouteStatus === "available" && https(vacancy.sourceUrl) && https(vacancy.applyUrl)
        && (!vacancy.deadline || publicationDay(vacancy.deadline) !== null);
      const retainedDuties = handoff.evidence.responsibilities.length > 0
        && handoff.evidence.responsibilities.every(duty => duty.trim() && vacancy.description?.includes(duty));
      return { handoff, official, retainedDuties, sourceText: text, checkedAt: result.checkedAt,
        existing: Boolean(observation.existingOpportunityId), keys: identityKeys(handoff) };
    });
  });
}

interface CaseState {
  source_revision: string;
  evidence_revision: string;
  set_revision: string;
  legal_required: boolean;
  conflicting: boolean;
  current_revision: string;
  envelope: EditorialEnvelope | null;
  proposal_id: string | null;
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

export function abortDailyShadow(storage: Pool, day: string, reason: string) {
  return serial(storage, async client => {
    const result = await client.query(
      "UPDATE acd.daily_shadow_runs SET state='aborted', finished_at=clock_timestamp(), abort_reason=$2 WHERE day=$1 AND state <> 'aborted'",
      [day, checkedReason(reason)],
    );
    if (!result.rowCount) throw new Error("No active shadow run to abort for that day");
  });
}

function applyPolicy(policy: ShadowEditorialPolicy | undefined, state: CaseState, sourceText: string | null) {
  const review = (reason: string) => ({ outcome: "review" as const, reason });
  if (state.legal_required) return review("mandatory-investment-legal-review");
  if (state.conflicting) return review("conflicting-proposals");
  if (!state.envelope) return review("no-current-proposal");
  if (!policy || !sourceText) return review("manual-review-or-insufficient-source-evidence");
  const { proposal, citations } = state.envelope;
  const { decision, reason } = policy.recommend(state.envelope);
  if (!["include", "exclude", "review"].includes(decision)) throw new Error("Invalid editorial policy outcome");
  if (!citations.eligibility.some(citation => /^duty:\d+$/.test(citation.ref)) || !citations.geography.some(citation => sourceText.includes(citation.quote))) {
    return review("insufficient-duty-or-geography-citations");
  }
  if (decision === "include" && proposal.scopeRecommendation === "in-scope") {
    return { outcome: "accepted" as const, reason: checkedReason(reason) };
  }
  if (decision === "exclude" && proposal.scopeRecommendation === "outside-future-scope") {
    return { outcome: "excluded" as const, reason: checkedReason(reason) };
  }
  return review(checkedReason(reason));
}

export function runDailyShadow<Request>(storage: Pool, input: {
  day: string;
  checks: readonly SourceCheck[];
  registry: Registry;
  classification?: ShadowClassifier<Request>;
  policy?: ShadowEditorialPolicy;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const { day, checks, registry, classification, policy } = input;
  const local = localTime(now);
  if (local.day !== day && !(local.day === nextDay(day) && local.hour < 7)) {
    throw new Error("Process observations during their Zurich collection day or before the next morning window");
  }
  const candidates = verifyInput(checks, registry, day, now);
  const policyVersion = policy ? checkedReason(policy.version) : null;
  const hash = jsonHash({ checks, policyVersion });
  const checksForReport = checks.map(({ sourceId, result }) => ({
    sourceId, runId: result.runId, checkedAt: result.checkedAt, outcome: result.outcome,
    issues: result.issues, observations: result.observations.length,
  }));

  return serial(storage, async client => {
    await client.query(
      "INSERT INTO acd.daily_shadow_runs(day, input_hash, policy_version, source_checks) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [day, hash, policyVersion, JSON.stringify(checksForReport)],
    );
    const { rows: [run] } = await client.query<{ input_hash: string; state: string }>(
      "SELECT input_hash, state FROM acd.daily_shadow_runs WHERE day=$1", [day],
    );
    if (run.input_hash !== hash) throw new Error("Resume with the same pinned observations and policy version");
    if (run.state !== "running") return run.state;

    const seen = new Map<string, number>();
    for (const item of candidates) for (const key of item.keys) seen.set(key, (seen.get(key) ?? 0) + 1);
    for (const candidate of candidates) {
      const { handoff, official, retainedDuties, sourceText, existing, keys, checkedAt } = candidate;
      const stored = await ingestCollectedVacancy(storage, handoff, registry);
      const { caseId, revisionId } = stored;
      const { rows: [finished] } = await client.query(
        "SELECT 1 FROM acd.daily_shadow_items WHERE day=$1 AND case_id=$2", [day, caseId],
      );
      if (finished) continue;
      const { rows: [peer] } = await client.query(
        "SELECT 1 FROM acd.daily_shadow_items WHERE case_id <> $1 AND identity_keys && $2::text[] LIMIT 1", [caseId, keys],
      );
      const duplicate = existing || Boolean(peer) || keys.some(key => seen.get(key)! > 1)
        || handoff.availability === "duplicate";
      const deadline = handoff.vacancy.deadline;
      const expired = deadline && publicationDay(deadline) !== null && deadline < day;
      const blocked = duplicate ? "duplicate-identity" : expired ? "deadline-passed"
        : handoff.availability === "withdrawn" ? "withdrawn"
        : !official || handoff.availability === "unverified" ? "unverified-official-application" : null;
      let inference = "not-requested";
      if (!blocked && classification) {
        if (await latestPause(client)) inference = "paused";
        else {
          try {
            inference = (await classifyEditorialCase(classification.producer, caseId, classification.adapter, classification.respond)).status;
          } catch {
            inference = "error";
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
          "SELECT s.source_revision, s.evidence_revision, s.set_revision, s.legal_required, s.conflicting, d.current_revision,"
          + " p.id AS proposal_id, p.envelope FROM acd.editorial_state s"
          + " JOIN acd.editorial_discoveries d ON s.id = 'discovery:' || d.id"
          + " LEFT JOIN LATERAL (SELECT id, envelope FROM acd.editorial_proposals"
          + "   WHERE case_id = s.id AND source_revision = s.source_revision AND evidence_revision = s.evidence_revision"
          + "   ORDER BY received_at DESC, id DESC LIMIT 1) p ON true WHERE s.id=$1", [caseId],
        );
        if (state?.current_revision !== revisionId) throw new Error("Discovery changed during daily routing; inspect the current revision");
        const result = blocked ? { outcome: "blocked" as const, reason: blocked } : applyPolicy(policy, state, retainedDuties ? sourceText : null);
        await tx.query(
          "INSERT INTO acd.daily_shadow_items(day,case_id,revision_id,checked_at,outcome,reason,inference_status,proposal_id,proposal_set_revision,identity_keys)"
          + " VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
          [day, caseId, revisionId, checkedAt, result.outcome, result.reason, inference, state.proposal_id, state.set_revision, keys],
        );
      });
    }
    await client.query("UPDATE acd.daily_shadow_runs SET state='complete', finished_at=clock_timestamp() WHERE day=$1", [day]);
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
  current_decision_id: string | null;
  publication_readiness: string;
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
  + " s.decision_id AS current_decision_id, s.publication_readiness,"
  + " coalesce(feedback.decisions, '[]'::jsonb) AS decisions"
  + " FROM acd.daily_shadow_items i JOIN acd.daily_shadow_runs run USING (day)"
  + " JOIN acd.editorial_discoveries d ON i.case_id='discovery:'||d.id"
  + " JOIN acd.editorial_state s ON s.id = i.case_id"
  + " LEFT JOIN acd.editorial_proposals p ON p.id=i.proposal_id"
  + " LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object("
  + "  'id', e.id, 'actorId', e.actor_id, 'at', e.recorded_at, 'request', e.request, 'result', e.result,"
  + "  'proposalId', e.proposal_id, 'previousDecisionId', e.previous_id, 'originalPrediction', original.envelope)"
  + "  ORDER BY e.recorded_at,e.id) AS decisions"
  + "  FROM acd.editorial_decisions e JOIN acd.editorial_proposals original ON original.id=e.proposal_id"
  + "  WHERE e.case_id=i.case_id AND e.recorded_at >= run.created_at) feedback ON true"
  + " WHERE i.day=$1 ORDER BY i.case_id";

export function dailyShadowReport(storage: Pool, day: string, now = new Date()) {
  return serial(storage, async client => {
    const { rows: [run] } = await client.query<{
      state: string; policy_version: string | null; source_checks: { observations: number; outcome: string }[]; abort_reason: string | null;
    }>("SELECT state, policy_version, source_checks, abort_reason FROM acd.daily_shadow_runs WHERE day=$1", [day]);
    if (!run) throw new Error("No shadow run for that day");
    const { rows } = await client.query<ReportRow>(reportQuery, [day]);
    const current = (row: ReportRow) => row.revision_id === row.current_revision && row.same_proposals;
    const local = localTime(now);
    const evening = run.state !== "aborted" && ((local.day === day && local.hour >= 18)
      || (local.day === nextDay(day) && local.hour < 7));
    const morning = run.state === "complete" && local.day === nextDay(day) && local.hour >= 7 && local.hour < 18;
    const queue = rows.filter(row => {
      if (["unavailable", "expired"].includes(row.publication_readiness)) return false;
      if (row.outcome === "blocked") return row.reason === "unverified-official-application";
      if (!current(row)) return true;
      return row.outcome === "review" && ["requires-editorial-review", "on-hold", "requires-source-verification"]
        .includes(row.publication_readiness);
    });
    const sample = { reviewed: 0, falseInclusions: 0, falseExclusions: 0 };
    const publish = [];
    for (const row of rows) {
      const human = row.decisions.find(decision => decision.id === row.current_decision_id);
      const eligibility = human?.request.eligibility;
      // Count explicit judgements on the same observed revision and proposal set.
      if (current(row) && ["accepted", "excluded"].includes(row.outcome)
        && ["in-scope", "outside-future-scope"].includes(eligibility ?? "")
        && ["accept", "correct", "reject"].includes(human?.request.action ?? "")) {
        sample.reviewed++;
        if (row.outcome === "accepted" && eligibility === "outside-future-scope") sample.falseInclusions++;
        if (row.outcome === "excluded" && eligibility === "in-scope") sample.falseExclusions++;
      }
      const age = now.getTime() - row.checked_at.getTime();
      if (!morning || !current(row) || row.outcome === "blocked" || !row.available || !https(row.apply_url ?? undefined)
        || (row.deadline && row.deadline < local.day) || age < 0 || age >= 24 * 60 * 60 * 1000) continue;

      const editorial = row.publication_readiness === "requires-separate-publication-approval";
      const automatic = !row.current_decision_id && row.outcome === "accepted" && !row.legal_required && !row.conflicting
        && row.proposal?.proposal.result.kind === "mapped";
      if (!editorial && !automatic) continue;
      publish.push({ caseId: row.case_id, revisionId: row.revision_id, sourceRevision: row.source_revision,
        evidenceRevision: row.evidence_revision, recordRevision: row.record_revision, proposalSetRevision: row.proposal_set_revision,
        proposalId: human?.proposalId ?? row.proposal_id, editorialDecisionId: row.current_decision_id, applyUrl: row.apply_url,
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
    return {
      mode: "shadow" as const, day, state: run.state, abortReason: run.abort_reason, policyVersion: run.policy_version,
      observed: run.source_checks.reduce((total, check) => total + check.observations, 0),
      sourceChecks: run.source_checks, routing, blockers, staleCases: rows.filter(row => !current(row)).length, inference, pauseReason: await latestPause(client), sample,
      feedback: rows.flatMap(row => row.decisions.map(decision => ({
        caseId: row.case_id, prediction: row.proposal, route: row.outcome, routeReason: row.reason, ...decision,
      }))),
      eveningReview: evening ? queue.map(row => ({ caseId: row.case_id,
        reason: current(row) ? row.reason : "case-or-proposals-changed" })) : [],
      proposedMorningBatch: publish,
    };
  });
}
