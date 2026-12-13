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
import { classifiedPreviewEnabled, previewSnapshotJobs } from "./preview-job-visibility";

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
    let employerSubject: string | undefined;
    if (config.employer?.reviewer.issuer === "acd-protected-preview-multi") {
      await identity.query("SELECT pin_employer_reviewer($1)", [config.employer.reviewer.ownerEmail]);
      const { rows: [binding] } = await identity.query<{ subject: string | null }>("SELECT subject FROM employer_reviewer_binding");
      employerSubject = binding?.subject ?? undefined;
    }
    return { candidate, identity, employerSubject, auth: previewCandidateAuth({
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

export async function withPreviewEmployerReviewer<T>(
  method: "GET" | "POST",
  run: (subject: string, pool: Pool) => Promise<T>,
) {
  const preview = await previewRequest(method);
  if (!preview?.sessionPresent || preview.config.employer?.reviewer.issuer !== "acd-protected-preview-multi") return null;
  const { auth, employerSubject, identity } = await previewRuntime(preview.config);
  if (!employerSubject) return null;
  return auth.withIdentity(preview.requestHeaders, current => current?.issuer === "acd-protected-preview-multi"
    && current.subject === employerSubject ? run(employerSubject, identity) : Promise.resolve(null));
}

export async function verifiedPreviewEmployerTestMailbox(inboxes: ReadonlySet<string | null>) {
  const preview = await previewRequest("POST");
  if (!preview?.sessionPresent || !preview.config.multiMail) return null;
  const { auth } = await previewRuntime(preview.config);
  return auth.withIdentity(preview.requestHeaders, async current => {
    const address = current?.verifiedEmail?.toLowerCase();
    return current?.issuer === "acd-protected-preview-multi" && address && inboxes.has(address)
      ? { address, subject: current.subject }
      : null;
  });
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

export async function previewJobsBoard(today: string) {
  const config = previewRuntimeConfig();
  if (!config) throw new CandidateError("unavailable", "Preview catalogue is not configured");
  const { candidate } = await previewRuntime(config);
  const { snapshotId, jobs } = await readSelectedJobs(candidate);
  if (!snapshotId) throw new CandidateError("unavailable", "No current public catalogue");
  return previewSnapshotJobs(jobs, today);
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
          previewCareerOverlay: classifiedPreviewEnabled() ? previewSnapshotJobs : undefined,
        });
        const result = await candidateHttpAction(candidate, method, path, async () => requestObject(body));
        return Response.json(result, { headers: cache });
      });
    } catch (error) {
      return Response.json({}, { status: candidateErrorStatus(error), headers: cache });
    }
  };
}
