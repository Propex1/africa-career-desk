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

/** Used on the server for one request to the runner's disposable local services. */
export async function localReleaseService(role: "editor" | "candidate") {
  const path = process.env.ACD_LOCAL_RELEASE_SESSION_FILE;
  const origin = process.env.ACD_LOCAL_RELEASE_ORIGIN;
  const port = Number(role === "editor" ? process.env.ACD_LOCAL_RELEASE_EDITORIAL_PORT : process.env.ACD_LOCAL_RELEASE_CANDIDATE_PORT);
  if (process.env.NODE_ENV !== "development" || !path || !isAbsolute(path)
    || !origin || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin)
    || !Number.isInteger(port) || port < 1024 || port > 65535) return null;

  const [incoming, jar] = await Promise.all([headers(), cookies()]);
  const requestOrigin = incoming.get("origin");
  const fetchSite = incoming.get("sec-fetch-site");
  if (incoming.get("host") !== origin.slice("http://".length) || (requestOrigin && requestOrigin !== origin)
    || (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none")) return null;
  const grants = jar.getAll(sessionCookie);
  const grant = grants[0]?.value;
  if (grants.length !== 1 || !opaqueToken(grant)) return null;
  const auth = await readLocalAuth(path);
  if (auth?.origin !== origin) return null;
  const roleGrants = role === "editor" ? ["editor"] as const : ["alice", "bob"] as const;
  const principal = roleGrants.find(name => {
    const value = auth.browserGrants?.[name];
    return opaqueToken(value) && timingSafeEqual(Buffer.from(grant), Buffer.from(value));
  });
  const bearer = principal === "editor" ? auth.editorToken : principal && auth.candidateTokens?.[principal];
  if (!opaqueToken(bearer)) return null;

  const service = new URL(`http://127.0.0.1:${port}/v1/`);
  return async function request(relativePath: string, { method = "GET", body, headers: supplied }: ServiceRequest = {}) {
    const target = new URL(relativePath, service);
    if (target.origin !== service.origin || !target.pathname.startsWith(service.pathname)) throw new Error("Invalid local service path");
    if (method !== "GET" && requestOrigin !== origin) return new Response(null, { status: 403 });

    const outbound = new Headers({ authorization: `Bearer ${bearer}` });
    if (body !== undefined) outbound.set("content-type", "application/json");
    const key = new Headers(supplied).get("idempotency-key");
    if (key) outbound.set("idempotency-key", key);
    return fetch(target, { method, body, headers: outbound, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000) });
  };
}
