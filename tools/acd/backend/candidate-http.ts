import type { CandidateSettings, MyJobState, postgresCandidateService } from "./candidates.ts";
import { CandidateError } from "./candidates.ts";

const status = { unauthenticated: 401, reauthenticate: 403, "not-found": 404, invalid: 400, conflict: 409, unavailable: 503 };

export function candidateErrorStatus(error: unknown) {
  if (error instanceof CandidateError) return status[error.code];
  const code = (error as { code?: string } | null)?.code;
  if (code === "23505") return 409;
  if (code === "23514" || code === "22P02") return 400;
  return 500;
}

/** Shared request contract. Credential deletion belongs to Better Auth. */
export async function candidateHttpAction(candidate: ReturnType<typeof postgresCandidateService>,
  method: string, path: string, json: () => Promise<Record<string, unknown>>) {
  switch (method + " " + path) {
    case "GET candidate/options": return candidate.preferenceOptions();
    case "POST candidate/prepare-registration": return candidate.prepareRegistration();
    case "POST candidate/register": {
      const body = await json() as { settings: CandidateSettings; challenge?: string };
      return candidate.register(body.settings, body.challenge);
    }
    case "GET candidate/settings": return candidate.getSettings();
    case "PUT candidate/settings": return candidate.updateSettings(await json() as unknown as CandidateSettings);
    case "PUT candidate/profile": return candidate.updateProfile(await json());
    case "PUT candidate/onboarding-complete": return candidate.completeOnboarding(await json());
    case "PUT candidate/preferences": return candidate.updatePreferences(await json());
    case "GET candidate/for-you": return candidate.forYou();
    case "GET candidate/jobs-board": return candidate.jobsBoard();
    case "POST candidate/match-count": return candidate.matchCount(await json());
    case "GET candidate/my-jobs": return candidate.myJobs();
    case "PUT candidate/my-jobs": {
      const body = await json() as { opportunityId: string; state: MyJobState; requestKey: string };
      return candidate.setMyJob(body.opportunityId, body.state, body.requestKey);
    }
    case "POST candidate/opt-out":
      await candidate.optOut();
      return { alerts: "off" };
    default: throw new CandidateError("not-found", "Candidate operation not found");
  }
}
