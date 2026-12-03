import { localReleaseService } from "@/lib/local-release-session";

function response(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET() {
  if (process.env.NODE_ENV !== "development" || !process.env.ACD_LOCAL_RELEASE_SESSION_FILE) return response({}, 404);
  const service = await localReleaseService("candidate");
  if (!service) return response({ state: "guest" });
  try {
    const settings = await service("candidate/settings");
    if (settings.ok) return response({ state: "candidate" });
    return response({ state: settings.status === 404 ? "setup" : "guest" });
  } catch {
    return response({ state: "guest" });
  }
}

export async function POST(request: Request) {
  const service = await localReleaseService("candidate");
  if (!service) return response({}, 404);
  if (request.headers.get("origin") !== process.env.ACD_LOCAL_RELEASE_ORIGIN) return response({}, 403);
  try {
    const authentication = await service("candidate/test-authenticate", { method: "POST" });
    if (!authentication.ok) return response({}, authentication.status);
    const settings = await service("candidate/settings");
    if (!settings.ok && settings.status !== 404) return response({}, settings.status);
    return response({ next: settings.ok ? "/account/for-you/" : "/account/profile/" });
  } catch {
    return response({}, 502);
  }
}
