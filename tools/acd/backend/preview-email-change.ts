import { randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { verifyPassword } from "better-auth/crypto";
import type { Pool, PoolClient } from "pg";
import { CANDIDATE_PASSWORD_MAX_LENGTH } from "../../../src/lib/candidate-password.ts";
import { transaction } from "./postgres-transaction.ts";
import { previewCandidateMailbox } from "./preview-owner-mail.ts";

const lifetimeMinutes = 30;
const codeMinutes = 10;
const resendSeconds = 60;
const attemptLimit = 5;
const sessionCookie = "__Secure-acd_candidate.session_token";
type Phase = "current" | "new";
type Session = { subject: string; email: string; id: string };
type Change = {
  id: string;
  session_id: string;
  current_address_digest: string;
  proposed_address: Buffer;
  credential_digest: string;
  phase: Phase;
  issued_codes: string[];
  attempts: number;
  expired: boolean;
  code_expired: boolean;
  resend_after: number;
};
type Event = "started" | "current-confirmed" | "completed" | "cancelled" | "attempt-limit";
const error = (status: number, code: string) => Response.json({ code }, { status });
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const idle = () => Response.json({ phase: "start" });
const state = (change: Change) => ({
  phase: change.phase, resendAfter: change.resend_after,
  codeExpired: change.code_expired, attemptsRemaining: attemptLimit - change.attempts,
});

export function previewEmailChange(input: {
  db: Pool;
  digest: (purpose: string, value: string) => string;
  sealAddress: (address: string, subject: string) => Buffer;
  openAddress: (payload: Buffer, subject: string) => string;
  exclusive<T>(session: Session, work: () => Promise<T>): Promise<T>;
  readSession: (headers: Headers) => Promise<Session | null>;
  permit: (client: string, subject: string, verifyPassword: boolean) => Promise<boolean>;
  reserveMail: (client: PoolClient) => Promise<boolean>;
  reserveNotification: (client: PoolClient, subject: string, address: string) => Promise<string>;
  sendCode: (id: string, phase: Phase, address: string, code: string) => Promise<void>;
  scheduleNotification: (id: string) => Promise<void>;
  lockRecovery: (client: PoolClient, subject: string) => Promise<void>;
  complete: (client: PoolClient, session: Session, address: string, authenticatedAt: Date) => Promise<void>;
}) {
  const { db, digest } = input;
  const credentialDigest = (subject: string, hash: string) => digest("email-change-credential", subject + "\0" + hash);
  const currentDigest = (subject: string, email: string) => digest("email-change-current", subject + "\0" + email);
  const codeDigest = (session: Session, id: string, phase: Phase, proposed: string, code: string) =>
    digest("email-change-code:" + phase, [session.subject, session.id, id, session.email, proposed, code].join("\0"));

  async function audit(c: PoolClient, subject: string, event: Event) {
    await c.query("INSERT INTO email_change_audit(subject_digest, event) VALUES($1, $2)",
      [digest("email-change-audit", subject), event]);
  }

  async function pending(c: PoolClient, subject: string): Promise<Change | undefined> {
    return (await c.query<Change>(`
      SELECT *, expires_at <= statement_timestamp() AS expired,
        code_expires_at <= statement_timestamp() AS code_expired,
        greatest(0, ceil(extract(epoch FROM (code_issued_at + make_interval(secs => $2) - statement_timestamp()))))::int AS resend_after
      FROM email_change WHERE subject = $1 FOR UPDATE
    `, [subject, resendSeconds])).rows[0];
  }

  async function process(session: Session, action: string, body: Record<string, unknown>) {
    return input.exclusive(session, () => transaction(db, async c => {
      await c.query("SET LOCAL lock_timeout = '3s'");
      if (action === "confirm") await input.lockRecovery(c, session.subject);
      const { rows: [verified] } = await c.query<{ password: string; authenticated_at: Date }>(`
        SELECT a.password, s."createdAt" AS authenticated_at FROM "session" s
        JOIN "user" u ON u.id = s."userId" JOIN "account" a ON a."userId" = u.id
        WHERE s.id = $1 AND u.id = $2 AND u.email = $3 AND u."emailVerified"
          AND s."expiresAt" > statement_timestamp() AND a."providerId" = 'credential'
        FOR UPDATE OF s, u, a
      `, [session.id, session.subject, session.email]);
      if (!verified?.password) return { response: error(401, "UNAUTHENTICATED") };
      const credential = credentialDigest(session.subject, verified.password);
      const current = currentDigest(session.subject, session.email);
      let change = await pending(c, session.subject);
      if (change && (change.expired || !same(change.current_address_digest, current) || !same(change.credential_digest, credential))) {
        await c.query("DELETE FROM email_change WHERE subject=$1", [session.subject]);
        change = undefined;
      }
      const owned = change && change.session_id === session.id ? change : undefined;
      if (action === "status") return { response: owned ? Response.json(state(owned)) : idle() };
      if (action === "cancel") {
        if (owned) {
          await c.query("DELETE FROM email_change WHERE subject=$1", [session.subject]);
          await audit(c, session.subject, "cancelled");
        }
        return { response: idle() };
      }

      let proposed: string;
      if (action === "start") {
        const newEmail = previewCandidateMailbox(body.newEmail);
        if (!newEmail) return { response: error(400, "INVALID_EMAIL") };
        if (newEmail === session.email) return { response: error(400, "SAME_EMAIL") };
        if (typeof body.password !== "string" || !body.password || body.password.length > CANDIDATE_PASSWORD_MAX_LENGTH
          || !await verifyPassword({ hash: verified.password, password: body.password })) {
          return { response: error(400, "INVALID_PASSWORD") };
        }
        if (change) return { response: error(409, "CHANGE_IN_PROGRESS") };
        proposed = newEmail;
      } else {
        if (!owned) return { response: error(409, "CHANGE_EXPIRED") };
        if (body.phase !== owned.phase) return { response: error(409, "CHANGE_UPDATED") };
        if (owned.attempts >= attemptLimit) return { response: error(400, "CODE_ATTEMPT_LIMIT") };
        const address = input.openAddress(owned.proposed_address, session.subject);
        if (previewCandidateMailbox(address) !== address) throw new Error("Invalid staged address");
        proposed = address;
      }
      const id = owned?.id ?? randomUUID();
      const fingerprint = (phase: Phase, code: string) => codeDigest(session, id, phase, proposed, code);
      if (action === "resend" && owned?.resend_after) {
        return { response: Response.json({ code: "RESEND_COOLDOWN", resendAfter: owned.resend_after }, { status: 429 }) };
      }
      if (action === "confirm" && owned) {
        if (owned.code_expired) return { response: error(400, "CODE_EXPIRED") };
        const code = body.code;
        if (typeof code !== "string" || !/^[0-9]{6}$/.test(code)
          || !same(owned.issued_codes[owned.issued_codes.length - 1], fingerprint(owned.phase, code))) {
          await c.query("UPDATE email_change SET attempts=attempts+1 WHERE id=$1", [id]);
          if (owned.attempts + 1 === attemptLimit) await audit(c, session.subject, "attempt-limit");
          return { response: error(400, owned.attempts + 1 === attemptLimit ? "CODE_ATTEMPT_LIMIT" : "INVALID_CODE") };
        }
        if (owned.phase === "new") {
          if (!await input.reserveMail(c)) return { response: error(429, "MAIL_LIMIT") };
          try {
            await input.complete(c, session, proposed, verified.authenticated_at);
          } catch (cause) {
            if ((cause as { code?: string })?.code === "23505") throw new EmailAlreadyInUse();
            throw cause;
          }
          const notice = await input.reserveNotification(c, session.subject, session.email);
          await audit(c, session.subject, "completed");
          const headers = new Headers();
          headers.append("Set-Cookie", `${sessionCookie}=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
          headers.append("Set-Cookie", "__Host-acd-reset-grant=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
          return { response: Response.json({ phase: "complete" }, { headers }), notice };
        }
      }

      if (!await input.reserveMail(c)) return { response: error(429, "MAIL_LIMIT") };
      const phase = action === "confirm" ? "new" : owned?.phase ?? "current";
      let code: string;
      const issued = owned?.issued_codes ?? [];
      do {
        code = String(randomInt(1_000_000)).padStart(6, "0");
      } while (issued.includes(fingerprint("current", code)) || issued.includes(fingerprint("new", code)));
      const next = [...issued, fingerprint(phase, code)];
      if (owned) {
        await c.query(`
          UPDATE email_change SET phase=$2, issued_codes=$3, attempts=CASE WHEN phase=$2 THEN attempts ELSE 0 END,
            code_issued_at=statement_timestamp(), code_expires_at=least(expires_at, statement_timestamp()+make_interval(mins => $4))
          WHERE id=$1
        `, [id, phase, next, codeMinutes]);
        if (action === "confirm") await audit(c, session.subject, "current-confirmed");
      } else {
        await c.query(`
          DELETE FROM email_change WHERE subject IN (
            SELECT subject FROM email_change WHERE expires_at <= statement_timestamp() LIMIT 20 FOR UPDATE SKIP LOCKED
          )
        `);
        await c.query(`
          DELETE FROM email_change_audit WHERE ctid IN (
            SELECT ctid FROM email_change_audit WHERE occurred_at < statement_timestamp()-interval '90 days' LIMIT 20
          )
        `);
        await c.query(`
          INSERT INTO email_change(subject, session_id, id, current_address_digest, proposed_address, credential_digest,
            phase, issued_codes, code_issued_at, code_expires_at, expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,statement_timestamp(),statement_timestamp()+make_interval(mins => $9),
            statement_timestamp()+make_interval(mins => $10))
        `, [session.subject, session.id, id, current, input.sealAddress(proposed, session.subject), credential,
          phase, next, codeMinutes, lifetimeMinutes]);
        await audit(c, session.subject, "started");
      }
      const changed = await pending(c, session.subject);
      if (!changed) throw new Error("Missing staged email change");
      return { delivery: { id: randomUUID(), phase, address: phase === "current" ? session.email : proposed, code },
        next: state(changed) };
    }));
  }

  return async function handle(headers: Headers, client: string, body: Record<string, unknown> = {}) {
    const action = body.action;
    if (typeof action !== "string" || !["status", "start", "confirm", "resend", "cancel"].includes(action)) {
      return error(400, "INVALID_ACTION");
    }
    const session = await input.readSession(headers);
    if (!session) return error(401, "UNAUTHENTICATED");
    if (!await input.permit(client, session.subject, action === "start")) return error(429, "RATE_LIMITED");
    try {
      const result = await process(session, action, body);
      if (result.notice) await input.scheduleNotification(result.notice).catch(() => console.error("STAGING_EMAIL_CHANGE_NOTICE_FAILED"));
      if (!result.delivery) return result.response;
      let delivered = false;
      try {
        const { id, phase, address, code } = result.delivery;
        await input.sendCode(id, phase, address, code);
        delivered = true;
      } catch {
        console.warn("STAGING_EMAIL_CHANGE_CODE_DELIVERY_FAILED");
      }
      return Response.json({ ...result.next, delivered });
    } catch (cause) {
      if (cause instanceof EmailAlreadyInUse) return error(409, "CHANGE_UNAVAILABLE");
      const code = (cause as { code?: string } | null)?.code;
      console.error("STAGING_EMAIL_CHANGE_TRANSACTION_FAILED", typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : "transaction");
      return error(503, "ACCOUNT_SERVICE_UNAVAILABLE");
    }
  };
}

class EmailAlreadyInUse extends Error {}
