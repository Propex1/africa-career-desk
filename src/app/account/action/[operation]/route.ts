import { cookies } from "next/headers";
import { localReleaseService } from "@/lib/local-release-session";

const reply = (data: unknown, status = 200) => Response.json(data, {
  status,
  headers: { "Cache-Control": "private, no-store" },
});

export async function POST(request: Request, { params }: { params: Promise<{ operation: string }> }) {
  const { operation } = await params;
  if (!["preferences", "profile", "match-count", "my-jobs", "sign-out"].includes(operation)) return reply({}, 404);
  const service = await localReleaseService("candidate");
  if (!service) return reply({}, 404);
  if (request.headers.get("origin") !== process.env.ACD_LOCAL_RELEASE_ORIGIN) return reply({}, 403);

  if (operation === "sign-out") {
    (await cookies()).delete("acd_local_session");
    return new Response(null, { status: 303, headers: { Location: "/", "Cache-Control": "private, no-store" } });
  }

  let input: unknown;
  try {
    const text = await request.text();
    if (text.length > 12_000) return reply({}, 400);
    input = JSON.parse(text);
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
  if ((await params).operation !== "my-jobs") return reply({}, 404);
  const service = await localReleaseService("candidate");
  if (!service) return reply({}, 404);
  const id = new URL(request.url).searchParams.get("id");
  if (!id || id.length > 160) return reply({}, 400);
  try {
    const rows = await service("candidate/my-jobs");
    if (!rows.ok) return reply({}, rows.status);
    const records = (await rows.json()) as import("../../model").TrackedJob[];
    const state = records.find(item => item.opportunityId === id);
    return reply({ saved: state?.saved ?? false, applied: state?.applied ?? false, archived: state?.archived ?? false });
  } catch {
    return reply({}, 502);
  }
}
