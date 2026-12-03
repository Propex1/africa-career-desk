import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Pool } from "pg";
import { EMPTY_JOB_BOARD_FILTERS } from "../../../src/lib/job-board-state.ts";
import {
  CandidateError, postgresCandidateService, type CandidateSettings, type MyJobState, type VerifiedCandidateIdentity,
} from "./candidates.ts";
import { postgresEmployerIntake } from "./employer-enquiries.ts";
import { postgresOpportunityReader } from "./storage.ts";

const maxBody = 16_384;
const httpStatus = { unauthenticated: 401, reauthenticate: 403, "not-found": 404, invalid: 400, conflict: 409, unavailable: 503 };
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
    return body;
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
}) {
  const reader = postgresOpportunityReader(input.reader, input.identityKey);
  const employer = postgresEmployerIntake(input.employerIntake);
  const tokens = input.fixtures.map(row => ({ digest: hash(row.token), identity: row.identity }));
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (request, response) => {
    try {
      if (request.socket.remoteAddress !== "127.0.0.1" || !/^127\.0\.0\.1:\d+$/.test(request.headers.host ?? "")
        || (request.headers.origin && request.headers.origin !== input.siteOrigin)
        || !request.url?.startsWith("/") || request.url.startsWith("//")) return send(response, 403, { error: "local-only" });
      const url = new URL(request.url, input.siteOrigin);
      const path = url.pathname.replace(/\/$/, "");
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
      if (!fixture) return send(response, 401, { error: "unauthenticated" });
      if (request.method === "POST" && path === "/v1/candidate/test-authenticate") {
        const authenticatedAt = new Date();
        fixture.identity = { ...fixture.identity, authenticatedAt };
        return send(response, 200, { authenticatedAt });
      }
      const { identity } = fixture;
      const candidate = postgresCandidateService(input.candidate, {
        identityKey: input.identityKey, resolveIdentity: async () => identity,
      });
      switch (request.method + " " + path) {
        case "GET /v1/candidate/options": return send(response, 200, await candidate.preferenceOptions());
        case "POST /v1/candidate/prepare-registration": return send(response, 200, await candidate.prepareRegistration());
        case "POST /v1/candidate/register": {
          const body = await json(request) as { settings: CandidateSettings; challenge?: string };
          return send(response, 200, await candidate.register(body.settings, body.challenge));
        }
        case "GET /v1/candidate/settings": return send(response, 200, await candidate.getSettings());
        case "PUT /v1/candidate/settings": return send(response, 200, await candidate.updateSettings(await json(request) as CandidateSettings));
        case "PUT /v1/candidate/profile": return send(response, 200, await candidate.updateProfile(await json(request)));
        case "PUT /v1/candidate/preferences": return send(response, 200, await candidate.updatePreferences(await json(request)));
        case "GET /v1/candidate/for-you": return send(response, 200, await candidate.forYou());
        case "POST /v1/candidate/match-count": return send(response, 200, await candidate.matchCount(await json(request)));
        case "GET /v1/candidate/my-jobs": return send(response, 200, await candidate.myJobs());
        case "PUT /v1/candidate/my-jobs": {
          const body = await json(request) as { opportunityId: string; state: MyJobState; requestKey: string };
          return send(response, 200, await candidate.setMyJob(body.opportunityId, body.state, body.requestKey));
        }
        case "POST /v1/candidate/opt-out":
          await candidate.optOut();
          return send(response, 200, { alerts: "off" });
        case "DELETE /v1/candidate/settings": return send(response, 200, await candidate.deleteAccount());
        default: return send(response, 404, { error: "not-found" });
      }
    } catch (error) {
      request.resume();
      if (error instanceof CandidateError) return send(response, httpStatus[error.code], { error: error.code });
      const code = (error as { code?: string })?.code;
      if (code === "23505") return send(response, 409, { error: "conflict" });
      if (code === "23514" || code === "22P02" || (error instanceof Error && error.message === "Invalid employer enquiry")) {
        return send(response, 400, { error: "invalid" });
      }
      return send(response, 500, { error: "local-service-error" });
    }
  });
}
