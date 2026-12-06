import "server-only";
import { timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { cookies, headers } from "next/headers";

const sessionCookie = "acd_local_session";
const opaqueToken = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

type LocalAuth = {
  origin?: unknown;
  candidateAuth?: unknown;
  browserGrants?: { editor?: unknown; alice?: unknown; bob?: unknown };
  candidateTokens?: { alice?: unknown; bob?: unknown };
  editorToken?: unknown;
};

type ServiceRequest = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: string;
  headers?: HeadersInit;
};

async function readLocalAuth(path: string): Promise<LocalAuth | null> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.uid !== process.getuid?.() || info.size > 4096) return null;
      return JSON.parse(await file.readFile("utf8")) as LocalAuth;
    } finally { await file.close(); }
  } catch {
    return null;
  }
}

async function localRequest(role: "editor" | "candidate") {
  const path = process.env.ACD_LOCAL_RELEASE_SESSION_FILE;
  const origin = process.env.ACD_LOCAL_RELEASE_ORIGIN;
  const port = Number(role === "editor" ? process.env.ACD_LOCAL_RELEASE_EDITORIAL_PORT : process.env.ACD_LOCAL_RELEASE_CANDIDATE_PORT);
  if (process.env.NODE_ENV !== "development" || !path || !isAbsolute(path)
    || !origin || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin)
    || !Number.isInteger(port) || port < 1024 || port > 65535) return null;

  const incoming = await headers();
  const requestOrigin = incoming.get("origin");
  const fetchSite = incoming.get("sec-fetch-site");
  if (incoming.get("host") !== origin.slice("http://".length) || (requestOrigin && requestOrigin !== origin)
    || (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none")) return null;
  const auth = await readLocalAuth(path);
  if (auth?.origin !== origin) return null;
  return { origin, port, requestOrigin, auth, incoming };
}

function candidateCookie(incoming: Headers) {
  return (incoming.get("cookie") ?? "").split(";").map(value => value.trim())
    .filter(value => value.startsWith("acd_candidate.") && value.length <= 4096).join("; ");
}

export async function localCandidateEntryMode() {
  const local = await localRequest("candidate");
  if (local?.auth.candidateAuth === true) return "credentials";
  if (opaqueToken(local?.auth.candidateTokens?.alice) && opaqueToken(local?.auth.candidateTokens?.bob)) return "fixture";
  return null;
}

/** The auth library only receives the local candidate cookies and same-origin requests. */
export async function localCandidateAuth(path: string, { method = "GET", body }: ServiceRequest = {}) {
  const local = await localRequest("candidate");
  if (!local || local.auth.candidateAuth !== true) return null;
  if (method !== "GET" && local.requestOrigin !== local.origin) return new Response(null, { status: 403 });
  const service = new URL(`http://127.0.0.1:${local.port}/v1/auth/`);
  const target = new URL(path, service);
  if (target.origin !== service.origin || !target.pathname.startsWith(service.pathname)) {
    return new Response(null, { status: 404 });
  }
  const outbound = new Headers({ cookie: candidateCookie(local.incoming) });
  if (local.requestOrigin) outbound.set("origin", local.requestOrigin);
  if (body !== undefined) outbound.set("content-type", "application/json");
  return fetch(target, { method, body, headers: outbound, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(10_000) });
}

/** Used on the server for one request to the runner's disposable local services. */
export async function localReleaseService(role: "editor" | "candidate") {
  const local = await localRequest(role);
  if (!local) return null;
  const { origin, port, requestOrigin, auth, incoming } = local;
  const credentialCookie = role === "candidate" && auth.candidateAuth === true ? candidateCookie(incoming) : null;
  let authorization: string | undefined;
  if (credentialCookie !== null) {
    if (!credentialCookie.split("; ").some(value => /^acd_candidate\.session_token=[^";\s]+$/.test(value))) return null;
  } else {
    const grants = (await cookies()).getAll(sessionCookie);
    const grant = grants[0]?.value;
    if (grants.length !== 1 || !opaqueToken(grant)) return null;
    const roleGrants = role === "editor" ? ["editor"] as const : ["alice", "bob"] as const;
    const principal = roleGrants.find(name => {
      const value = auth.browserGrants?.[name];
      return opaqueToken(value) && timingSafeEqual(Buffer.from(grant), Buffer.from(value));
    });
    const bearer = principal === "editor" ? auth.editorToken : principal && auth.candidateTokens?.[principal];
    if (!opaqueToken(bearer)) return null;
    authorization = `Bearer ${bearer}`;
  }

  const service = new URL(`http://127.0.0.1:${port}/v1/`);
  return async function request(relativePath: string, { method = "GET", body, headers: supplied }: ServiceRequest = {}) {
    const target = new URL(relativePath, service);
    if (target.origin !== service.origin || !target.pathname.startsWith(service.pathname)) throw new Error("Invalid local service path");
    if (method !== "GET" && requestOrigin !== origin) return new Response(null, { status: 403 });

    const outbound = new Headers();
    if (credentialCookie) outbound.set("cookie", credentialCookie);
    if (authorization) outbound.set("authorization", authorization);
    if (body !== undefined) outbound.set("content-type", "application/json");
    const key = new Headers(supplied).get("idempotency-key");
    if (key) outbound.set("idempotency-key", key);
    return fetch(target, { method, body, headers: outbound, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000) });
  };
}
