import { localReleaseService } from "@/lib/local-release-session";
import { candidateEntryMode, candidateInterfaceEnabled, candidateSessionService } from "@/lib/candidate-session";

function response(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });
}

export async function GET() {
  if (!candidateInterfaceEnabled()) return response({}, 404);
  try {
    if (!await candidateEntryMode()) return response({}, 404);
    const service = await candidateSessionService();
    if (!service) return response({ state: "guest" });
    const settings = await service("candidate/settings");
    if (settings.ok) {
      const account = await settings.json() as { onboardingAboutPending?: boolean };
      return response({ state: "candidate", onboardingAboutPending: account.onboardingAboutPending === true });
    }
    if (settings.status === 404) return response({ state: "setup" });
    if (settings.status === 401) return response({ state: "guest" });
    return response({}, 503);
  } catch {
    return response({}, 503);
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
