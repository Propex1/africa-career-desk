// This marker only chooses the read-only board. It cannot enable account services.
export function hostedCatalogue(env: NodeJS.ProcessEnv): boolean {
  return env.VERCEL === "1" && env.VERCEL_ENV === "preview"
    && env.VERCEL_GIT_REPO_OWNER?.toLowerCase() === "propex1"
    && env.VERCEL_GIT_REPO_SLUG === "africa-career-desk"
    && env.VERCEL_GIT_COMMIT_REF === "acd2/catalogue-review";
}
