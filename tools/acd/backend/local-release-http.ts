import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Pool } from "pg";
import { EMPTY_JOB_BOARD_FILTERS } from "../../../src/lib/job-board-state.ts";
import {
  CandidateError, postgresCandidateService, type VerifiedCandidateIdentity,
} from "./candidates.ts";
import { candidateErrorStatus, candidateHttpAction } from "./candidate-http.ts";
import { postgresEmployerIntake } from "./employer-enquiries.ts";
import type { createLocalCandidateAuth } from "./local-candidate-auth.ts";
import { postgresOpportunityReader } from "./storage.ts";

const maxBody = 16_384;
const hash = (token: string) => createHash("sha256").update(token).digest();

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex, nofollow",
    "cross-origin-resource-policy": "same-origin",
  });
  response.end(JSON.stringify(body));
}

async function json(request: IncomingMessage) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") throw new CandidateError("invalid", "Expected JSON");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > maxBody) throw new CandidateError("invalid", "Request is too large");
    chunks.push(bytes);
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid object");
    return body as Record<string, unknown>;
  } catch {
    throw new CandidateError("invalid", "Malformed JSON");
  }
}

/** Local release harness only. Each service receives its own restricted database pool. */
export function createLocalReleaseServer(input: {
  siteOrigin: string;
  reader: Pool;
  candidate: Pool;
  employerIntake: Pool;
  identityKey: Buffer;
  fixtures: readonly { token: string; identity: VerifiedCandidateIdentity }[];
  auth?: Awaited<ReturnType<typeof createLocalCandidateAuth>>;
}) {
  const reader = postgresOpportunityReader(input.reader, input.identityKey);
  const employer = postgresEmployerIntake(input.employerIntake, { localStructured: true });
  const tokens = input.fixtures.map(row => ({ digest: hash(row.token), identity: row.identity }));
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (request, response) => {
    try {
      if (request.socket.remoteAddress !== "127.0.0.1" || !/^127\.0\.0\.1:\d+$/.test(request.headers.host ?? "")
        || (request.headers.origin && request.headers.origin !== input.siteOrigin)
        || !request.url?.startsWith("/") || request.url.startsWith("//")) return send(response, 403, { error: "local-only" });
      const url = new URL(request.url, input.siteOrigin);
      const path = url.pathname.replace(/\/$/, "");
      const authHeaders = new Headers();
      for (const name of ["origin", "cookie", "content-type"] as const) {
        const value = request.headers[name];
        if (value) authHeaders.set(name, value);
      }
      if (input.auth && path.startsWith("/v1/auth/")) {
        const method = request.method ?? "GET";
        const result = await input.auth.handle(url, method, authHeaders, method === "POST" ? await json(request) : undefined);
        const fields: Record<string, string | string[]> = Object.fromEntries(result.headers);
        if (result.headers.has("set-cookie")) {
          fields["set-cookie"] = result.headers.getSetCookie().map(cookie =>
            /^acd_candidate\.[^=]+=(?:"")?;/i.test(cookie) && !/;\s*max-age=/i.test(cookie)
              ? cookie + "; Max-Age=0"
              : cookie);
        }
        response.writeHead(result.status, { ...fields, "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" });
        return response.end(Buffer.from(await result.arrayBuffer()));
      }
      if (request.method === "GET" && path === "/v1/catalogue/jobs") {
        const search = (url.searchParams.get("q") ?? "").slice(0, 120);
        const country = url.searchParams.getAll("country").slice(0, 10);
        return send(response, 200, await reader.list({
          filters: { ...EMPTY_JOB_BOARD_FILTERS, country }, search, sort: "curated", limit: 100,
          asOfDate: new Date().toISOString().slice(0, 10),
        }, { audience: "public" }));
      }
      if (request.method === "POST" && path === "/v1/employer-enquiries") {
        const { requestKey, enquiry } = await json(request) as {
          requestKey: string; enquiry: Parameters<typeof employer.submit>[1];
        };
        return send(response, 200, await employer.submit(requestKey, enquiry));
      }
      const token = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
      const digest = token ? hash(token) : null;
      const fixture = digest ? tokens.find(row => timingSafeEqual(row.digest, digest)) : null;
      if (fixture && request.method === "POST" && path === "/v1/candidate/test-authenticate") {
        const authenticatedAt = new Date();
        fixture.identity = { ...fixture.identity, authenticatedAt };
        return send(response, 200, { authenticatedAt });
      }
      const dispatch = async (identity: VerifiedCandidateIdentity | null) => {
        if (!identity) return send(response, 401, { error: "unauthenticated" });
        if (!path.startsWith("/v1/candidate/")) return send(response, 404, { error: "not-found" });
        const candidate = postgresCandidateService(input.candidate, {
          identityKey: input.identityKey, resolveIdentity: async () => identity,
        });
        if (fixture && request.method === "DELETE" && path === "/v1/candidate/settings") {
          return send(response, 200, await candidate.deleteAccount());
        }
        return send(response, 200, await candidateHttpAction(candidate, request.method ?? "GET", path.slice("/v1/".length), () => json(request)));
      };
      if (input.auth) return await input.auth.withIdentity(authHeaders, dispatch);
      return await dispatch(fixture?.identity ?? null);
    } catch (error) {
      request.resume();
      if (error instanceof Error && error.message === "Invalid employer enquiry") return send(response, 400, { error: "invalid" });
      const status = candidateErrorStatus(error);
      const code = error instanceof CandidateError ? error.code : status === 409 ? "conflict" : status === 400 ? "invalid" : "local-service-error";
      return send(response, status, { error: code });
    }
  });
}
