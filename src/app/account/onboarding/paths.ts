export const preferencesPath = "/onboarding/preferences/";
export const aboutYouPath = "/onboarding/about-you/";

export function isOnboardingPath(value: unknown): value is typeof preferencesPath | typeof aboutYouPath {
  return value === preferencesPath || value === aboutYouPath;
}

export function setupDestination(next: unknown) {
  return isOnboardingPath(next) ? next : "/account/profile/";
}
