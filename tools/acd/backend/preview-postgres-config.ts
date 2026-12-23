import { previewCandidateMailbox, previewMultiMailConfig, previewOwnerMailConfig } from "./preview-owner-mail.ts";

export const reviewBranch = "acd2/owner-review";
const pooledHost = "ep-blue-cloud-bcsdhj5c-pooler.c-16.us-east-1.aws.neon.tech";
const previewRoles = {
  identity: ["ACD_PREVIEW_IDENTITY_DATABASE_URL", "acd_preview_identity_login"],
  candidate: ["ACD_PREVIEW_CANDIDATE_DATABASE_URL", "acd_preview_candidate_login"],
  lock: ["ACD_PREVIEW_LOCK_DATABASE_URL", "acd_preview_lock_login"],
} as const;

function pooledConnection(value: string | undefined, role: string) {
  try {
    if (!value) throw new Error();
    const url = new URL(value);
    const settings = url.searchParams;
    if (url.protocol !== "postgresql:" || url.hostname !== pooledHost || (url.port && url.port !== "5432")
      || decodeURIComponent(url.username) !== role || !url.password || url.pathname !== "/acd_preview"
      || url.hash || settings.size !== 2 || settings.get("sslmode") !== "verify-full"
      || settings.get("channel_binding") !== "require") throw new Error();
    return { connectionString: url.href, enableChannelBinding: true } as const;
  } catch {
    throw new Error(`Missing or invalid pooled connection for ${role}`);
  }
}

function employerConfig(environment: NodeJS.ProcessEnv, multiAccount: boolean) {
  const ownerEmail = multiAccount ? previewCandidateMailbox(environment.ACD_PREVIEW_OWNER_EMAIL) : null;
  const subject = environment.ACD_PREVIEW_EMPLOYER_SUBJECT;
  const reviewer = multiAccount
    ? ownerEmail && { issuer: "acd-protected-preview-multi" as const, ownerEmail }
    : subject && /^[A-Za-z0-9_-]{16,128}$/.test(subject) && { issuer: "acd-protected-preview" as const, subject };
  if (!reviewer) return null;
  try {
    return { reviewer, pool: pooledConnection(environment.ACD_PREVIEW_EMPLOYER_DATABASE_URL, "acd_preview_employer_login") };
  } catch {
    return null;
  }
}

export function isOwnerReviewDeployment(environment: NodeJS.ProcessEnv) {
  return environment.NODE_ENV === "production" && environment.VERCEL === "1" && environment.VERCEL_ENV === "preview"
    && environment.VERCEL_GIT_REPO_OWNER?.toLowerCase() === "propex1"
    && environment.VERCEL_GIT_REPO_SLUG === "africa-career-desk"
    && environment.VERCEL_GIT_COMMIT_REF === reviewBranch;
}

function previewOrigin(environment: NodeJS.ProcessEnv) {
  const origin = environment.ACD_PREVIEW_ORIGIN;
  const vercelHosts = [environment.VERCEL_URL, environment.VERCEL_BRANCH_URL].filter(Boolean);
  if (typeof origin !== "string" || !/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin)
    || !vercelHosts.includes(new URL(origin).hostname)) throw new Error("Expected the reviewed Vercel Preview origin");
  return origin;
}

export function previewEmployerPublicConfig(environment: NodeJS.ProcessEnv) {
  if (!isOwnerReviewDeployment(environment) || environment.ACD_PREVIEW_RUNTIME !== "ready") return null;
  const secret = environment.ACD_PREVIEW_AUTH_SECRET;
  const sender = previewCandidateMailbox(environment.ACD_PREVIEW_RESEND_FROM);
  const notificationAddress = previewCandidateMailbox(
    environment.ACD_PREVIEW_EMPLOYER_NOTIFICATION_EMAIL ?? environment.ACD_PREVIEW_SECURITY_CONTACT,
  );
  if (!secret || !/^[A-Za-z0-9_-]{43}$/.test(secret) || !sender?.endsWith("@auth.africacareerdesk.com") || !notificationAddress) return null;
  return { origin: previewOrigin(environment), secret, sender, notificationAddress,
    pool: pooledConnection(environment.ACD_PREVIEW_EMPLOYER_DATABASE_URL, "acd_preview_employer_login") };
}

export function previewEmployerDeliveryConfig(environment: NodeJS.ProcessEnv, origin: string): { apiKey?: string; inboxes: string[] } {
  if (!isOwnerReviewDeployment(environment) || environment.ACD_PREVIEW_RUNTIME !== "ready") return { inboxes: [] };
  const configured = environment.ACD_PREVIEW_EMPLOYER_DELIVERY_INBOXES?.trim();
  const addresses = configured ? [...new Set(configured.split(",").map(previewCandidateMailbox))] : [];
  const inboxes = addresses.length <= 5 && addresses.every(address => address !== null) ? addresses : [];
  try {
    const mail = previewMultiMailConfig(environment, origin);
    return { apiKey: mail?.apiKey, inboxes };
  } catch {
    // A provider configuration problem must not disable intake.
    return { inboxes };
  }
}

/** Coordinator approval and the Vercel platform protection check precede setting the branch flag. */
export function previewPostgresConfig(environment: NodeJS.ProcessEnv) {
  if (!isOwnerReviewDeployment(environment) || environment.ACD_PREVIEW_RUNTIME !== "ready") return null;
  const origin = previewOrigin(environment);

  const secret = environment.ACD_PREVIEW_AUTH_SECRET;
  const key = environment.ACD_PREVIEW_IDENTITY_KEY;
  if (!secret || !key || !/^[A-Za-z0-9_-]{43}$/.test(secret) || !/^[A-Za-z0-9_-]{43}$/.test(key)) {
    throw new Error("Separate 32-byte Preview identity secrets are required");
  }
  const identityKey = Buffer.from(key, "base64url");
  if (identityKey.equals(Buffer.from(secret, "base64url"))) throw new Error("Preview identity secrets must be separate");

  const multiMail = previewMultiMailConfig(environment, origin);
  const securityContact = multiMail ? previewCandidateMailbox(environment.ACD_PREVIEW_SECURITY_CONTACT) ?? undefined : undefined;
  const identityRole = multiMail ? "acd_preview_multi_identity_login" : previewRoles.identity[1];
  const identitySchema = multiMail ? "acd_preview_multi_identity" : "acd_preview_identity";
  const identity = pooledConnection(environment[multiMail ? "ACD_PREVIEW_MULTI_IDENTITY_DATABASE_URL" : previewRoles.identity[0]], identityRole);
  const candidate = pooledConnection(environment[previewRoles.candidate[0]], previewRoles.candidate[1]);
  const lock = pooledConnection(environment[previewRoles.lock[0]], previewRoles.lock[1]);
  return { origin, secret, identityKey, identity, identityRole, identitySchema, candidate, lock, securityContact,
    employer: employerConfig(environment, Boolean(multiMail)), ownerMail: previewOwnerMailConfig(environment, origin), multiMail };
}
