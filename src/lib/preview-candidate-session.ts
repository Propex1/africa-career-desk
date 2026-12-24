import "server-only";
import { headers } from "next/headers";
import { after } from "next/server";
import { Pool } from "pg";
import { CandidateError, postgresCandidateService } from "../../tools/acd/backend/candidates";
import { candidateErrorStatus, candidateHttpAction } from "../../tools/acd/backend/candidate-http";
import { isPreviewCandidateRequest, previewCandidateAuth } from "../../tools/acd/backend/preview-candidate-auth";
import { previewPostgresConfig } from "../../tools/acd/backend/preview-postgres-config";
import { readSelectedJobs } from "../../tools/acd/backend/storage";
import { resetGrantCookie, signupProofCookie } from "../../tools/acd/backend/preview-multi-account";
import { reviewerBoard } from "./reviewer-board";
import { classifiedPreviewEnabled, integratedSnapshotJobs } from "./preview-job-visibility";

type PreviewConfig = NonNullable<ReturnType<typeof previewPostgresConfig>>;

export function previewRuntimeConfig() {
  try {
    return previewPostgresConfig(process.env);
  } catch {
    return null;
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: string;
  headers?: HeadersInit;
};

const cache = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const cookiePrefix = "__Secure-acd_candidate.";
let runtime: ReturnType<typeof connect> | undefined;

function previewRuntime(config: PreviewConfig) {
  runtime ??= connect(config).catch(error => { runtime = undefined; throw error; });
  return runtime;
}

async function connect(config: PreviewConfig) {
  const options = { max: 2, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10_000, allowExitOnIdle: true };
  const identity = new Pool({ ...config.identity, ...options });
  const candidate = new Pool({ ...config.candidate, ...options });
  const lock = new Pool({ ...config.lock, ...options });
  const pools = [identity, candidate, lock];
  try {
    const [identityState, candidateState, lockState] = await Promise.all([
      identity.query<{ role: string; schema: string; mail_ready: boolean }>(
        `SELECT current_user AS role, current_schema() AS schema,
          to_regclass('multi_account_budget') IS NOT NULL AND (
            SELECT count(*) = 5 FROM pg_attribute WHERE attrelid = to_regclass('multi_account_mail')
              AND attname IN ('code_issued_at', 'signup_proof_digest', 'code_attempts',
                'reset_grant_digest', 'reset_grant_expires_at') AND NOT attisdropped
          ) AS mail_ready`,
      ),
      candidate.query<{ role: string; ready: boolean }>("SELECT current_user AS role, acd.candidate_privacy_ready() AND EXISTS(SELECT 1 FROM acd.public_snapshot) AS ready"),
      lock.query<{ role: string }>("SELECT current_user AS role"),
    ]);
    if (identityState.rows[0].role !== config.identityRole || identityState.rows[0].schema !== config.identitySchema
      || (config.multiMail && !identityState.rows[0].mail_ready)
      || candidateState.rows[0].role !== "acd_preview_candidate_login" || candidateState.rows[0].ready !== true
      || lockState.rows[0].role !== "acd_preview_lock_login") throw new Error("Preview identity or catalogue setup is incomplete");
    return { candidate, identity, auth: previewCandidateAuth({
      ...config, authDatabase: identity, candidateDatabase: candidate, lockDatabase: lock, deferMail: after,
    }) };
  } catch (error) {
    await Promise.allSettled(pools.map(pool => pool.end()));
    throw error;
  }
}

async function previewRequest(method: string, allowExternalEntryNavigation = false) {
  const config = previewRuntimeConfig();
  if (!config) return null;
  const incoming = await headers();
  if (incoming.get("host") !== new URL(config.origin).hostname
    || !isPreviewCandidateRequest(new Request(config.origin, { method, headers: incoming }), { mode: "preview", origin: config.origin,
      allowExternalEntryNavigation: allowExternalEntryNavigation && Boolean(config.multiMail) })) return null;
  const requestHeaders = new Headers();
  const cookies = (incoming.get("cookie") ?? "").split(";").map(value => value.trim())
    .filter(value => value.length <= 4096 && (value.startsWith(cookiePrefix)
      || (config.multiMail && (value.startsWith(signupProofCookie + "=") || value.startsWith(resetGrantCookie + "=")))));
  if (cookies.length) requestHeaders.set("cookie", cookies.join("; "));
  const origin = incoming.get("origin");
  if (origin) requestHeaders.set("origin", origin);
  const client = config.multiMail && incoming.get("x-vercel-forwarded-for");
  if (client) requestHeaders.set("x-vercel-forwarded-for", client);
  return { config, requestHeaders, sessionPresent: cookies.some(cookie => /^__Secure-acd_candidate\.session_token=[^";\s]+$/.test(cookie)) };
}

export async function previewCandidateEntry(allowExternalEntryNavigation = false): Promise<"credentials" | "owner-email" | "multi-account" | null> {
  const preview = await previewRequest("GET", allowExternalEntryNavigation);
  if (!preview) return null;
  await previewRuntime(preview.config);
  return preview.config.multiMail ? "multi-account" : preview.config.ownerMail ? "owner-email" : "credentials";
}

export async function previewReviewerRequest<T>(
  method: "GET" | "POST",
  run: (subject: string, pool: Pool) => Promise<T>,
  allowExternalEntryNavigation = false,
) {
  const preview = await previewRequest(method, allowExternalEntryNavigation);
  if (preview?.config.employer?.reviewer.issuer !== "acd-protected-preview-multi") return { state: "unavailable" } as const;
  if (!preview.sessionPresent) return { state: "guest" } as const;
  const owner = preview.config.employer.reviewer.ownerEmail;
  const { auth, identity } = await previewRuntime(preview.config);
  return auth.withIdentity(preview.requestHeaders, async current => {
    if (!current) return { state: "guest" } as const;
    if (current.issuer !== "acd-protected-preview-multi") return { state: "forbidden" } as const;
    const binding = () => identity.query<{ subject: string | null }>("SELECT subject FROM employer_reviewer_binding");
    let subject = (await binding()).rows[0]?.subject;
    if (!subject && current.verifiedEmail?.toLowerCase() === owner) {
      await identity.query("SELECT pin_employer_reviewer($1)", [owner]);
      subject = (await binding()).rows[0]?.subject;
    }
    if (!subject || subject !== current.subject) return { state: "forbidden" } as const;
    return { state: "reviewer", data: await run(subject, identity) } as const;
  });
}

export async function withPreviewEmployerReviewer<T>(
  method: "GET" | "POST",
  run: (subject: string, pool: Pool) => Promise<T>,
) {
  const result = await previewReviewerRequest(method, run);
  return result.state === "reviewer" ? result.data : null;
}

function requestObject(body: string | undefined) {
  try {
    const parsed: unknown = JSON.parse(body ?? "");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch {
    throw new CandidateError("invalid", "Expected a JSON object");
  }
}

export async function previewCandidateAuthRequest(path: string, { method = "GET", body }: RequestOptions = {}) {
  const preview = await previewRequest(method);
  if (!preview) return null;
  const base = new URL("/v1/auth/", preview.config.origin);
  const target = new URL(path, base);
  if (target.origin !== base.origin || !target.pathname.startsWith(base.pathname)) return Response.json({}, { status: 404 });
  if (body !== undefined) preview.requestHeaders.set("content-type", "application/json");
  try {
    const { auth } = await previewRuntime(preview.config);
    return await auth.handle(target, method, preview.requestHeaders, method === "POST" ? requestObject(body) : undefined);
  } catch (error) {
    return Response.json({}, { status: candidateErrorStatus(error), headers: cache });
  }
}

export async function previewBaseInventory(today: string) {
  const config = previewRuntimeConfig();
  if (!config) throw new CandidateError("unavailable", "Preview catalogue is not configured");
  const { candidate } = await previewRuntime(config);
  const { snapshotId, jobs } = await readSelectedJobs(candidate);
  if (!snapshotId) throw new CandidateError("unavailable", "No current public catalogue");
  return { candidate, base: integratedSnapshotJobs(jobs, today) };
}

export async function previewJobsBoard(today: string) {
  const { candidate, base } = await previewBaseInventory(today);
  if (!classifiedPreviewEnabled()) return base;
  // Never pass this session-specific list to the matching or alert services.
  const review = await previewReviewerRequest("GET", async (subject, pool) => {
    const { rows } = await pool.query("SELECT acd.preview_research_batch($1) AS batch", [subject]);
    const reviewDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich" }).format(new Date());
    return reviewerBoard(base, JSON.stringify(rows[0]?.batch), reviewDay);
  }, true).catch(() => null);
  if (review?.state === "reviewer") return review.data;
  // The preview role can read only the selected candidate fields, never the research queue.
  try {
    const { rows } = await candidate.query("SELECT payload FROM acd.preview_candidate_catalogue_v1");
    return reviewerBoard(base, JSON.stringify(rows[0]?.payload), today);
  } catch {
    console.warn("ACD2 preview additions unavailable");
    return base;
  }
}

export async function previewCandidateService() {
  const preview = await previewRequest("GET");
  if (!preview || !preview.sessionPresent) return null;
  return async function request(path: string, { method = "GET", body }: RequestOptions = {}) {
    if (method !== "GET" && preview.requestHeaders.get("origin") !== preview.config.origin) {
      return Response.json({}, { status: 403, headers: cache });
    }
    try {
      const { auth, candidate: pool } = await previewRuntime(preview.config);
      return await auth.withIdentity(preview.requestHeaders, async identity => {
        if (!identity) return Response.json({}, { status: 401, headers: cache });
        const candidate = postgresCandidateService(pool, {
          identityKey: preview.config.identityKey,
          resolveIdentity: async () => identity,
          previewCareerOverlay: classifiedPreviewEnabled() ? integratedSnapshotJobs : undefined,
        });
        const result = await candidateHttpAction(candidate, method, path, async () => requestObject(body));
        return Response.json(result, { headers: cache });
      });
    } catch (error) {
      return Response.json({}, { status: candidateErrorStatus(error), headers: cache });
    }
  };
}
