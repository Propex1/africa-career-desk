import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import type { Pool, PoolClient } from "pg";
import { CANDIDATE_PASSWORD_MAX_LENGTH, CANDIDATE_PASSWORD_MIN_LENGTH } from "../../../src/lib/candidate-password.ts";
import { transaction } from "./postgres-transaction.ts";
import { previewCandidateMailbox, type PreviewMailSender, type TransactionalMailTransport } from "./preview-owner-mail.ts";
import { previewEmailChange } from "./preview-email-change.ts";

export const signupProofCookie = "__Host-acd-signup-proof";
export const resetGrantCookie = "__Host-acd-reset-grant";
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const signupCodePattern = /^[0-9]{6}$/;
const codeLifetimeMinutes = 10;
const codeCooldownSeconds = 60;
const codeAttemptLimit = 5;
const proofLifetimeMinutes = 15;
const resetGrantLifetimeSeconds = 300;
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
  "verify-password-reset-code": { seconds: 600, client: 25, account: 10 },
  "reset-password": { seconds: 300, client: 30, account: 6 },
  "change-password": { seconds: 300, client: 20, account: 6 },
  "delete-user": { seconds: 300, client: 15, account: 4 },
  "email-change": { seconds: 900, client: 60, account: 35 },
} as const;

type Operation = keyof typeof attempts;
type Mail = { kind: "signup-code"; proofDigest?: string } | { kind: "reset-code" | "password-changed" };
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
  identityKey: Buffer;
  securityContact?: string;
  exclusiveSignup<T>(key: string, run: () => Promise<T>): Promise<T>;
  exclusiveChange<T>(subject: string, loginKey: string, run: () => Promise<T>): Promise<T>;
  defer?: (send: () => Promise<void>) => void;
}) {
  const { db, secret, origin, sender, transport } = input;
  function digest(scope: string, value: string) {
    return createHmac("sha256", secret).update(scope).update("\0").update(value).digest("base64url");
  }
  const verificationDigest = (subject: string, id: string, code: string, kind: "signup-code" | "reset-code" = "signup-code") =>
    digest(kind, `${subject}\0${id}\0${code}`);
  const grantDigest = (subject: string, id: string, nonce: string, credential: string) =>
    digest("reset-grant", `${subject}\0${id}\0${nonce}\0${credential}`);
  const proofDigest = (subject: string, nonce: string) => digest("signup-proof-v2", `${subject}\0${nonce}`);
  const encryptionKey = createHmac("sha256", secret).update("acd-staging-mail-outbox-v1").digest();
  function seal(url: string, kind: Kind | "email-changed" | "email-change-address", subject: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", encryptionKey, nonce);
    cipher.setAAD(Buffer.from(`${kind}\0${subject}`));
    const ciphertext = Buffer.concat([cipher.update(url, "utf8"), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
  }
  function unseal(payload: Buffer, kind: Kind | "email-changed" | "email-change-address", subject: string) {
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

  async function permitted(operation: Operation, client: string, subject: string, passwordAttempt = false) {
    const { seconds, client: clientMax, account } = attempts[operation];
    return transaction(db, async c => {
      await c.query("SET LOCAL lock_timeout = '3s'");
      await c.query(`DELETE FROM multi_account_budget WHERE ctid IN (
        SELECT ctid FROM multi_account_budget WHERE expires_at <= now() ORDER BY expires_at LIMIT 50 FOR UPDATE SKIP LOCKED
      )`);
      if (!await reserve(c, digest(operation + ":client", client), seconds, clientMax)) return false;
      if (!await reserve(c, digest(operation + ":account", subject), seconds, account)) return false;
      if (passwordAttempt && !await reserve(c, digest("email-change:password", subject), seconds, 5)) return false;
      return operation !== "sign-up/email" || reserve(c, "signup:day", 86_400, 40);
    });
  }

  async function reserveMail(c: PoolClient) {
    await c.query("SAVEPOINT multi_mail_budget");
    for (const budget of budgets) {
      if (!await reserve(c, "mail:" + budget.scope, budget.seconds, budget.limit)) {
        await c.query("ROLLBACK TO SAVEPOINT multi_mail_budget");
        await c.query("RELEASE SAVEPOINT multi_mail_budget");
        return false;
      }
    }
    await c.query("RELEASE SAVEPOINT multi_mail_budget");
    return true;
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
          AND (reset_grant_expires_at IS NULL OR reset_grant_expires_at <= now())
          AND (code_issued_at IS NULL OR code_issued_at <= now() - make_interval(mins => $1))
        ORDER BY expires_at LIMIT 25 FOR UPDATE SKIP LOCKED
      )`, [proofLifetimeMinutes]);
      const eligible = await c.query('SELECT id FROM "user" WHERE id = $1 AND "emailVerified" = $2 AND email = $3',
        [who.id, kind !== "signup-code", who.email]);
      if (!eligible.rowCount) return null;

      const { rows: [current] } = await c.query<{
        id: string; verification_digest: string | null; signup_proof_digest: string | null;
        live: boolean; cooling_down: boolean | null; retry_pending: boolean;
      }>(`
        SELECT id, verification_digest, signup_proof_digest,
          expires_at > now() AND consumed_at IS NULL AS live,
          code_issued_at > now() - make_interval(secs => $3) AS cooling_down,
          payload IS NOT NULL AND attempts = 1 AS retry_pending
        FROM multi_account_mail WHERE subject = $1 AND kind = $2 AND code_issued_at IS NOT NULL
        ORDER BY code_issued_at DESC, expires_at DESC LIMIT 1
      `, [who.id, kind, codeCooldownSeconds]);
      if (current?.cooling_down || (current?.live && current.retry_pending)) {
        if (current.live && mail.kind === "signup-code" && mail.proofDigest && !current.signup_proof_digest) {
          await c.query("UPDATE multi_account_mail SET signup_proof_digest = $2 WHERE id = $1", [current.id, mail.proofDigest]);
        }
        return current.live ? current.id : null;
      }

      // Reserve both UTC ceilings with the message or roll everything back.
      if (!await reserveMail(c)) return null;
      const id = randomUUID();
      if (mail.kind !== "password-changed") {
        let code: string;
        do {
          code = String(randomInt(1_000_000)).padStart(6, "0");
        } while (current?.verification_digest
          && sameDigest(current.verification_digest, verificationDigest(who.id, current.id, code, mail.kind)));
        const earlierKinds = kind === "signup-code" ? ["verification", "signup-code"] : ["reset", "reset-code"];
        await c.query(`UPDATE multi_account_mail
          SET consumed_at = coalesce(consumed_at, now()), payload = NULL,
            reset_grant_digest = NULL, reset_grant_expires_at = NULL
          WHERE subject = $1 AND kind = ANY($2::text[]) AND (consumed_at IS NULL OR reset_grant_digest IS NOT NULL)`,
        [who.id, earlierKinds]);
        await c.query(`
          INSERT INTO multi_account_mail (id, subject, kind, payload, verification_digest, expires_at,
            code_issued_at, signup_proof_digest)
          VALUES ($1, $2, $3, $4, $5, now() + make_interval(mins => $6), now(), $7)
        `, [id, who.id, kind, seal(code, kind, who.id), verificationDigest(who.id, id, code, mail.kind), codeLifetimeMinutes,
          mail.kind === "signup-code" ? mail.proofDigest ?? current?.signup_proof_digest ?? null : null]);
      } else {
        await c.query(`
          INSERT INTO multi_account_mail (id, subject, kind, payload, expires_at)
          VALUES ($1, $2, 'password-changed', $3, now() + interval '15 minutes')
        `, [id, who.id, seal("", kind, who.id)]);
      }
      return id;
    });
  }

  async function dispatch(id: string | null) {
    if (!id) return;
    const { rows: [job] } = await db.query<{ subject: string; kind: Kind | "email-changed"; payload: Buffer; email: string; attempts: number }>(`
      UPDATE multi_account_mail AS mail
        SET attempts = mail.attempts + 1, available_at = now() +
          CASE WHEN mail.kind = 'email-changed' THEN interval '2 seconds' ELSE interval '30 seconds' END
      FROM "user" AS recipient
      WHERE mail.id = $1 AND mail.subject = recipient.id AND mail.payload IS NOT NULL
        AND mail.kind IN ('signup-code', 'reset-code', 'password-changed', 'email-changed')
        AND mail.consumed_at IS NULL AND mail.expires_at > now() AND mail.attempts < 2 AND mail.available_at <= now()
        AND recipient."emailVerified" = (mail.kind <> 'signup-code')
      RETURNING mail.subject, mail.kind, mail.payload, recipient.email, mail.attempts
    `, [id]);
    if (!job) return;
    try {
      const content = unseal(job.payload, job.kind, job.subject);
      const recipient = job.kind === "email-changed" ? content : job.email;
      if (previewCandidateMailbox(recipient) !== recipient) throw new Error("Invalid staged mail recipient");
      await transport({
        from: sender.from, to: [recipient],
        subject: job.kind === "signup-code" ? "Your Africa Career Desk verification code"
          : job.kind === "reset-code" ? "Your Africa Career Desk password recovery code"
          : job.kind === "email-changed" ? "Your Africa Career Desk sign-in email changed" : "Your Africa Career Desk password changed",
        text: job.kind === "signup-code"
          ? `Enter this verification code on the Africa Career Desk signup screen:\n\n${content}\n\nThis code expires in ${codeLifetimeMinutes} minutes. If you did not request it, you can ignore this email.`
          : job.kind === "reset-code"
            ? `Enter this code on the Africa Career Desk password recovery screen:\n\n${content}\n\nThis code expires in ${codeLifetimeMinutes} minutes. If you did not request it, you can ignore this email.`
            : job.kind === "email-changed"
              ? `Your Africa Career Desk sign-in email changed and existing sessions were signed out. If you did not make this change, report it immediately to ${input.securityContact}. Include the date you received this notice. Never send your password or any verification code.`
              : "Your Africa Career Desk password was changed. If you did not make this change, use password recovery from the Africa Career Desk sign-in screen.",
        idempotencyKey: `acd-multi-review/${digest("mail-id", id)}`,
      });
    } catch {
      console.warn("STAGING_AUTH_MAIL_DELIVERY_FAILED", job.kind, job.attempts === 2 ? "exhausted" : "retryable");
      if (job.attempts === 2) {
        await db.query("UPDATE multi_account_mail SET payload = NULL WHERE id = $1", [id]);
      }
      return job.kind === "email-changed" && job.attempts === 1;
    }
    await db.query("UPDATE multi_account_mail SET sent_at = now(), payload = NULL WHERE id = $1", [id]);
  }

  async function schedule(id: string | null) {
    if (!id) return;
    if (input.defer) {
      input.defer(async () => {
        await dispatch(id).catch(() => { console.error("STAGING_AUTH_MAIL_DISPATCH_FAILED"); });
      });
    } else {
      await dispatch(id);
    }
  }

  async function scheduleChangeNotice(id: string) {
    const send = async () => {
      if (await dispatch(id)) {
        await delay(2100);
        await dispatch(id);
      }
    };
    if (input.defer) input.defer(() => send().catch(() => console.error("STAGING_EMAIL_CHANGE_NOTICE_FAILED")));
    else await send();
  }

  async function sendForVerifiedIdentity(email: string, kind: "reset-code" | "password-changed") {
    const send = async () => {
      const who = await identity(email);
      if (who?.emailVerified) await dispatch(await queue(who, { kind }));
    };
    if (input.defer) input.defer(() => send().catch(() => { console.error("STAGING_AUTH_MAIL_DISPATCH_FAILED"); }));
    else await send();
  }

  async function checkedCode(c: PoolClient, subject: string, kind: "signup-code" | "reset-code", code: string) {
    const { rows: [pending] } = await c.query<{ id: string; verification_digest: string; signup_proof_digest: string | null }>(`
        SELECT id, verification_digest, signup_proof_digest FROM multi_account_mail
        WHERE subject = $1 AND kind = $2 AND consumed_at IS NULL
          AND expires_at > statement_timestamp() AND code_attempts < $3
        ORDER BY code_issued_at DESC LIMIT 1 FOR UPDATE
    `, [subject, kind, codeAttemptLimit]);
    if (!pending) return;
    if (sameDigest(pending.verification_digest, verificationDigest(subject, pending.id, code, kind))) return pending;
    await c.query(`
      UPDATE multi_account_mail SET code_attempts = code_attempts + 1,
        consumed_at = CASE WHEN code_attempts + 1 >= $2 THEN now() ELSE consumed_at END,
        payload = CASE WHEN code_attempts + 1 >= $2 THEN NULL ELSE payload END
      WHERE id = $1
    `, [pending.id, codeAttemptLimit]);
  }

  async function confirm(email: string, code: string, password: string, nonce: string | undefined) {
    const who = await identity(email);
    if (!who || who.emailVerified) return "invalid";
    return transaction(db, async c => {
      await lockMail(c, who.id, "signup-code");
      const pending = await checkedCode(c, who.id, "signup-code", code);
      if (!pending) return "invalid";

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

  const readCookie = (headers: Headers, name: string) => headers.get("cookie")?.split(/;\s*/)
    .find(cookie => cookie.startsWith(name + "="))?.slice(name.length + 1);
  const readProof = (headers: Headers) => {
    const value = readCookie(headers, signupProofCookie);
    return value && tokenPattern.test(value) ? value : undefined;
  };
  const recoveryCookie = (value: string, maxAge: number) =>
    `${resetGrantCookie}=${value}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
  const proofCookie = (nonce: string, maxAge: number) =>
    `${signupProofCookie}=${nonce}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;

  async function issueRecoveryGrant(email: string, code: string) {
    const who = await identity(email);
    if (!who?.emailVerified) return reply(400, "INVALID_CODE");
    return transaction(db, async c => {
      await lockMail(c, who.id, "reset-code");
      const unchanged = await c.query('SELECT id FROM "user" WHERE id=$1 AND email=$2 AND "emailVerified"', [who.id, email]);
      if (!unchanged.rowCount) return reply(400, "INVALID_CODE");
      const pending = await checkedCode(c, who.id, "reset-code", code);
      if (!pending) return reply(400, "INVALID_CODE");
      const { rows: [credential] } = await c.query<{ password: string }>(`
        SELECT password FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential' FOR SHARE
      `, [who.id]);
      if (!credential?.password) return reply(400, "INVALID_CODE");
      const nonce = randomBytes(32).toString("base64url");
      const claimed = await c.query(`
        UPDATE multi_account_mail SET consumed_at = now(), payload = NULL, reset_grant_digest = $2,
          reset_grant_expires_at = statement_timestamp() + make_interval(secs => $3)
        WHERE id = $1 AND expires_at > statement_timestamp() RETURNING id
      `, [pending.id, grantDigest(who.id, pending.id, nonce, credential.password), resetGrantLifetimeSeconds]);
      return claimed.rowCount === 1
        ? accepted({ "set-cookie": recoveryCookie(pending.id + "." + nonce, resetGrantLifetimeSeconds) })
        : reply(400, "INVALID_CODE");
    });
  }

  const exclusiveCredential = <T>(email: string, run: () => Promise<T>) =>
    input.exclusiveSignup(digest("signup-lock", email), run);

  async function resetCredential(headers: Headers, client: string, body?: Record<string, unknown>) {
    const invalid = () => reply(400, "INVALID_RESET_GRANT", { "set-cookie": recoveryCookie("", 0) });
    const grant = /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.([A-Za-z0-9_-]{43})$/.exec(readCookie(headers, resetGrantCookie) ?? "");
    const subject = grant && (await db.query<Identity>(`
      SELECT u.id, u.email, u."emailVerified" FROM multi_account_mail m JOIN "user" u ON u.id = m.subject
      WHERE m.id = $1 AND m.kind = 'reset-code'
    `, [grant[1]])).rows[0];
    if (!await permitted("reset-password", client, subject ? subject.id : "invalid-grant")) {
      return reply(429, "RATE_LIMITED", { "retry-after": String(attempts["reset-password"].seconds) });
    }
    if (!grant || !subject?.emailVerified) return invalid();
    if (!body || Object.keys(body).some(key => key !== "newPassword" && key !== "confirmPassword")) return invalid();
    const [, id, nonce] = grant;
    const password = body.newPassword;
    if (typeof password !== "string" || password.length < CANDIDATE_PASSWORD_MIN_LENGTH
      || password.length > CANDIDATE_PASSWORD_MAX_LENGTH) return reply(400, "INVALID_PASSWORD");
    if (password !== body?.confirmPassword) return reply(400, "PASSWORD_MISMATCH");
    const updated = await exclusiveCredential(subject.email, () => transaction(db, async c => {
      await lockMail(c, subject.id, "reset-code");
      const { rows: [pending] } = await c.query<{ reset_grant_digest: string }>(`
        SELECT reset_grant_digest FROM multi_account_mail
        WHERE id = $1 AND subject = $2 AND kind = 'reset-code'
          AND reset_grant_expires_at > statement_timestamp() FOR UPDATE
      `, [id, subject.id]);
      if (!pending) return false;
      const { rows: [credential] } = await c.query<{ password: string | null }>(`
        SELECT password FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential' FOR UPDATE
      `, [subject.id]);
      if (!credential?.password || !sameDigest(pending.reset_grant_digest, grantDigest(subject.id, id, nonce, credential.password))) return false;
      const passwordHash = await hashPassword(password);
      const claimed = await c.query(`
        UPDATE multi_account_mail SET reset_grant_digest = NULL, reset_grant_expires_at = NULL
        WHERE id = $1 AND reset_grant_expires_at > statement_timestamp() RETURNING id
      `, [id]);
      if (!claimed.rowCount) return false;
      const change = await c.query(`
        UPDATE "account" SET password = $2, "updatedAt" = now()
        WHERE "userId" = $1 AND "providerId" = 'credential' RETURNING id
      `, [subject.id, passwordHash]);
      if (change.rowCount !== 1) throw new Error("Missing recovery credential");
      await c.query('DELETE FROM "session" WHERE "userId" = $1', [subject.id]);
      await invalidateRecovery(c, subject.id);
      return true;
    }));
    if (!updated) return invalid();
    await sendForVerifiedIdentity(subject.email, "password-changed").catch(() => { console.error("STAGING_AUTH_MAIL_DISPATCH_FAILED"); });
    return accepted({ "set-cookie": recoveryCookie("", 0) });
  }

  async function invalidateRecovery(c: PoolClient, subject: string, addressChanged = false) {
    if (addressChanged) {
      await c.query("DELETE FROM multi_account_mail WHERE subject=$1 AND kind IN ('reset','reset-code')", [subject]);
    } else {
      await c.query(`UPDATE multi_account_mail SET consumed_at = coalesce(consumed_at, now()), payload = NULL,
        reset_grant_digest = NULL, reset_grant_expires_at = NULL
        WHERE subject = $1 AND kind IN ('reset', 'reset-code') AND (consumed_at IS NULL OR reset_grant_digest IS NOT NULL)`, [subject]);
    }
    await c.query(`DELETE FROM "verification" WHERE value = $1 AND identifier LIKE 'reset-password:%'`, [subject]);
  }

  async function startVerifiedSession(auth: AuthHandler, headers: Headers, email: string, password: string) {
    const responseHeaders = new Headers({ "set-cookie": proofCookie("", 0) });
    let authenticated = false;
    try {
      const result = await auth(new URL("/v1/auth/sign-in/email", origin), "POST", headers, { email, password, rememberMe: false });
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
    if (operation === "email-change") {
      if (!input.securityContact) return reply(404, "NOT_FOUND");
      return emailChange(auth)(headers, client, body);
    }
    if (operation === "reset-password") return resetCredential(headers, client, body);
    const sessionOperation = operation === "change-password" || operation === "delete-user";
    const session = sessionOperation && headers.get("cookie")?.split("; ").find(value =>
      value.startsWith("__Secure-acd_candidate.session_token="));
    if (sessionOperation && !session) return reply(401, "UNAUTHENTICATED");
    const identifier = sessionOperation ? session : previewCandidateMailbox(body?.email);
    if (typeof identifier !== "string") {
      if (operation === "sign-in/email") return reply(401, "INVALID_CREDENTIALS");
      if (operation === "verify-email" || operation === "verify-password-reset-code") return reply(400, "INVALID_CODE");
      return reply(400, "INVALID_EMAIL");
    }
    if (!await permitted(operation, client, identifier)) {
      return reply(429, "RATE_LIMITED", { "retry-after": String(attempts[operation].seconds) });
    }

    if (operation === "verify-email") {
      if (typeof body?.code !== "string" || !signupCodePattern.test(body.code)) return reply(400, "INVALID_CODE");
      const password = typeof body.newPassword === "string" ? body.newPassword : "";
      const code = body.code;
      return exclusiveCredential(identifier, async () => {
        const result = await confirm(identifier, code, password, readProof(headers));
        if (result === "password-required") return reply(409, "SIGNUP_PASSWORD_REQUIRED");
        if (result !== "verified") return reply(400, "INVALID_CODE");
        return startVerifiedSession(auth, headers, identifier, password);
      });
    }
    if (operation === "verify-password-reset-code") {
      if (typeof body?.code !== "string" || !signupCodePattern.test(body.code)) return reply(400, "INVALID_CODE");
      return issueRecoveryGrant(identifier, body.code);
    }
    if (operation === "resend-signup-code") {
      const who = await identity(identifier);
      if (who && !who.emailVerified) await schedule(await queue(who, { kind: "signup-code" }));
      return accepted();
    }
    if (operation === "delete-user") return auth(url, method, headers, body);
    if (operation === "change-password") {
      const current = await auth(new URL("/v1/auth/get-session", origin), "GET", headers);
      const data = current.ok ? await current.json() as { user?: { id?: string; email?: string; emailVerified?: boolean } } | null : null;
      const email = previewCandidateMailbox(data?.user?.email);
      const subject = data?.user?.id;
      if (!email || !subject || data.user?.emailVerified !== true) return reply(401, "UNAUTHENTICATED");
      const result = await exclusiveCredential(email, async () => {
        const changed = await auth(url, method, headers, body);
        if (changed.ok) {
          await transaction(db, async c => {
            await lockMail(c, subject, "reset-code");
            await invalidateRecovery(c, subject);
            if (input.securityContact) await c.query("DELETE FROM email_change WHERE subject=$1", [subject]);
          }).catch(() => { console.error("STAGING_AUTH_RECOVERY_INVALIDATION_FAILED"); });
        }
        return changed;
      });
      if (result.ok) await sendForVerifiedIdentity(email, "password-changed").catch(() => { console.error("STAGING_AUTH_MAIL_DISPATCH_FAILED"); });
      return result;
    }
    if (operation === "request-password-reset") {
      await sendForVerifiedIdentity(identifier, "reset-code");
      return accepted();
    }
    if (operation === "sign-in/email") {
      return exclusiveCredential(identifier, async () => {
        const result = await auth(url, method, headers, { ...body, email: identifier, rememberMe: body?.rememberMe === true });
        if (result.ok && input.securityContact) {
          const { rows } = await db.query<{ id: string }>(`
            SELECT m.id FROM multi_account_mail m JOIN "user" u ON m.subject=u.id
            WHERE u.email=$1 AND m.kind='email-changed' AND m.payload IS NOT NULL
              AND m.expires_at > statement_timestamp() AND m.available_at <= statement_timestamp() AND m.attempts < 2
            ORDER BY m.expires_at LIMIT 2
          `, [identifier]).catch(() => ({ rows: [] }));
          for (const { id } of rows) await scheduleChangeNotice(id).catch(() => console.error("STAGING_EMAIL_CHANGE_NOTICE_FAILED"));
        }
        return result.status === 401 || result.status === 403 ? reply(401, "INVALID_CREDENTIALS") : result;
      });
    }
    return exclusiveCredential(identifier, async () => {
      const payload = { ...body, email: identifier };
      const created = await auth(url, method, headers, { ...payload, callbackURL: "/account/start/" });
      if (!created.ok) return created;
      const data = await created.json() as { user?: { id?: unknown } };
      const who = await identity(identifier);
      if (who?.emailVerified) return reply(409, "ACCOUNT_EXISTS");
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

  function emailChange(auth: AuthHandler) {
    return previewEmailChange({
      db, digest, reserveMail,
      sealAddress: (address, subject) => seal(address, "email-change-address", subject),
      openAddress: (address, subject) => unseal(address, "email-change-address", subject),
      exclusive: (session, run) => input.exclusiveChange(session.subject, digest("signup-lock", session.email), run),
      async readSession(headers) {
        const result = await auth(new URL("/v1/auth/get-session", origin), "GET", headers);
        if (!result.ok) return null;
        const data = await result.json();
        const email = previewCandidateMailbox(data?.user?.email);
        if (!email || data.user.emailVerified !== true || typeof data.user.id !== "string"
          || typeof data.session?.id !== "string") return null;
        return { subject: data.user.id, email, id: data.session.id };
      },
      permit: (client, subject, password) => permitted("email-change", client, subject, password),
      lockRecovery: (c, subject) => lockMail(c, subject, "reset-code"),
      async complete(c, session, proposed, authenticatedAt) {
        const updated = await c.query(`
          UPDATE "user" SET email=$2, "updatedAt"=statement_timestamp()
          WHERE id=$1 AND "emailVerified" AND email=$3 RETURNING id
        `, [session.subject, proposed, session.email]);
        if (updated.rowCount !== 1) throw new Error("Candidate identity changed");
        const key = createHmac("sha256", input.identityKey)
          .update(JSON.stringify(["acd-protected-preview-multi", session.subject])).digest("hex");
        const { rows: [result] } = await c.query<{ synced: boolean }>(
          "SELECT sync_changed_candidate_email($1,$2,$3) AS synced", [session.subject, key, authenticatedAt],
        );
        if (!result.synced) throw new Error("Candidate contact update failed");
        await invalidateRecovery(c, session.subject, true);
        await c.query('DELETE FROM "session" WHERE "userId"=$1', [session.subject]);
      },
      async reserveNotification(c, subject, address) {
        const id = randomUUID();
        await c.query(`
          INSERT INTO multi_account_mail (id,subject,kind,payload,expires_at)
          VALUES($1,$2,'email-changed',$3,statement_timestamp()+interval '24 hours')
        `, [id, subject, seal(address, "email-changed", subject)]);
        return id;
      },
      async sendCode(id, phase, address, code) {
        const previous = phase === "current";
        await transport({
          from: sender.from, to: [address],
          subject: previous ? "Confirm your Africa Career Desk email change" : "Verify your new Africa Career Desk email address",
          text: `Enter this code in Account Settings to ${previous ? "confirm access to your current email" : "verify your new email"}:\n\n${code}\n\nThis code expires in 10 minutes. If you did not request this change, do not share the code.`,
          idempotencyKey: `acd-multi-review/${digest("email-change-mail", id)}`,
        });
      },
      scheduleNotification: scheduleChangeNotice,
    });
  }

  return { handle };
}
