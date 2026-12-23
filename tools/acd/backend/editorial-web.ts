import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Pool } from "pg";
import { editorialWorkflow, type EditorialReviewCommand } from "./editorial.ts";

export const EDITORIAL_HTTP_VERSION = "acd-editorial-http/1";
const MAX_BODY = 64 * 1024;

interface Identity {
  tokenHash: string;
  pool: Pool;
}

export function hashEditorToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** Credentials are supplied by the local trusted server operator. */
export function editorAuthentication(identities: readonly Identity[]) {
  if (!identities.length || identities.some(identity => !/^[a-f0-9]{64}$/.test(identity.tokenHash))
    || new Set(identities.map(identity => identity.tokenHash)).size !== identities.length) {
    throw new Error("Supply distinct server-side editor token hashes");
  }
  const pairs = identities.map(identity => ({ hash: Buffer.from(identity.tokenHash, "hex"), pool: identity.pool }));
  return (authorization: string | undefined) => {
    const match = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/);
    if (!match) return null;
    const hash = Buffer.from(hashEditorToken(match[1]), "hex");
    return pairs.find(identity => timingSafeEqual(identity.hash, hash))?.pool ?? null;
  };
}

class HttpFailure extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

function send(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex, nofollow",
    "cross-origin-resource-policy": "same-origin",
    ...(status === 401 ? { "www-authenticate": 'Bearer realm="acd-editorial"' } : {}),
  });
  response.end(JSON.stringify({ version: EDITORIAL_HTTP_VERSION, ...value as object }));
}

async function readJson(request: IncomingMessage) {
  if (request.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
    throw new HttpFailure(415, "json-required");
  }
  if (Number(request.headers["content-length"]) > MAX_BODY) throw new HttpFailure(413, "body-too-large");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_BODY) throw new HttpFailure(413, "body-too-large");
    chunks.push(bytes);
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid body");
    return parsed as EditorialReviewCommand;
  } catch {
    throw new HttpFailure(400, "malformed-json");
  }
}

async function route(request: IncomingMessage, response: ServerResponse, pool: Pool) {
  const path = new URL(request.url!, "http://127.0.0.1");
  const editor = editorialWorkflow(pool);
  if (request.method === "GET" && path.pathname === "/v1/identity") {
    const { rows: [row] } = await pool.query<{ actor_id: string }>("SELECT acd.editorial_identity() AS actor_id");
    return send(response, 200, { actorId: row.actor_id });
  }
  if (request.method === "GET" && path.pathname === "/v1/queue") {
    const after = path.searchParams.get("after");
    const limit = Number(path.searchParams.get("limit") ?? "30");
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (after?.length ?? 0) > 500) {
      throw new HttpFailure(400, "invalid-page");
    }
    const items = await editor.queue(after, limit);
    return send(response, 200, { items, nextAfter: items.length === limit ? items.at(-1)!.id : null });
  }
  const match = path.pathname.match(/^\/v1\/cases\/([^/]+)(\/reviews)?$/);
  if (!match) throw new HttpFailure(404, "not-found");
  let caseId: string;
  try { caseId = decodeURIComponent(match[1]); } catch { throw new HttpFailure(400, "invalid-case"); }
  if (!/^[a-zA-Z0-9:_-]{1,500}$/.test(caseId)) throw new HttpFailure(400, "invalid-case");
  if (request.method === "GET" && !match[2]) {
    const item = await editor.inspect(caseId);
    if (!item) throw new HttpFailure(404, "not-found");
    return send(response, 200, { item });
  }
  if (request.method === "POST" && match[2]) {
    const key = request.headers["idempotency-key"];
    if (typeof key !== "string" || !key.trim() || key.length > 200) throw new HttpFailure(400, "idempotency-key-required");
    const body = await readJson(request);
    if (body.caseId !== caseId) throw new HttpFailure(400, "case-mismatch");
    const result = await editor.review(body, key);
    return send(response, result.disposition === "created" ? 201 : 200, result);
  }
  throw new HttpFailure(405, "method-not-allowed");
}

export function createEditorialServer(authenticate: ReturnType<typeof editorAuthentication>) {
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (request, response) => {
    try {
      // This service is a loopback, server-to-server adapter. A browser workspace
      // authenticates through its own approved server before calling it.
      if (request.socket.remoteAddress !== "127.0.0.1" || request.headers.origin
          || !request.url?.startsWith("/") || request.url.startsWith("//")) {
        throw new HttpFailure(403, "local-server-only");
      }
      const pool = authenticate(request.headers.authorization);
      if (!pool) throw new HttpFailure(401, "authentication-required");
      await route(request, response, pool);
    } catch (error) {
      if (error instanceof HttpFailure) {
        request.resume();
        return send(response, error.status, { error: error.code });
      }
      const code = (error as { code?: string }).code;
      if (code === "42501" || code === "28P01") return send(response, 403, { error: "editor-access-required" });
      if (code === "40001") return send(response, 409, { error: "refresh-case" });
      if (code === "23505") return send(response, 409, { error: "idempotency-conflict" });
      if (code === "22023") return send(response, 400, { error: "invalid-review" });
      send(response, 500, { error: "editorial-service-error" });
    }
  });
}
