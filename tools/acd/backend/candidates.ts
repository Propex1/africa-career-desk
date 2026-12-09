import { createHmac, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { CAREER_AREAS, CAREER_FILTER_OPTIONS } from "../../../src/data/career-taxonomy.ts";
import { JOB_EXPERIENCE_BUCKETS } from "../../../src/data/opportunities.ts";
import { EMPTY_JOB_BOARD_FILTERS } from "../../../src/lib/job-board-state.ts";
import { publicationDay, visibleOnBoard } from "../../../src/lib/job-freshness.ts";
import type { Opportunity } from "../../../src/types/index.ts";
import { CANDIDATE_COUNTRIES, candidateCountryMatchKey, candidateJobCountryKeys } from "./candidate-locations.ts";
import { transaction } from "./postgres-transaction.ts";
import { jsonHash } from "./revisions.ts";
import { queryPublishedJobs } from "./storage.ts";

export interface VerifiedCandidateIdentity {
  issuer: string;
  subject: string;
  authenticatedAt: Date;
  verifiedEmail?: string;
}

export type CandidateAlertChoice = "daily" | "weekly" | "off";
export interface CandidatePreferences {
  careerInterests: string[];
  countries: string[];
  experience: string[];
  alerts: CandidateAlertChoice;
}
export interface CandidateProfile {
  currentEmployer?: string;
  position?: string;
  university?: string;
  highestQualification?: string;
  field?: string;
  graduationYear?: number;
}
export interface CandidateSettings {
  profile: CandidateProfile;
  preferences: CandidatePreferences;
}
export interface MyJobState {
  saved: boolean;
  applied: boolean;
  archived: boolean;
}
export type CandidateErrorCode = "unauthenticated" | "reauthenticate" | "not-found" | "invalid" | "conflict" | "unavailable";
export class CandidateError extends Error {
  constructor(readonly code: CandidateErrorCode, message: string) { super(message); }
}

type QueryClient = Pick<PoolClient, "query">;
type PreferencesRow = {
  career_interests: string[];
  countries: string[];
  experience: string[];
  alerts: CandidateAlertChoice;
};
type Account = PreferencesRow & {
  id: string;
  profile: CandidateProfile;
  contact_email: string | null;
  onboarding_about_pending: boolean;
};
const careerInterests: string[] = CAREER_AREAS.map(area => area.id);
const careerSelections = CAREER_FILTER_OPTIONS.filter(id => id !== "unclassified");
const experiences = JOB_EXPERIENCE_BUCKETS;
const day = (at: Date) => at.toISOString().slice(0, 10);
const dayMs = 86_400_000;
const authAge = 5 * 60_000;
const challengeAge = 10 * 60_000;
export const validRequestId = (value: unknown): value is string =>
  typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function selectOptions(value: unknown, allowed: readonly string[]): string[] {
  if (!Array.isArray(value) || !value.length || value.length > allowed.length ||
    value.some(item => typeof item !== "string" || !allowed.includes(item))) {
    throw new CandidateError("invalid", "Select at least one valid choice per preference");
  }
  return [...new Set<string>(value)].sort();
}

function preferencesInput(input: unknown, allowedCountries: readonly string[]): CandidatePreferences {
  if (!isRecord(input) || (input.alerts !== "off" && input.alerts !== "daily" && input.alerts !== "weekly")) {
    throw new CandidateError("invalid", "Explicitly choose daily, weekly or off for alerts");
  }
  return {
    careerInterests: selectOptions(input.careerInterests, careerSelections),
    countries: selectOptions(input.countries, allowedCountries),
    experience: selectOptions(input.experience, experiences),
    alerts: input.alerts,
  };
}

function profileInput(profile: unknown, year: number): CandidateProfile {
  if (!isRecord(profile)) throw new CandidateError("invalid", "Supply a private profile");
  const normalized: CandidateProfile = {};
  const privateFields = ["currentEmployer", "position", "university", "highestQualification", "field"] as const;
  for (const field of Object.keys(profile)) {
    if (field !== "graduationYear" && !privateFields.some(name => name === field)) {
      throw new CandidateError("invalid", "Unsupported profile field");
    }
  }
  for (const field of privateFields) {
    const value = profile[field];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim().length > 160 || /[\u0000-\u001f\u007f]/u.test(value)) {
      throw new CandidateError("invalid", "Invalid optional profile field");
    }
    if (value.trim()) normalized[field] = value.trim();
  }
  if (profile.graduationYear !== undefined) {
    const value = profile.graduationYear;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1900 || value > year + 10) {
      throw new CandidateError("invalid", "Invalid graduation year");
    }
    normalized.graduationYear = value;
  }
  return normalized;
}

function settingsInput(input: unknown, allowedCountries: readonly string[], year: number): CandidateSettings {
  if (!isRecord(input)) throw new CandidateError("invalid", "Supply preferences and a private profile");
  return { profile: profileInput(input.profile, year), preferences: preferencesInput(input.preferences, allowedCountries) };
}

const savedPreferences = (row: PreferencesRow): CandidatePreferences => ({
  careerInterests: row.career_interests, countries: row.countries, experience: row.experience, alerts: row.alerts,
});

const settings = (row: Account) => ({
  candidateId: row.id, profile: row.profile, verifiedEmail: row.contact_email,
  preferences: savedPreferences(row),
  onboardingAboutPending: row.onboarding_about_pending,
});

async function catalogue(db: QueryClient, expectedSnapshot?: string) {
  const { rows } = await db.query<{ snapshot_id: string; payload: Opportunity | null }>(`
    SELECT s.snapshot_id, j.payload FROM acd.public_snapshot s
    LEFT JOIN acd.public_jobs j USING (snapshot_id)
    WHERE ($1::uuid IS NULL OR s.snapshot_id = $1)
    ORDER BY j.ordinal
  `, [expectedSnapshot ?? null]);
  return { snapshotId: rows[0]?.snapshot_id, jobs: rows.flatMap(row => row.payload ? [row.payload] : []) };
}

function options(existing: readonly string[] = []) {
  const countries = [...new Set([...CANDIDATE_COUNTRIES, ...existing])].sort();
  return { careerInterests: [...careerInterests], countries, experience: [...experiences] };
}

function matchingJobs(jobs: readonly Opportunity[], preferences: Pick<CandidatePreferences, "careerInterests" | "countries" | "experience">,
  today: string, allowCareerProposals = false) {
  const countries = new Set(preferences.countries.map(candidateCountryMatchKey));
  return queryPublishedJobs(jobs.filter(job => candidateJobCountryKeys(job).some(country => countries.has(country))), {
    filters: { ...EMPTY_JOB_BOARD_FILTERS, career: preferences.careerInterests,
      experience: preferences.experience },
    search: "", sort: "curated", asOfDate: today,
  }, allowCareerProposals);
}

async function requireRecoveryReady(db: QueryClient) {
  const { rows: [state] } = await db.query<{ ready: boolean }>("SELECT acd.candidate_privacy_ready() AS ready");
  if (!state.ready) throw new CandidateError("unavailable", "Candidate recovery is required");
}

async function account(db: QueryClient, lock = false): Promise<Account> {
  const { rows: [row] } = await db.query<Account>(`
    SELECT id, profile, contact_email, career_interests, countries, experience, alerts, onboarding_about_pending
    FROM acd.candidate_accounts${lock ? " FOR UPDATE" : ""}
  `);
  if (!row) throw new CandidateError("not-found", "Candidate account not found");
  return row;
}

function requireCompleteOnboarding(row: Account) {
  if (row.onboarding_about_pending) throw new CandidateError("conflict", "Finish candidate onboarding first");
  return row;
}

function email(input: string | undefined, alerts: CandidateAlertChoice) {
  if (input === undefined && alerts === "off") return null;
  if (typeof input !== "string" || input.length > 254 || !/^[^@\s\x00-\x1f]+@[^@\s\x00-\x1f]+\.[^@\s\x00-\x1f]+$/.test(input)) {
    throw new CandidateError("invalid", "Supply a verified contact address to enable alerts");
  }
  return input;
}

/** The resolver must verify the request using the trusted server session, including the original authentication time. */
export function postgresCandidateService(pool: Pool, {
  resolveIdentity, identityKey, clock = () => new Date(), previewCareerOverlay,
}: {
  resolveIdentity: () => Promise<VerifiedCandidateIdentity | null>;
  identityKey: Buffer;
  clock?: () => Date;
  previewCareerOverlay?: (jobs: readonly Opportunity[]) => Opportunity[];
}) {
  if (identityKey.length < 32) throw new Error("A stable private candidate identity key of at least 32 bytes is required");

  const challengeSignature = (key: string, deletion: number, issued: number) =>
    createHmac("sha256", identityKey).update(JSON.stringify(["candidate-enrolment", key, deletion, issued])).digest();

  async function lastDeletion(db: QueryClient): Promise<number> {
    const { rows: [row] } = await db.query<{ sequence: number }>("SELECT acd.candidate_last_deletion() AS sequence");
    return row.sequence;
  }

  async function withIdentity<T>(work: (db: PoolClient, identity: VerifiedCandidateIdentity, key: string, now: Date) => Promise<T>,
    purpose: "request" | "recent-auth" | "challenge" = "request") {
    const identity = await resolveIdentity();
    const now = clock();
    if (!identity || typeof identity.issuer !== "string" || typeof identity.subject !== "string"
      || !identity.issuer.trim() || identity.issuer.length > 256 || !identity.subject.trim() || identity.subject.length > 256
      || !(identity.authenticatedAt instanceof Date) || !Number.isFinite(identity.authenticatedAt.getTime())
      || identity.authenticatedAt > now) {
      throw new CandidateError("unauthenticated", "Verified candidate identity required");
    }
    if (purpose === "recent-auth" && now.getTime() - identity.authenticatedAt.getTime() > authAge) {
      throw new CandidateError("reauthenticate", "Recent authentication is required");
    }
    const key = createHmac("sha256", identityKey).update(JSON.stringify([identity.issuer, identity.subject])).digest("hex");
    return transaction(pool, async db => {
      await db.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await requireRecoveryReady(db);
      // Bind after waiting for previous transactions to commit. At READ COMMITTED
      // the next query sees any deletion that happened before the lock was granted.
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended('acd-candidate:' || $1::text, 0))", [key]);
      const { rows: [binding] } = await db.query<{ current: boolean }>(`
        SELECT acd.candidate_identity_is_current($1, $2::text::timestamptz) AS current,
          set_config('acd.candidate_identity', $1, true), set_config('acd.candidate_authenticated', $2::text, true)
      `, [key, identity.authenticatedAt.toISOString()]);
      if (!binding.current && purpose !== "challenge") throw new CandidateError("unauthenticated", "Candidate session is no longer current");
      return work(db, identity, key, now);
    });
  }

  function saveSettings(prepare: (current: Account, now: Date) => CandidateSettings) {
    return withIdentity(async (db, identity, _key, now) => {
      const current = await account(db, true);
      const { profile, preferences } = prepare(current, now);
      const { rows: [updated] } = await db.query<Account>(`
        UPDATE acd.candidate_accounts SET profile=$2, contact_email=$3, career_interests=$4, countries=$5,
          experience=$6, alerts=$7, opted_in_at=CASE WHEN $7='off' THEN NULL
            WHEN contact_email IS DISTINCT FROM $3 THEN clock_timestamp()
            ELSE coalesce(opted_in_at, clock_timestamp()) END
        WHERE id=$1 RETURNING *
      `, [current.id, profile, email(identity.verifiedEmail, preferences.alerts), preferences.careerInterests,
        preferences.countries, preferences.experience, preferences.alerts]);
      return settings(updated);
    });
  }

  function candidateMatches(jobs: readonly Opportunity[], preferences: Pick<CandidatePreferences, "careerInterests" | "countries" | "experience">, now: Date) {
    return matchingJobs(previewCareerOverlay?.(jobs) ?? jobs, preferences, day(now), previewCareerOverlay !== undefined);
  }

  function jobsBoard() {
    return withIdentity(async (db, _identity, _key, now) => {
      const { careerInterests, countries, experience } = savedPreferences(requireCompleteOnboarding(await account(db)));
      const preferences = { careerInterests, countries, experience };
      const { snapshotId, jobs } = await catalogue(db);
      if (!snapshotId) throw new CandidateError("unavailable", "No current public catalogue");
      return { snapshotId, preferences, jobs: candidateMatches(jobs, preferences, now) };
    });
  }

  return {
    async preferenceOptions() {
      return withIdentity(async db => {
        const { rows: [row] } = await db.query<{ countries: string[] }>("SELECT countries FROM acd.candidate_accounts");
        return options(row?.countries);
      });
    },
    async prepareRegistration() {
      return withIdentity(async (db, _identity, key) => {
        const deletion = await lastDeletion(db);
        if (!deletion) return null;
        const issued = clock().getTime();
        return {
          challenge: `${issued}.${challengeSignature(key, deletion, issued).toString("hex")}`,
          reauthenticateAfter: new Date(issued).toISOString(),
        };
      }, "challenge");
    },
    async register(input: CandidateSettings, challenge?: string) {
      return withIdentity(async (db, identity, key, now) => {
        const { rows: [existing] } = await db.query<Account>("SELECT * FROM acd.candidate_accounts");
        if (existing) return settings(existing);
        const deletion = await lastDeletion(db);
        if (deletion) {
          const parts = typeof challenge === "string" ? /^(\d{10,15})\.([a-f\d]{64})$/.exec(challenge) : null;
          const issued = Number(parts?.[1]);
          if (now.getTime() - identity.authenticatedAt.getTime() > authAge || !parts
            || issued >= identity.authenticatedAt.getTime() || now.getTime() - issued > challengeAge
            || !timingSafeEqual(Buffer.from(parts[2], "hex"), challengeSignature(key, deletion, issued))) {
            throw new CandidateError("reauthenticate", "Obtain a new registration challenge and authenticate again");
          }
        }
        const { profile, preferences } = settingsInput(input, CANDIDATE_COUNTRIES, now.getUTCFullYear());
        const { rows: [row] } = await db.query<Account>(`
          INSERT INTO acd.candidate_accounts
            (identity_key, identity_since, contact_email, profile, career_interests, countries, experience, alerts,
              opted_in_at, onboarding_about_pending)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $8='off' THEN NULL ELSE clock_timestamp() END, true)
          ON CONFLICT (identity_key) DO NOTHING RETURNING *
        `, [key, identity.authenticatedAt.toISOString(), email(identity.verifiedEmail, preferences.alerts), profile,
          preferences.careerInterests, preferences.countries, preferences.experience, preferences.alerts]);
        return settings(row ?? await account(db));
      });
    },
    async getSettings() {
      return withIdentity(async db => settings(await account(db)));
    },
    async updateSettings(input: CandidateSettings) {
      return saveSettings((current, now) => {
        requireCompleteOnboarding(current);
        return settingsInput(input, options(current.countries).countries, now.getUTCFullYear());
      });
    },
    async updatePreferences(input: unknown) {
      return saveSettings(current => ({ profile: current.profile, preferences: preferencesInput(input, options(current.countries).countries) }));
    },
    async updateProfile(input: unknown) {
      return withIdentity(async (db, _identity, _key, now) => {
        const current = requireCompleteOnboarding(await account(db, true));
        const { rows: [updated] } = await db.query<Account>("UPDATE acd.candidate_accounts SET profile=$2 WHERE id=$1 RETURNING *",
          [current.id, profileInput(input, now.getUTCFullYear())]);
        return settings(updated);
      });
    },
    async completeOnboarding(input: Record<string, unknown>) {
      if (Object.keys(input).some(key => key !== "profile")) throw new CandidateError("invalid", "Invalid onboarding fields");
      return withIdentity(async (db, _identity, _key, now) => {
        const current = await account(db, true);
        if (!current.onboarding_about_pending) return settings(current);
        const profile = input.profile === undefined ? current.profile : profileInput(input.profile, now.getUTCFullYear());
        const { rows: [updated] } = await db.query<Account>(`
          UPDATE acd.candidate_accounts SET profile=$2, onboarding_about_pending=false WHERE id=$1 RETURNING *
        `, [current.id, profile]);
        return settings(updated);
      });
    },
    async optOut() {
      return withIdentity(async db => {
        const { id } = await account(db, true);
        await db.query("UPDATE acd.candidate_accounts SET alerts='off', opted_in_at=NULL WHERE id=$1", [id]);
      });
    },
    async syncVerifiedEmail() {
      return withIdentity(async (db, identity) => {
        const verified = email(identity.verifiedEmail, "daily");
        await db.query(`
          UPDATE acd.candidate_accounts SET contact_email=$1,
            opted_in_at=CASE WHEN alerts='off' THEN NULL ELSE clock_timestamp() END
          WHERE contact_email IS DISTINCT FROM $1
        `, [verified]);
      });
    },
    async deleteAccount() {
      return withIdentity(async (db, identity) => {
        const result = await db.query<{ deleted: boolean }>("SELECT acd.delete_candidate($1) AS deleted", [identity.authenticatedAt]);
        if (!result.rows[0].deleted) throw new CandidateError("not-found", "Candidate account not found");
        return { disposition: "deleted-locally" } as const;
      }, "recent-auth");
    },
    async forYou() {
      const { snapshotId, jobs } = await jobsBoard();
      return { snapshotId, jobs };
    },
    jobsBoard,
    async matchCount(input: unknown) {
      return withIdentity(async (db, _identity, _key, now) => {
        const { rows: [row] } = await db.query<{ countries: string[] }>("SELECT countries FROM acd.candidate_accounts");
        const draft = preferencesInput(input, options(row?.countries).countries);
        const { snapshotId, jobs } = await catalogue(db);
        if (!snapshotId) throw new CandidateError("unavailable", "No current public catalogue");
        return { snapshotId, count: candidateMatches(jobs, draft, now).length };
      });
    },
    async myJobs() {
      return withIdentity(async (db, _identity, _key, now) => {
        const { id } = requireCompleteOnboarding(await account(db));
        const { rows } = await db.query<MyJobState & { opportunityId: string; opportunity: Opportunity | null }>(`
          SELECT m.opportunity_id AS "opportunityId", m.saved, m.applied, m.archived, j.payload AS opportunity
          FROM acd.candidate_jobs m
          LEFT JOIN acd.public_jobs j USING (opportunity_id)
          WHERE m.candidate_id=$1 ORDER BY m.opportunity_id
        `, [id]);
        const mapped = previewCareerOverlay && new Map(previewCareerOverlay(rows.flatMap(row =>
          row.opportunity ? [row.opportunity] : [])).map(job => [job.id, job]));
        return rows.map(row => {
          const job = mapped ? mapped.get(row.opportunityId) : row.opportunity;
          return { ...row, opportunity: job && visibleOnBoard(job, day(now)) ? job : null };
        });
      });
    },
    async setMyJob(opportunityId: string, state: MyJobState, requestKey: string) {
      return withIdentity(async (db, _identity, _key, now) => {
        if (typeof opportunityId !== "string" || !opportunityId.trim() || opportunityId.length > 160 || !validRequestId(requestKey)
          || !isRecord(state) || typeof state.saved !== "boolean" || typeof state.applied !== "boolean"
          || typeof state.archived !== "boolean" || (state.archived && !state.saved && !state.applied)) {
          throw new CandidateError("invalid", "Invalid My Jobs operation");
        }
        const result = { opportunityId, saved: state.saved, applied: state.applied, archived: state.archived };
        const hash = jsonHash(result);
        const { id } = requireCompleteOnboarding(await account(db, true));
        const { rows: [prior] } = await db.query<{ request_hash: string; result: typeof result }>(`
          SELECT request_hash, result FROM acd.candidate_job_requests WHERE candidate_id=$1 AND request_key=$2
        `, [id, requestKey]);
        if (prior) {
          if (prior.request_hash !== hash) throw new CandidateError("conflict", "My Jobs request already has a different result");
          return prior.result;
        }
        const { rows: [job] } = await db.query<{ tracked: boolean; payload: Opportunity | null }>(`
          SELECT EXISTS(SELECT FROM acd.candidate_jobs WHERE candidate_id=$1 AND opportunity_id=$2) AS tracked,
            (SELECT payload FROM acd.public_jobs WHERE opportunity_id=$2) AS payload
        `, [id, opportunityId]);
        const projected = job.payload && (!previewCareerOverlay || previewCareerOverlay([job.payload]).length > 0);
        if (!job.tracked && (!job.payload || !projected || !visibleOnBoard(job.payload, day(now)))) {
          throw new CandidateError("not-found", "This opportunity is unavailable");
        }
        if (result.saved || result.applied) {
          await db.query(`
            INSERT INTO acd.candidate_jobs VALUES ($1,$2,$3,$4,$5)
            ON CONFLICT (candidate_id, opportunity_id) DO UPDATE
            SET saved=EXCLUDED.saved, applied=EXCLUDED.applied, archived=EXCLUDED.archived
          `, [id, opportunityId, result.saved, result.applied, result.archived]);
        } else {
          await db.query("DELETE FROM acd.candidate_jobs WHERE candidate_id=$1 AND opportunity_id=$2", [id, opportunityId]);
        }
        await db.query("INSERT INTO acd.candidate_job_requests VALUES ($1,$2,$3,$4)", [id, requestKey, hash, result]);
        return result;
      });
    },
  };
}

/** A worker can simulate delivery only. No email address leaves this operation. */
export function postgresCandidateAlertWorker(pool: Pool, clock = () => new Date()) {
  return {
    async simulate(candidateId: string, requestKey: string) {
      if (!validRequestId(candidateId) || !validRequestId(requestKey)) throw new CandidateError("invalid", "Invalid candidate ID or request key");
      return transaction(pool, async db => {
        await requireRecoveryReady(db);
        const { rows: [lock] } = await db.query<{ locked: boolean }>("SELECT acd.lock_candidate_alert_account($1) AS locked", [candidateId]);
        if (!lock.locked) return { status: "suppressed" } as const;
        const { rows: [row] } = await db.query<PreferencesRow & { has_consent: boolean }>(`
          SELECT career_interests,countries,experience,alerts,opted_in_at IS NOT NULL AND has_contact AS has_consent
          FROM acd.candidate_accounts WHERE id=$1
        `, [candidateId]);
        if (!row || row.alerts === "off" || !row.has_consent) return { status: "suppressed" } as const;
        const { rows: [priorBatch] } = await db.query<{ id: string }>(`
          SELECT id FROM acd.candidate_alert_batches WHERE candidate_id=$1 AND request_key=$2
        `, [candidateId, requestKey]);
        if (priorBatch) return { status: "already-simulated", receiptId: priorBatch.id } as const;
        const now = clock();
        const today = day(now);
        const sinceMonday = (now.getUTCDay() + 6) % 7;
        const window = row.alerts === "daily" ? today : day(new Date(now.getTime() - sinceMonday * dayMs));
        const { rows: [catalogueLock] } = await db.query<{ selection: string | null }>("SELECT acd.lock_candidate_alert_catalogue() AS selection");
        if (!catalogueLock.selection) throw new CandidateError("unavailable", "No current public catalogue");
        const { jobs } = await catalogue(db, catalogueLock.selection);
        const eligible = matchingJobs(jobs, savedPreferences(row), today).filter(job => job.lifecycleStatus !== "needs_verification"
          && publicationDay(job.publishedAt) !== null && job.publishedAt! <= today);
        const { rows: unacknowledged } = await db.query<{ opportunity_id: string }>(`
          SELECT p.opportunity_id
          FROM acd.current_candidate_publication_events p
          JOIN acd.candidate_accounts a ON a.id=$1
          WHERE p.opportunity_id=ANY($2::text[]) AND p.first_selected_at > a.opted_in_at AND p.first_selected_at <= $3
            AND NOT EXISTS (SELECT FROM acd.candidate_alert_items i WHERE i.candidate_id=a.id AND i.opportunity_id=p.opportunity_id)
        `, [candidateId, eligible.map(job => job.id), now]);
        const unseen = new Set(unacknowledged.map(item => item.opportunity_id));
        const opportunityIds = eligible.map(job => job.id).filter(id => unseen.has(id));
        if (!opportunityIds.length) return { status: "no-matches" } as const;
        const { rows: [batch] } = await db.query<{ id: string }>(`
          INSERT INTO acd.candidate_alert_batches (candidate_id,cadence,window_start,snapshot_id,simulated_at,request_key)
          VALUES ($1,$2,$3,$4,$5,$6) RETURNING id
        `, [candidateId, row.alerts, window, catalogueLock.selection, now, requestKey]);
        await db.query(`
          INSERT INTO acd.candidate_alert_items (candidate_id,batch_id,opportunity_id)
          SELECT $1,$2,unnest($3::text[])
        `, [candidateId, batch.id, opportunityIds]);
        return { status: "simulated", receiptId: batch.id, opportunityIds } as const;
      });
    },
  };
}
