import { candidateAuthRequest, candidateInterfaceEnabled } from "@/lib/candidate-session";

const reply = (status: number, code: string) => Response.json({ code }, {
  status, headers: { "Cache-Control": "private, no-store" },
});

async function proxy(request: Request, { params }: { params: Promise<{ operation: string[] }> }) {
  if (!candidateInterfaceEnabled()) return reply(404, "NOT_FOUND");
  const { operation } = await params;
  if (!operation.every(part => /^[a-zA-Z0-9_-]{1,128}$/.test(part))) return reply(404, "NOT_FOUND");
  let body: string | undefined;
  if (request.method === "POST") {
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply(400, "EXPECTED_JSON");
    if (!request.body) return reply(400, "EXPECTED_JSON");
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    body = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 8192) {
          await reader.cancel();
          return reply(413, "BODY_TOO_LARGE");
        }
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }
  try {
    const result = await candidateAuthRequest(operation.join("/") + new URL(request.url).search, { method: request.method === "POST" ? "POST" : "GET", body });
    if (!result) return reply(404, "NOT_FOUND");
    const headers = new Headers({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" });
    for (const name of ["content-type", "location", "retry-after", "x-ratelimit-limit", "x-ratelimit-remaining"]) {
      const value = result.headers.get(name);
      if (value) headers.set(name, value);
    }
    const retryAfter = result.headers.get("x-retry-after");
    if (retryAfter && !headers.has("retry-after")) headers.set("retry-after", retryAfter);
    for (const value of result.headers.getSetCookie()) headers.append("set-cookie", value);
    return new Response(result.body, { status: result.status, headers });
  } catch {
    return reply(502, "LOCAL_AUTH_UNAVAILABLE");
  }
}

export const GET = proxy;
export const POST = proxy;
