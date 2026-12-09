import "server-only";
import type { Settings } from "@/app/account/model";
import type { candidateSessionService } from "./candidate-session";

export const onboardingPaths = {
  preferences: "/onboarding/preferences/",
  "about-you": "/onboarding/about-you/",
} as const;

export type OnboardingStep = keyof typeof onboardingPaths;

type AccountState =
  | { state: "guest" }
  | { state: "unavailable" }
  | { state: "setup"; onboardingStep: "preferences"; next: typeof onboardingPaths.preferences; settings: null }
  | { state: "setup"; onboardingStep: "about-you"; next: typeof onboardingPaths["about-you"]; settings: Settings }
  | { state: "candidate"; settings: Settings };

export async function readCandidateAccount(
  service: Awaited<ReturnType<typeof candidateSessionService>>,
): Promise<AccountState> {
  if (!service) return { state: "guest" };
  try {
    const response = await service("candidate/settings");
    if (response.status === 401) return { state: "guest" };
    if (response.status === 404) {
      return { state: "setup", onboardingStep: "preferences", next: onboardingPaths.preferences, settings: null };
    }
    if (!response.ok) return { state: "unavailable" };
    const { preferences, profile, onboardingAboutPending } = await response.json() as Settings;
    if (typeof onboardingAboutPending !== "boolean") return { state: "unavailable" };
    const settings = { preferences, profile, onboardingAboutPending };
    if (onboardingAboutPending === true) {
      return { state: "setup", onboardingStep: "about-you", next: onboardingPaths["about-you"], settings };
    }
    return { state: "candidate", settings };
  } catch {
    return { state: "unavailable" };
  }
}
