import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { hashPassword } from "better-auth/crypto";
import type { Pool, PoolClient } from "pg";
import { CANDIDATE_PASSWORD_MAX_LENGTH, CANDIDATE_PASSWORD_MIN_LENGTH } from "../../../src/lib/candidate-password.ts";
import { transaction } from "./postgres-transaction.ts";
import { previewCandidateMailbox, type PreviewMailSender, type TransactionalMailTransport } from "./preview-owner-mail.ts";

export const signupProofCookie = "__Host-acd-signup-proof";
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const passwordResetPath = /^\/api\/auth\/reset-password\/([a-zA-Z0-9_-]{1,128})\/?$/;
const lifetimeMinutes = 15;
const budgets = [
  { scope: "day", seconds: 86_400, limit: 20 },
  { scope: "month", seconds: 0, limit: 120 },
] as const;
const attempts = {
  "sign-up/email": { seconds: 900, client: 12, account: 3 },
  "sign-in/email": { seconds: 300, client: 30, account: 6 },
  "request-password-reset": { seconds: 900, client: 12, account: 3 },
  "verify-email": { seconds: 300, client: 30, account: 6 },
  "reset-password": { seconds: 300, client: 30, account: 6 },
  "change-password": { seconds: 300, client: 20, account: 6 },
  "delete-user": { seconds: 300, client: 15, account: 4 },
} as const;

type Operation = keyof typeof attempts;
type Kind = "verification" | "reset";
type AuthHandler = (url: URL, method: string, headers: Headers, body?: Record<string, unknown>) => Promise<Response>;
type Identity = { id: string; email: string; emailVerified: boolean };

const reply = (status: number, code: string, headers?: HeadersInit) => Response.json({ code }, { status, headers });
const accepted = (headers?: HeadersInit) => Response.json({ status: true }, { headers });

export function stagingClientAddress(value: string | null) {
  if (!value) return null;
  const family = isIP(value);
  if (family === 4) return value;
  if (family !== 6 || value.includes("%")) return null;
  const normalized = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  if (normalized.startsWith("::ffff:")) {
    const [left, right] = normalized.slice(7).split(":").map(x => Number.parseInt(x, 16));
    if (Number.isFinite(left) && Number.isFinite(right)) return [left >> 8, left & 255, right >> 8, right & 255].join(".");
  }
  const [left, right] = normalized.split("::");
  const first = left ? left.split(":") : [];
  const last = right ? right.split(":") : [];
  const expanded = right === undefined ? first : [...first, ...Array(8 - first.length - last.length).fill("0"), ...last];
  return expanded.slice(0, 4).join(":") + "::/64";
}

export function previewMultiAccount(input: {
  db: Pool;
  secret: string;
  origin: string;
  sender: PreviewMailSender;
  transport: TransactionalMailTransport;
  defer?: (send: () => Promise<void>) => void;
}) {
  const { db, secret, origin, sender, transport } = input;
  function digest(scope: string, value: string) {
    return createHmac("sha256", secret).update(scope).update("\0").update(value).digest("base64url");
  }
  const encryptionKey = createHmac("sha256", secret).update("acd-staging-mail-outbox-v1").digest();
  function seal(url: string, kind: Kind, subject: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", encryptionKey, nonce);
    cipher.setAAD(Buffer.from(`${kind}\0${subject}`));
    const ciphertext = Buffer.concat([cipher.update(url, "utf8"), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
  }
  function unseal(payload: Buffer, kind: Kind, subject: string) {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey, payload.subarray(0, 12));
    decipher.setAAD(Buffer.from(`${kind}\0${subject}`));
    decipher.setAuthTag(payload.subarray(12, 28));
    return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8");
  }

  async function reserve(db: PoolClient, key: string, seconds: number, max: number) {
    const changed = await db.query(`
      WITH period AS (
        SELECT CASE WHEN $2::int = 0 THEN date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
          ELSE to_timestamp(floor(extract(epoch FROM now()) / NULLIF($2::int, 0)) * $2::int) END AS started
      )
      INSERT INTO multi_account_budget(bucket_key, window_start, use_count, expires_at)
      SELECT $1, started, 1, CASE WHEN $2::int = 0 THEN started + interval '32 days'
        ELSE started + make_interval(secs => $2::int) END FROM period
      ON CONFLICT (bucket_key, window_start) DO UPDATE
        SET use_count = multi_account_budget.use_count + 1
        WHERE multi_account_budget.use_count < $3
      RETURNING use_count
    `, [key, seconds, max]);
    return changed.rowCount === 1;
  }

  async function permitted(operation: Operation, client: string, subject: string) {
    const { seconds, client: clientMax, account } = attempts[operation];
    return transaction(db, async c => {
      await c.query("SET LOCAL lock_timeout = '3s'");
      await c.query(`DELETE FROM multi_account_budget WHERE ctid IN (
        SELECT ctid FROM multi_account_budget WHERE expires_at <= now() ORDER BY expires_at LIMIT 50 FOR UPDATE SKIP LOCKED
      )`);
      if (!await reserve(c, digest(operation + ":client", client), seconds, clientMax)) return false;
      if (!await reserve(c, digest(operation + ":account", subject), seconds, account)) return false;
      return operation !== "sign-up/email" || reserve(c, "signup:day", 86_400, 40);
    });
  }

  async function identity(email: string) {
    const { rows } = await db.query<Identity>(
      'SELECT id, email, "emailVerified" FROM "user" WHERE email = $1',
      [email],
    );
    return rows[0];
  }

  async function queue(kind: Kind, who: Identity, url: string, verificationDigest: string | null) {
    return transaction(db, async c => {
      await c.query("SET LOCAL lock_timeout = '3s'");
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["acd:multi-mail:" + who.id + ":" + kind]);
      await c.query(`DELETE FROM multi_account_mail WHERE id IN (
        SELECT id FROM multi_account_mail WHERE expires_at <= now() ORDER BY expires_at LIMIT 25 FOR UPDATE SKIP LOCKED
      )`);
      const { rows: [current] } = await c.query<{ id: string }>(`
        SELECT id FROM multi_account_mail WHERE subject = $1 AND kind = $2 AND expires_at > now()
          AND consumed_at IS NULL ORDER BY expires_at DESC LIMIT 1
      `, [who.id, kind]);
      if (current) return current.id;

      // Reserve both UTC ceilings with the message or roll everything back.
      await c.query("SAVEPOINT multi_mail_budget");
      for (const budget of budgets) {
        if (!await reserve(c, "mail:" + budget.scope, budget.seconds, budget.limit)) {
          await c.query("ROLLBACK TO SAVEPOINT multi_mail_budget");
          return null;
        }
      }
      const { rows: [created] } = await c.query<{ id: string }>(`
        INSERT INTO multi_account_mail (subject, kind, payload, verification_digest, expires_at)
        VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))
        RETURNING id
      `, [who.id, kind, seal(url, kind, who.id), verificationDigest, lifetimeMinutes]);
      return created.id;
    });
  }

  async function dispatch(id: string | null) {
    if (!id) return;
    const { rows: [job] } = await db.query<{ subject: string; kind: Kind; payload: Buffer; email: string; attempts: number }>(`
      UPDATE multi_account_mail AS mail
        SET attempts = mail.attempts + 1, available_at = now() + interval '30 seconds'
      FROM "user" AS recipient
      WHERE mail.id = $1 AND mail.subject = recipient.id AND mail.payload IS NOT NULL
        AND mail.consumed_at IS NULL AND mail.expires_at > now() AND mail.attempts < 2 AND mail.available_at <= now()
        AND (mail.kind <> 'reset' OR mail.expires_at > now() + interval '1 minute')
        AND recipient."emailVerified" = (mail.kind = 'reset')
      RETURNING mail.subject, mail.kind, mail.payload, recipient.email, mail.attempts
    `, [id]);
    if (!job) return;
    try {
      if (previewCandidateMailbox(job.email) !== job.email) throw new Error("Invalid staged mail recipient");
      const url = unseal(job.payload, job.kind, job.subject);
      await transport({
        from: sender.from, to: [job.email],
        subject: job.kind === "verification" ? "Verify your Africa Career Desk review account" : "Reset your Africa Career Desk review password",
        text: `${job.kind === "verification" ? "Verify your email" : "Reset your password"} for the protected Africa Career Desk review:\n\n${url}\n\nThis link expires in 15 minutes.`,
        idempotencyKey: `acd-multi-review/${digest("mail-id", id)}`,
      });
    } catch {
      if (job.attempts === 2) {
        await db.query("UPDATE multi_account_mail SET payload = NULL WHERE id = $1", [id]);
      }
      return;
    }
    await db.query("UPDATE multi_account_mail SET sent_at = now(), payload = NULL WHERE id = $1", [id]);
  }

  async function schedule(id: string | null) {
    if (!id) return;
    if (input.defer) {
      input.defer(() => dispatch(id).catch(() => { console.error("STAGING_AUTH_MAIL_DISPATCH_FAILED"); }));
    } else {
      await dispatch(id);
    }
  }

  async function queueVerification(who: Identity) {
    const token = randomBytes(32).toString("base64url");
    const url = new URL("/account/start/?mode=verify", origin);
    url.hash = new URLSearchParams({ token }).toString();
    await schedule(await queue("verification", who, url.href, digest("verify", token)));
  }

  async function deliverReset(email: string, raw: string) {
    const who = await identity(email);
    const dest = new URL(raw);
    const match = passwordResetPath.exec(dest.pathname);
    if (!who?.emailVerified || dest.origin !== origin || !match) return;
    const url = new URL("/account/start/?mode=reset", origin);
    url.hash = new URLSearchParams({ token: match[1] }).toString();
    await schedule(await queue("reset", who, url.href, null));
  }

  async function confirm(token: string, password: unknown, cookie: string | undefined) {
    const verification = digest("verify", token);
    const { rows: [pending] } = await db.query<{ subject: string }>(`
      SELECT subject FROM multi_account_mail WHERE verification_digest = $1
        AND consumed_at IS NULL AND expires_at > now()
    `, [verification]);
    if (!pending) return reply(400, "INVALID_TOKEN");
    const proof = digest("signup-proof", pending.subject);
    const sameBrowser = typeof cookie === "string" && tokenPattern.test(cookie)
      && timingSafeEqual(Buffer.from(proof), Buffer.from(cookie));
    if (!sameBrowser && (typeof password !== "string" || password.length < CANDIDATE_PASSWORD_MIN_LENGTH
      || password.length > CANDIDATE_PASSWORD_MAX_LENGTH)) return reply(409, "SIGNUP_PASSWORD_REQUIRED");
    const passwordHash = sameBrowser ? null : await hashPassword(password as string);

    const verified = await transaction(db, async c => {
      const claim = await c.query<{ subject: string }>(`
        SELECT subject FROM multi_account_mail WHERE verification_digest = $1
          AND consumed_at IS NULL AND expires_at > now() FOR UPDATE
      `, [verification]);
      if (claim.rowCount !== 1) return false;
      const subject = claim.rows[0].subject;
      const result = await c.query(`
        UPDATE "user" SET "emailVerified" = true, "updatedAt" = now()
        WHERE id = $1 AND NOT "emailVerified" RETURNING id
      `, [subject]);
      if (result.rowCount !== 1) return false;
      if (passwordHash) {
        const updated = await c.query(`
          UPDATE "account" SET password = $2, "updatedAt" = now()
          WHERE "userId" = $1 AND "providerId" = 'credential' RETURNING id
        `, [subject, passwordHash]);
        if (updated.rowCount !== 1) throw new Error("Missing pending credential");
      }
      await c.query(`UPDATE multi_account_mail SET consumed_at = now(), payload = NULL
        WHERE subject = $1 AND kind = 'verification' AND consumed_at IS NULL`, [subject]);
      return true;
    });
    return verified ? accepted({ "set-cookie": `${signupProofCookie}=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` })
      : reply(400, "INVALID_TOKEN");
  }

  async function handle(auth: AuthHandler, url: URL, method: string, headers: Headers, body?: Record<string, unknown>) {
    const path = url.pathname.slice("/v1/auth/".length).replace(/\/$/, "");
    if (path === "change-email" || path === "send-verification-email" ||
      (method === "GET" && path !== "get-session")) return reply(404, "NOT_FOUND");
    if (!Object.hasOwn(attempts, path)) return auth(url, method, headers, body);
    if (method !== "POST" || headers.get("origin") !== origin) return reply(403, "UNTRUSTED_ORIGIN");
    const client = stagingClientAddress(headers.get("x-vercel-forwarded-for"));
    if (!client) return reply(503, "ACCOUNT_SERVICE_UNAVAILABLE");

    const operation = path as Operation;
    const sessionOperation = operation === "change-password" || operation === "delete-user";
    const usesToken = operation === "verify-email" || operation === "reset-password";
    const session = sessionOperation && headers.get("cookie")?.split("; ").find(value =>
      value.startsWith("__Secure-acd_candidate.session_token="));
    if (sessionOperation && !session) return reply(401, "UNAUTHENTICATED");
    const identifier = sessionOperation ? session : usesToken ? body?.token : previewCandidateMailbox(body?.email);
    if (typeof identifier !== "string" || (usesToken && !/^[a-zA-Z0-9_-]{1,128}$/.test(identifier))) {
      return reply(400, usesToken ? "INVALID_TOKEN" : "INVALID_EMAIL");
    }
    if (!await permitted(operation, client, identifier)) {
      return reply(429, "RATE_LIMITED", { "retry-after": String(attempts[operation].seconds) });
    }

    if (operation === "verify-email") {
      if (!tokenPattern.test(identifier)) return reply(400, "INVALID_TOKEN");
      const cookie = headers.get("cookie")?.split("; ").find(value => value.startsWith(signupProofCookie + "="));
      return confirm(identifier, body?.newPassword, cookie?.slice(signupProofCookie.length + 1));
    }
    if (operation === "reset-password" || sessionOperation) return auth(url, method, headers, body);
    const payload = { ...body, email: identifier };
    if (operation === "request-password-reset") {
      if ((await identity(identifier))?.emailVerified) {
        const result = await auth(url, method, headers, { email: identifier, redirectTo: "/account/start/?mode=reset" });
        await result.body?.cancel();
      }
      return accepted();
    }
    if (operation === "sign-in/email") return auth(url, method, headers, payload);
    const created = await auth(url, method, headers, { ...payload, callbackURL: "/account/start/" });
    if (!created.ok) return created;
    const data = await created.json() as { user?: { id?: unknown } };
    const who = await identity(identifier);
    if (who && !who.emailVerified) await queueVerification(who);
    const subject = typeof data.user?.id === "string" ? data.user.id : randomBytes(32).toString("base64url");
    return accepted({
      "set-cookie": `${signupProofCookie}=${digest("signup-proof", subject)}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=900`,
    });
  }

  return { handle, deliverReset };
}
