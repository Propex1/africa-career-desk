import { createHmac } from "node:crypto";
import type { Pool } from "pg";
import type { VerifiedCandidateIdentity } from "./candidates.ts";
import { candidateCredentialAuth } from "./local-candidate-auth.ts";
import { transaction } from "./postgres-transaction.ts";
import { ownerMailDelivery, resendTransport, type PreviewMailSender, type PreviewOwnerMailConfig, type TransactionalMailTransport } from "./preview-owner-mail.ts";
import { previewMultiAccount } from "./preview-multi-account.ts";

/** Caller supplies the deployment mode and canonical hostname from server configuration. */
export function isPreviewCandidateRequest(request: Request, deployment: { mode?: string; origin: string; allowExternalEntryNavigation?: boolean }) {
  const url = new URL(request.url);
  const fetchSite = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const externalEntryNavigation = deployment.allowExternalEntryNavigation === true
    && request.method === "GET" && (fetchSite === "cross-site" || fetchSite === "same-site")
    && request.headers.get("sec-fetch-mode") === "navigate"
    && request.headers.get("sec-fetch-dest") === "document";
  return deployment.mode === "preview" && url.origin === deployment.origin
    && (!fetchSite || fetchSite === "same-origin" || fetchSite === "none" || externalEntryNavigation)
    && (request.method === "GET" ? !origin || origin === deployment.origin : origin === deployment.origin);
}

type PreviewCandidateAuth = {
  migrateIdentity(): Promise<void>;
  compileIdentityMigration(): Promise<string>;
  handle(url: URL, method: string, headers: Headers, body?: Record<string, unknown>): Promise<Response>;
  withIdentity<T>(headers: Headers, run: (identity: VerifiedCandidateIdentity | null) => Promise<T>): Promise<T>;
};

/** Candidate service for the protected Preview runtime and its disposable database tests. */
export function previewCandidateAuth(input: {
  origin: string;
  secret: string;
  identityKey: Buffer;
  authDatabase: Pool;
  candidateDatabase: Pool;
  lockDatabase: Pool;
  ownerMail?: PreviewOwnerMailConfig | null;
  multiMail?: PreviewMailSender | null;
  securityContact?: string;
  mailTransport?: TransactionalMailTransport;
  deferMail?: (send: () => Promise<void>) => void;
}): PreviewCandidateAuth {
  if (!/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(input.origin)) throw new Error("An exact Vercel Preview origin is required");
  if (!/^[A-Za-z0-9_-]{43,}$/.test(input.secret) || input.identityKey.length < 32) {
    throw new Error("Independent preview identity and signing secrets are required");
  }
  if (new Set([input.authDatabase, input.candidateDatabase, input.lockDatabase]).size !== 3) {
    throw new Error("Preview database connection pools must be separate");
  }
  const ownerMail = input.ownerMail;
  if (ownerMail && input.multiMail) throw new Error("Choose one preview mail mode");
  const ownerDelivery = ownerMail && ownerMailDelivery(ownerMail, input.mailTransport ?? resendTransport(ownerMail.apiKey));
  const secret = input.multiMail ? createHmac("sha256", input.secret).update("acd-multi-review").digest("base64url")
    : ownerMail ? createHmac("sha256", input.secret).update(`acd-owner-review\0${ownerMail.recipient}`).digest("base64url") : input.secret;
  function exclusive<T>(key: string, run: () => Promise<T>) {
    return exclusiveKeys([key], run);
  }
  function exclusiveKeys<T>(keys: string[], run: () => Promise<T>) {
    return transaction(input.lockDatabase, async db => {
      await db.query("SET LOCAL lock_timeout = '5s'");
      for (const key of keys) {
        await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["acd-preview-candidate:" + key]);
      }
      return run();
    });
  }
  const multi = input.multiMail && previewMultiAccount({
    db: input.authDatabase, secret, origin: input.origin, sender: input.multiMail,
    transport: input.mailTransport ?? resendTransport(input.multiMail.apiKey), defer: input.deferMail,
    identityKey: input.identityKey, securityContact: input.securityContact,
    exclusiveSignup: (key, run) => exclusive("signup:" + key, run),
    exclusiveChange: (subject, key, run) => exclusiveKeys(["signup:" + key, subject], run),
  });
  const service = candidateCredentialAuth({
    ...input,
    async deliver({ kind, to, url }) {
      if (multi) return;
      if (ownerDelivery) return ownerDelivery({ kind, to, url });
      await input.authDatabase.query(
        "INSERT INTO acd_preview_mail.auth_outbox (kind, recipient, entry_url) VALUES ($1, $2, $3)", [kind, to, url],
      );
    },
  }, {
    issuer: multi ? "acd-protected-preview-multi" : ownerMail ? "acd-protected-preview-owner" : "acd-protected-preview",
    secret, secureCookies: true, rateLimitStorage: "database",
    ownerEmail: ownerMail?.recipient,
    multiAccount: Boolean(multi),
    linkLifetimeSeconds: 15 * 60,
    exclusive,
  });
  async function recoveryReady() {
    const { rows: [state] } = await input.candidateDatabase.query<{ ready: boolean }>(
      "SELECT acd.candidate_privacy_ready() AS ready",
    );
    return state?.ready === true;
  }
  return {
    migrateIdentity: service.migrateIdentity,
    compileIdentityMigration: service.compileIdentityMigration,
    async handle(url, method, headers, body) {
      if (!await recoveryReady()) return Response.json({ code: "RECOVERY_REQUIRED" }, { status: 503 });
      if (multi) return multi.handle(service.handle, url, method, headers, body);
      return service.handle(url, method, headers, body);
    },
    async withIdentity(headers, run) {
      if (!await recoveryReady()) return run(null);
      return service.withIdentity(headers, run);
    },
  };
}
