import { randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { CANDIDATE_PASSWORD_MAX_LENGTH, CANDIDATE_PASSWORD_MIN_LENGTH } from "../../../src/lib/candidate-password.ts";
import { CandidateError, postgresCandidateService, type VerifiedCandidateIdentity } from "./candidates.ts";
import { previewCandidateMailbox } from "./preview-owner-mail.ts";

const basePath = "/api/auth";
const shortSessionSeconds = 12 * 60 * 60;
const rememberedSessionSeconds = 30 * 24 * 60 * 60;
const postRoutes = new Set([
  "/sign-up/email", "/sign-in/email", "/send-verification-email", "/request-password-reset", "/reset-password",
  "/change-password", "/change-email", "/update-user", "/delete-user", "/sign-out",
]);
const syntheticEmail = (value: unknown) => typeof value === "string" && value.length <= 254
  && /^[^@\s]+@(?:[a-z0-9-]+\.)+invalid$/i.test(value);
const errorResponse = (status: number, code: string) => Response.json({ code }, { status });

export type CandidateMail = { kind: "verification" | "reset" | "email-change"; to: string; url: string };

type CandidateAuthInput = {
  origin: string;
  authDatabase: Pool;
  candidateDatabase: Pool;
  identityKey: Buffer;
  deliver: (message: CandidateMail) => Promise<void>;
};

type CandidateAuthOptions = {
  issuer: string;
  secret: string;
  secureCookies: boolean;
  rateLimitStorage: "memory" | "database";
  linkLifetimeSeconds?: number;
  ownerEmail?: string;
  multiAccount?: boolean;
  exclusive<T>(id: string, run: () => Promise<T>): Promise<T>;
};

export function candidateCredentialAuth(input: CandidateAuthInput, options: CandidateAuthOptions) {
  const emailAllowed = (value: unknown) => options.multiAccount ? Boolean(previewCandidateMailbox(value)) : options.ownerEmail
    ? typeof value === "string" && value.toLowerCase() === options.ownerEmail
    : syntheticEmail(value);
  const emailDenied = () => errorResponse(400, options.multiAccount ? "INVALID_EMAIL"
    : options.ownerEmail ? "PREVIEW_EMAIL_RESTRICTED" : "SYNTHETIC_EMAIL_REQUIRED");
  const binding = (user: { id: string; email: string }, authenticatedAt: Date): VerifiedCandidateIdentity => ({
    issuer: options.issuer, subject: user.id, verifiedEmail: user.email, authenticatedAt,
  });
  const candidate = (identity: VerifiedCandidateIdentity) => postgresCandidateService(input.candidateDatabase, {
    identityKey: input.identityKey, resolveIdentity: async () => identity,
  });
  const deliver = (kind: CandidateMail["kind"]) => async ({ user, url }: { user: { email: string }; url: string }) => {
    const destination = new URL(url);
    if (!emailAllowed(user.email) || destination.origin !== input.origin) throw new Error("Invalid candidate mail delivery");
    if (!destination.pathname.endsWith("/")) destination.pathname += "/";
    await input.deliver({ kind, to: user.email, url: destination.href });
  };

  const auth = betterAuth({
    appName: "ACD candidate review",
    baseURL: input.origin,
    basePath,
    secret: options.secret,
    database: input.authDatabase,
    advanced: { cookiePrefix: "acd_candidate", useSecureCookies: options.secureCookies,
      ipAddress: { ipAddressHeaders: [] } },
    trustedOrigins: [input.origin],
    logger: { disabled: true },
    telemetry: { enabled: false },
    session: { cookieCache: { enabled: false },
      expiresIn: options.multiAccount ? rememberedSessionSeconds : shortSessionSeconds, disableSessionRefresh: true },
    databaseHooks: options.multiAccount ? {
      session: { create: { async before(session, context) {
        if (context?.path === "/sign-in/email" && context.body?.rememberMe === true) return;
        return { data: { ...session, expiresAt: new Date(session.createdAt.getTime() + shortSessionSeconds * 1000) } };
      } } },
    } : undefined,
    rateLimit: { enabled: !options.multiAccount, storage: options.rateLimitStorage, customRules: options.ownerEmail ? {
      "/send-verification-email": { window: 1800, max: 1 },
      "/request-password-reset": { window: 1800, max: 1 },
    } : undefined },
    hooks: {
      before: createAuthMiddleware(async ctx => {
        if (ctx.path !== "/reset-password") return;
        const token = ctx.body?.token || ctx.query?.token;
        if (typeof token !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(token)) return;
        // Better Auth checks and consumes the token. This check keeps even valid tokens inside their email mode.
        const proof = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`);
        if (!proof) return;
        const user = await ctx.context.internalAdapter.findUserById(proof.value);
        if (!emailAllowed(user?.email)) throw APIError.fromStatus("BAD_REQUEST", { message: "Invalid reset token" });
      }),
    },
    emailAndPassword: {
      enabled: true, minPasswordLength: CANDIDATE_PASSWORD_MIN_LENGTH, maxPasswordLength: CANDIDATE_PASSWORD_MAX_LENGTH,
      requireEmailVerification: true, revokeSessionsOnPasswordReset: true, sendResetPassword: deliver("reset"),
      resetPasswordTokenExpiresIn: options.linkLifetimeSeconds,
    },
    emailVerification: {
      sendOnSignUp: !options.multiAccount, autoSignInAfterVerification: false,
      sendVerificationEmail: options.multiAccount ? undefined : deliver("verification"),
      expiresIn: options.linkLifetimeSeconds,
      afterEmailVerification: async user => candidate(binding(user, new Date())).syncVerifiedEmail(),
    },
    user: {
      changeEmail: { enabled: true, sendChangeEmailConfirmation: deliver("email-change") },
      deleteUser: {
        enabled: true,
        async beforeDelete(user) {
          // The only deletion entry below requires the password before Better Auth calls this hook.
          try { await candidate(binding(user, new Date())).deleteAccount(); }
          catch (error) {
            if (error instanceof CandidateError && error.code === "not-found") return;
            throw APIError.fromStatus("SERVICE_UNAVAILABLE", { message: "Could not delete candidate data" });
          }
        },
      },
    },
  });
  const session = (headers: Headers) => auth.api.getSession({ headers, query: { disableRefresh: true, disableCookieCache: true } });
  return {
    async migrateIdentity() {
      await (await getMigrations(auth.options)).runMigrations();
    },
    async compileIdentityMigration() {
      return (await getMigrations(auth.options)).compileMigrations();
    },
    async withIdentity<T>(headers: Headers, run: (identity: VerifiedCandidateIdentity | null) => Promise<T>) {
      const first = await session(headers);
      if (!first?.user.emailVerified || !emailAllowed(first.user.email)) return run(null);
      return options.exclusive(first.user.id, async () => {
        const current = await session(headers);
        return run(current?.user.emailVerified && current.user.id === first.user.id && emailAllowed(current.user.email)
          ? binding(current.user, current.session.createdAt) : null);
      });
    },
    async handle(url: URL, method: string, headers: Headers, body?: Record<string, unknown>) {
      const path = url.pathname.slice("/v1/auth".length).replace(/\/$/, "");
      if (!(method === "POST" && postRoutes.has(path)) &&
        !(method === "GET" && (["/get-session", "/verify-email"].includes(path) ||
          /^\/reset-password\/[a-zA-Z0-9_-]{1,128}$/.test(path)))) return errorResponse(404, "NOT_FOUND");
      if (method === "POST") {
        if (headers.get("origin") !== input.origin) return errorResponse(403, "UNTRUSTED_ORIGIN");
        if (path === "/change-email" && (options.ownerEmail || options.multiAccount)) return errorResponse(404, "NOT_FOUND");
        if (["/sign-up/email", "/sign-in/email", "/send-verification-email", "/request-password-reset"].includes(path)
          && !emailAllowed(body?.email)) return emailDenied();
        if (path === "/change-email" && !emailAllowed(body?.newEmail)) return emailDenied();
        if (path === "/sign-up/email" || path === "/update-user") {
          if (typeof body?.name !== "string" || !body.name.trim() || body.name.trim().length > 120
            || /[\x00-\x1f\x7f]/.test(body.name)) return errorResponse(400, "INVALID_NAME");
          if (path === "/update-user") body = { name: body.name.trim() };
          else body = { ...body, name: body.name.trim() };
        }
        if (path === "/delete-user" && (typeof body?.password !== "string" || !body.password || body.token !== undefined)) {
          return errorResponse(400, "CURRENT_PASSWORD_REQUIRED");
        }
        if (path === "/change-password") body = { ...body, revokeOtherSessions: true };
      }
      const request = () => new Request(input.origin + basePath + path + url.search, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (path !== "/delete-user") return auth.handler(request());
      const current = await session(headers);
      return current?.user.emailVerified
        ? options.exclusive(current.user.id, () => auth.handler(request()))
        : errorResponse(401, "UNAUTHENTICATED");
    },
  };
}

export async function createLocalCandidateAuth(input: CandidateAuthInput) {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(input.origin)) throw new Error("Local auth origin required");
  // The disposable server is the only entry to these accounts.
  const inFlight = new Map<string, Promise<void>>();
  const auth = candidateCredentialAuth(input, {
    issuer: "acd-local-email-password", secret: randomBytes(32).toString("base64url"),
    secureCookies: false, rateLimitStorage: "memory",
    async exclusive(id, run) {
      const previous = inFlight.get(id);
      let release!: () => void;
      const next = new Promise<void>(resolve => { release = resolve; });
      inFlight.set(id, next);
      try {
        await previous;
        return await run();
      } finally {
        if (inFlight.get(id) === next) inFlight.delete(id);
        release();
      }
    },
  });
  await auth.migrateIdentity();
  return auth;
}
