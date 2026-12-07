import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import type { Pool, PoolClient } from "pg";
import { CANDIDATE_PASSWORD_MAX_LENGTH, CANDIDATE_PASSWORD_MIN_LENGTH } from "../../../src/lib/candidate-password.ts";
import { transaction } from "./postgres-transaction.ts";
import { previewCandidateMailbox, type PreviewMailSender, type TransactionalMailTransport } from "./preview-owner-mail.ts";

export const signupProofCookie = "__Host-acd-signup-proof";
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const signupCodePattern = /^[0-9]{6}$/;
const passwordResetPath = /^\/api\/auth\/reset-password\/([a-zA-Z0-9_-]{1,128})\/?$/;
const resetLifetimeMinutes = 15;
const codeLifetimeMinutes = 10;
const codeCooldownSeconds = 60;
const codeAttemptLimit = 5;
const proofLifetimeMinutes = 15;
const budgets = [
  { scope: "day", seconds: 86_400, limit: 20 },
  { scope: "month", seconds: 0, limit: 120 },
] as const;
const attempts = {
  "sign-up/email": { seconds: 900, client: 12, account: 3 },
  "resend-signup-code": { seconds: 900, client: 12, account: 3 },
  "sign-in/email": { seconds: 300, client: 30, account: 6 },
  "request-password-reset": { seconds: 900, client: 12, account: 3 },
  "verify-email": { seconds: 600, client: 25, account: 10 },
  "reset-password": { seconds: 300, client: 30, account: 6 },
  "change-password": { seconds: 300, client: 20, account: 6 },
  "delete-user": { seconds: 300, client: 15, account: 4 },
} as const;

type Operation = keyof typeof attempts;
type Mail = { kind: "signup-code"; proofDigest?: string } | { kind: "reset"; url: string };
type Kind = Mail["kind"];
type AuthHandler = (url: URL, method: string, headers: Headers, body?: Record<string, unknown>) => Promise<Response>;
type Identity = { id: string; email: string; emailVerified: boolean };

const reply = (status: number, code: string, headers?: HeadersInit) => Response.json({ code }, { status, headers });
const accepted = (headers?: HeadersInit) => Response.json({ status: true }, { headers });
const sameDigest = (stored: string, expected: string) => tokenPattern.test(stored)
  && timingSafeEqual(Buffer.from(stored), Buffer.from(expected));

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
  exclusiveSignup<T>(key: string, run: () => Promise<T>): Promise<T>;
  defer?: (send: () => Promise<void>) => void;
}) {
  const { db, secret, origin, sender, transport } = input;
  function digest(scope: string, value: string) {
    return createHmac("sha256", secret).update(scope).update("\0").update(value).digest("base64url");
  }
  const verificationDigest = (subject: string, id: string, code: string) =>
    digest("signup-code", `${subject}\0${id}\0${code}`);
  const proofDigest = (subject: string, nonce: string) => digest("signup-proof-v2", `${subject}\0${nonce}`);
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

  async function lockMail(c: PoolClient, subject: string, kind: Kind) {
    await c.query("SET LOCAL lock_timeout = '3s'");
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["acd:multi-mail:" + subject + ":" + kind]);
  }

  async function queue(who: Identity, mail: Mail) {
    const { kind } = mail;
    return transaction(db, async c => {
      await lockMail(c, who.id, kind);
      await c.query(`DELETE FROM multi_account_mail WHERE id IN (
        SELECT id FROM multi_account_mail WHERE expires_at <= now()
          AND (code_issued_at IS NULL OR code_issued_at <= now() - make_interval(mins => $1))
        ORDER BY expires_at LIMIT 25 FOR UPDATE SKIP LOCKED
      )`, [proofLifetimeMinutes]);
      const eligible = await c.query('SELECT id FROM "user" WHERE id = $1 AND "emailVerified" = $2',
        [who.id, kind === "reset"]);
      if (!eligible.rowCount) return null;

      const { rows: [current] } = await c.query<{
        id: string; verification_digest: string | null; signup_proof_digest: string | null;
        live: boolean; cooling_down: boolean | null; retry_pending: boolean;
      }>(`
        SELECT id, verification_digest, signup_proof_digest,
          expires_at > now() AND consumed_at IS NULL AS live,
          code_issued_at > now() - make_interval(secs => $3) AS cooling_down,
          payload IS NOT NULL AND attempts = 1 AS retry_pending
        FROM multi_account_mail WHERE subject = $1 AND kind = $2
          AND (kind = 'signup-code' OR (expires_at > now() AND consumed_at IS NULL))
        ORDER BY code_issued_at DESC, expires_at DESC LIMIT 1
      `, [who.id, kind, codeCooldownSeconds]);
      if (current?.cooling_down || (current?.live && (kind === "reset" || current.retry_pending))) {
        if (current.live && mail.kind === "signup-code" && mail.proofDigest && !current.signup_proof_digest) {
          await c.query("UPDATE multi_account_mail SET signup_proof_digest = $2 WHERE id = $1", [current.id, mail.proofDigest]);
        }
        return current.live ? current.id : null;
      }

      // Reserve both UTC ceilings with the message or roll everything back.
      await c.query("SAVEPOINT multi_mail_budget");
      for (const budget of budgets) {
        if (!await reserve(c, "mail:" + budget.scope, budget.seconds, budget.limit)) {
          await c.query("ROLLBACK TO SAVEPOINT multi_mail_budget");
          return null;
        }
      }
      const id = randomUUID();
      if (mail.kind === "signup-code") {
        let code: string;
        do {
          code = String(randomInt(1_000_000)).padStart(6, "0");
        } while (current?.verification_digest
          && sameDigest(current.verification_digest, verificationDigest(who.id, current.id, code)));
        await c.query(`UPDATE multi_account_mail SET consumed_at = now(), payload = NULL
          WHERE subject = $1 AND kind IN ('verification', 'signup-code') AND consumed_at IS NULL`, [who.id]);
        await c.query(`
          INSERT INTO multi_account_mail (id, subject, kind, payload, verification_digest, expires_at,
            code_issued_at, signup_proof_digest)
          VALUES ($1, $2, 'signup-code', $3, $4, now() + make_interval(mins => $5), now(), $6)
        `, [id, who.id, seal(code, kind, who.id), verificationDigest(who.id, id, code), codeLifetimeMinutes,
          mail.proofDigest ?? current?.signup_proof_digest ?? null]);
      } else {
        await c.query(`
          INSERT INTO multi_account_mail (id, subject, kind, payload, expires_at)
          VALUES ($1, $2, 'reset', $3, now() + make_interval(mins => $4))
        `, [id, who.id, seal(mail.url, kind, who.id), resetLifetimeMinutes]);
      }
      return id;
    });
  }

  async function dispatch(id: string | null) {
    if (!id) return;
    const { rows: [job] } = await db.query<{ subject: string; kind: Kind; payload: Buffer; email: string; attempts: number }>(`
      UPDATE multi_account_mail AS mail
        SET attempts = mail.attempts + 1, available_at = now() + interval '30 seconds'
      FROM "user" AS recipient
      WHERE mail.id = $1 AND mail.subject = recipient.id AND mail.payload IS NOT NULL
        AND mail.kind IN ('signup-code', 'reset')
        AND mail.consumed_at IS NULL AND mail.expires_at > now() AND mail.attempts < 2 AND mail.available_at <= now()
        AND (mail.kind <> 'reset' OR mail.expires_at > now() + interval '1 minute')
        AND recipient."emailVerified" = (mail.kind = 'reset')
      RETURNING mail.subject, mail.kind, mail.payload, recipient.email, mail.attempts
    `, [id]);
    if (!job) return;
    try {
      if (previewCandidateMailbox(job.email) !== job.email) throw new Error("Invalid staged mail recipient");
      const content = unseal(job.payload, job.kind, job.subject);
      await transport({
        from: sender.from, to: [job.email],
        subject: job.kind === "signup-code" ? "Your Africa Career Desk verification code" : "Reset your Africa Career Desk review password",
        text: job.kind === "signup-code"
          ? `Enter this verification code on the Africa Career Desk signup screen:\n\n${content}\n\nThis code expires in ${codeLifetimeMinutes} minutes. If you did not request it, you can ignore this email.`
          : `Reset your password for the protected Africa Career Desk review:\n\n${content}\n\nThis link expires in ${resetLifetimeMinutes} minutes.`,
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

  async function deliverReset(email: string, raw: string) {
    const who = await identity(email);
    const dest = new URL(raw);
    const match = passwordResetPath.exec(dest.pathname);
    if (!who?.emailVerified || dest.origin !== origin || !match) return;
    const url = new URL("/account/start/?mode=reset", origin);
    url.hash = new URLSearchParams({ token: match[1] }).toString();
    await schedule(await queue(who, { kind: "reset", url: url.href }));
  }

  async function confirm(email: string, code: string, password: string, nonce: string | undefined) {
    const who = await identity(email);
    if (!who || who.emailVerified) return "invalid";
    return transaction(db, async c => {
      await lockMail(c, who.id, "signup-code");
      const { rows: [pending] } = await c.query<{ id: string; verification_digest: string; signup_proof_digest: string | null }>(`
        SELECT id, verification_digest, signup_proof_digest FROM multi_account_mail
        WHERE subject = $1 AND kind = 'signup-code' AND consumed_at IS NULL
          AND expires_at > now() AND code_attempts < $2
        ORDER BY code_issued_at DESC LIMIT 1 FOR UPDATE
      `, [who.id, codeAttemptLimit]);
      if (!pending) return "invalid";
      if (!sameDigest(pending.verification_digest, verificationDigest(who.id, pending.id, code))) {
        await c.query(`
          UPDATE multi_account_mail SET code_attempts = code_attempts + 1,
            consumed_at = CASE WHEN code_attempts + 1 >= $2 THEN now() ELSE consumed_at END,
            payload = CASE WHEN code_attempts + 1 >= $2 THEN NULL ELSE payload END
          WHERE id = $1
        `, [pending.id, codeAttemptLimit]);
        return "invalid";
      }

      if (password.length < CANDIDATE_PASSWORD_MIN_LENGTH
        || password.length > CANDIDATE_PASSWORD_MAX_LENGTH) return "password-required";
      const { rows: [credential] } = await c.query<{ id: string; password: string | null }>(`
        SELECT id, password FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential' FOR UPDATE
      `, [who.id]);
      if (!credential?.password) throw new Error("Missing pending credential");
      const originalBrowser = nonce && pending.signup_proof_digest
        && sameDigest(pending.signup_proof_digest, proofDigest(who.id, nonce));
      // Keep the original credential only with both proofs. OTP holders can
      // finish a retry or another-device signup with their own chosen password.
      const keepPassword = originalBrowser && await verifyPassword({ hash: credential.password, password });
      const passwordHash = keepPassword ? null : await hashPassword(password);
      // Recheck expiry after password hashing and commit the challenge, credential and identity together.
      const claimed = await c.query(`
        UPDATE multi_account_mail SET consumed_at = now(), payload = NULL, signup_proof_digest = NULL
        WHERE id = $1 AND expires_at > statement_timestamp() RETURNING id
      `, [pending.id]);
      if (!claimed.rowCount) return "invalid";
      const updated = await c.query(`
        UPDATE "user" SET "emailVerified" = true, "updatedAt" = now()
        WHERE id = $1 AND NOT "emailVerified" RETURNING id
      `, [who.id]);
      if (!updated.rowCount) return "invalid";
      if (passwordHash !== null) {
        await c.query('UPDATE "account" SET password = $2, "updatedAt" = now() WHERE id = $1',
          [credential.id, passwordHash]);
        await c.query('DELETE FROM "session" WHERE "userId" = $1', [who.id]);
      }
      return "verified";
    });
  }

  const readProof = (headers: Headers) => {
    const value = headers.get("cookie")?.split(/;\s*/).find(cookie => cookie.startsWith(signupProofCookie + "="))
      ?.slice(signupProofCookie.length + 1);
    return value && tokenPattern.test(value) ? value : undefined;
  };
  const proofCookie = (nonce: string, maxAge: number) =>
    `${signupProofCookie}=${nonce}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;

  async function startVerifiedSession(auth: AuthHandler, headers: Headers, email: string, password: string) {
    const responseHeaders = new Headers({ "set-cookie": proofCookie("", 0) });
    let authenticated = false;
    try {
      const result = await auth(new URL("/v1/auth/sign-in/email", origin), "POST", headers, { email, password });
      const cookies = result.headers.getSetCookie();
      authenticated = result.ok && cookies.some(value => /^__Secure-acd_candidate\.session_token=[^;\s]+/.test(value));
      if (authenticated) {
        for (const cookie of cookies) responseHeaders.append("set-cookie", cookie);
      }
    } catch {
      // The credential and OTP transaction already committed. A normal sign-in can be retried.
    }
    return Response.json({ status: true, authenticated }, { headers: responseHeaders });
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
    const usesToken = operation === "reset-password";
    const session = sessionOperation && headers.get("cookie")?.split("; ").find(value =>
      value.startsWith("__Secure-acd_candidate.session_token="));
    if (sessionOperation && !session) return reply(401, "UNAUTHENTICATED");
    const identifier = sessionOperation ? session : usesToken ? body?.token : previewCandidateMailbox(body?.email);
    if (typeof identifier !== "string" || (usesToken && !/^[a-zA-Z0-9_-]{1,128}$/.test(identifier))) {
      return reply(400, usesToken ? "INVALID_TOKEN" : operation === "verify-email" ? "INVALID_CODE" : "INVALID_EMAIL");
    }
    if (!await permitted(operation, client, identifier)) {
      return reply(429, "RATE_LIMITED", { "retry-after": String(attempts[operation].seconds) });
    }

    if (operation === "verify-email") {
      if (typeof body?.code !== "string" || !signupCodePattern.test(body.code)) return reply(400, "INVALID_CODE");
      const password = typeof body.newPassword === "string" ? body.newPassword : "";
      const result = await confirm(identifier, body.code, password, readProof(headers));
      if (result === "password-required") return reply(409, "SIGNUP_PASSWORD_REQUIRED");
      if (result !== "verified") return reply(400, "INVALID_CODE");
      return startVerifiedSession(auth, headers, identifier, password);
    }
    if (operation === "resend-signup-code") {
      const who = await identity(identifier);
      if (who && !who.emailVerified) await schedule(await queue(who, { kind: "signup-code" }));
      return accepted();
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
    return input.exclusiveSignup(digest("signup-lock", identifier), async () => {
      const created = await auth(url, method, headers, { ...payload, callbackURL: "/account/start/" });
      if (!created.ok) return created;
      const data = await created.json() as { user?: { id?: unknown } };
      const who = await identity(identifier);
      // Better Auth generates a decoy ID for duplicates. A retry must never
      // provision proof for the password stored by an earlier signup.
      const createdHere = who && who.id === data.user?.id;
      const nonce = (!createdHere && readProof(headers)) || randomBytes(32).toString("base64url");
      if (who && !who.emailVerified) {
        await schedule(await queue(who, { kind: "signup-code", proofDigest: createdHere ? proofDigest(who.id, nonce) : undefined }));
      }
      return accepted({ "set-cookie": proofCookie(nonce, proofLifetimeMinutes * 60) });
    });
  }

  return { handle, deliverReset };
}
