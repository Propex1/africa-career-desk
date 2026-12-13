import { localReleaseService } from "@/lib/local-release-session";
import { candidateEntryMode, candidateInterfaceEnabled, candidateSessionService } from "@/lib/candidate-session";
import { readCandidateAccount } from "@/lib/candidate-account-state";
import { withPreviewEmployerReviewer } from "@/lib/preview-candidate-session";

function response(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });
}

export async function GET() {
  if (!candidateInterfaceEnabled()) return response({}, 404);
  try {
    if (!await candidateEntryMode()) return response({}, 404);
    const account = await readCandidateAccount(await candidateSessionService());
    if (account.state === "unavailable") return response({}, 503);
    if (account.state === "setup") {
      return response({ state: "setup", onboardingStep: account.onboardingStep, next: account.next });
    }
    if (account.state === "guest") return response({ state: "guest" });
    const editorialAccess = await withPreviewEmployerReviewer("GET", async () => true).catch(() => null);
    return response({ state: "candidate", onboardingAboutPending: false, ...(editorialAccess && { editorialAccess }) });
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
    const account = await readCandidateAccount(service);
    if (account.state === "guest") return response({}, 401);
    if (account.state === "unavailable") return response({}, 503);
    return response({ next: account.state === "setup" ? account.next : "/account/for-you/" });
  } catch {
    return response({}, 502);
  }
}
