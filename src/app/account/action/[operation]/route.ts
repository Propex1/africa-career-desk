import { candidateActionOrigin, candidateAuthRequest, candidateSessionService } from "@/lib/candidate-session";

const reply = (data: unknown, status = 200) => Response.json(data, {
  status,
  headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" },
});

export async function POST(request: Request, { params }: { params: Promise<{ operation: string }> }) {
  const { operation } = await params;
  if (!["preferences", "profile", "onboarding-complete", "match-count", "my-jobs", "sign-out", "opt-out"].includes(operation)) return reply({}, 404);
  const service = await candidateSessionService();
  if (!service) return reply({}, 404);
  if (request.headers.get("origin") !== candidateActionOrigin()) return reply({}, 403);

  if (operation === "sign-out") {
    const result = await candidateAuthRequest("sign-out", { method: "POST", body: "{}" }).catch(() => new Response(null, { status: 502 }));
    if (result && !result.ok) return reply({}, result.status);
    const headers = new Headers({ Location: "/", "Cache-Control": "private, no-store" });
    for (const value of result?.headers.getSetCookie() ?? []) headers.append("set-cookie", value);
    headers.append("set-cookie", "acd_local_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict");
    return new Response(null, { status: 303, headers });
  }

  if (operation === "opt-out") {
    try {
      const response = await service("candidate/opt-out", { method: "POST" });
      return response.ok ? reply(await response.json()) : reply({}, response.status);
    } catch {
      return reply({}, 502);
    }
  }

  let input: unknown;
  try {
    const text = await request.text();
    if (text.length > 12_000) return reply({}, 400);
    input = JSON.parse(text);
    if (!input || typeof input !== "object" || Array.isArray(input)) return reply({}, 400);
  } catch {
    return reply({}, 400);
  }

  try {
    let response: Response;
    response = await service(`candidate/${operation}`, {
      method: operation === "match-count" ? "POST" : "PUT",
      body: JSON.stringify(input),
    });
    if (operation === "preferences" && response.status === 404) {
      response = await service("candidate/register", { method: "POST", body: JSON.stringify({ settings: { profile: {}, preferences: input } }) });
    }
    if (!response.ok) return reply({}, response.status);
    return reply(await response.json(), response.status);
  } catch {
    return reply({}, 502);
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ operation: string }> }) {
  const { operation } = await params;
  if (operation !== "my-jobs" && operation !== "for-you") return reply({}, 404);
  const service = await candidateSessionService();
  if (!service) return reply({}, 404);
  if (operation === "for-you") {
    try {
      const match = await service("candidate/jobs-board");
      return match.ok ? reply(await match.json()) : reply({}, match.status);
    } catch {
      return reply({}, 502);
    }
  }
  const filters = new URL(request.url).searchParams;
  const id = filters.get("id");
  const statesOnly = id === null && filters.get("view") === "states";
  if (!statesOnly && (!id || id.length > 160)) return reply({}, 400);
  try {
    const rows = await service("candidate/my-jobs");
    if (!rows.ok) return reply({}, rows.status);
    const records = (await rows.json()) as import("../../model").TrackedJob[];
    if (statesOnly) return reply(Object.fromEntries(records.map(({ opportunityId, saved, applied, archived }) =>
      [opportunityId, { saved, applied, archived }])));
    const state = records.find(item => item.opportunityId === id);
    return reply({ saved: state?.saved ?? false, applied: state?.applied ?? false, archived: state?.archived ?? false });
  } catch {
    return reply({}, 502);
  }
}
