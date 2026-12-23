import "server-only";
import { localCandidateAuth, localCandidateEntryMode, localReleaseService } from "./local-release-session";
import { previewCandidateEntry, previewCandidateAuthRequest, previewCandidateService, previewRuntimeConfig } from "./preview-candidate-session";

export function localCandidateInterfaceEnabled() {
  return process.env.NODE_ENV === "development" && Boolean(process.env.ACD_LOCAL_RELEASE_SESSION_FILE);
}

export function candidateInterfaceEnabled() {
  return localCandidateInterfaceEnabled() || previewRuntimeConfig() !== null;
}

export async function candidateEntryMode(allowExternalEntryNavigation = false) {
  return await previewCandidateEntry(allowExternalEntryNavigation) ?? localCandidateEntryMode();
}

export async function candidateAuthRequest(...args: Parameters<typeof localCandidateAuth>) {
  return await previewCandidateAuthRequest(...args) ?? localCandidateAuth(...args);
}

export async function candidateSessionService() {
  return await previewCandidateService() ?? localReleaseService("candidate");
}

export function candidateActionOrigin() {
  return previewRuntimeConfig()?.origin ?? process.env.ACD_LOCAL_RELEASE_ORIGIN;
}
