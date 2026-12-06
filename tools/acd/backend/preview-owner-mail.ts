import { createHash } from "node:crypto";
import type { CandidateMail } from "./local-candidate-auth.ts";

const ownerReviewOrigin = "https://africa-career-desk-git-acd2-owner-review-propex.vercel.app";
const senderDomain = "auth.africacareerdesk.com";
const emailAddress = /^[a-z0-9][a-z0-9._%+\-]*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

function mailbox(value: string | undefined) {
  if (!value || value.length > 254 || !emailAddress.test(value) || value.includes("..")) return null;
  return value.toLowerCase();
}

export function previewCandidateMailbox(value: unknown) {
  const canonical = typeof value === "string" ? mailbox(value.trim()) : null;
  return canonical && !/\.(?:invalid|test|localhost|example)$/.test(canonical) ? canonical : null;
}

export type PreviewMailSender = { from: string; apiKey: string };
export type PreviewOwnerMailConfig = { recipient: string; from: string; apiKey: string };

export function previewMultiMailConfig(environment: Record<string, string | undefined>, origin: string): PreviewMailSender | null {
  if (environment.ACD_PREVIEW_CANDIDATE_MAIL_MODE !== "multi") return null;
  const from = mailbox(environment.ACD_PREVIEW_RESEND_FROM);
  const apiKey = environment.ACD_PREVIEW_RESEND_API_KEY;
  if (origin !== ownerReviewOrigin || !from?.endsWith(`@${senderDomain}`) || !apiKey || !/^re_[a-zA-Z0-9_-]{12,}$/.test(apiKey)) {
    throw new Error("Multi-account preview mail configuration is incomplete or invalid");
  }
  return { from, apiKey };
}

export function previewOwnerMailConfig(environment: Record<string, string | undefined>, origin: string): PreviewOwnerMailConfig | null {
  const mode = environment.ACD_PREVIEW_CANDIDATE_MAIL_MODE;
  if (!mode || mode === "synthetic" || mode === "multi") return null;
  const recipient = mailbox(environment.ACD_PREVIEW_OWNER_EMAIL);
  const from = mailbox(environment.ACD_PREVIEW_RESEND_FROM);
  const apiKey = environment.ACD_PREVIEW_RESEND_API_KEY;
  if (mode !== "owner" || origin !== ownerReviewOrigin || !recipient || recipient.endsWith(".invalid")
    || !from?.endsWith(`@${senderDomain}`) || !apiKey || !/^re_[a-zA-Z0-9_-]{12,}$/.test(apiKey)) {
    throw new Error("Owner review mail configuration is incomplete or invalid");
  }
  return { recipient, from, apiKey };
}

type TransactionalMessage = { from: string; to: [string]; subject: string; text: string; idempotencyKey: string };
export type TransactionalMailTransport = (message: TransactionalMessage) => Promise<void>;

export function ownerMailDelivery(config: Pick<PreviewOwnerMailConfig, "recipient" | "from">, transport: TransactionalMailTransport) {
  return async ({ kind, to, url }: CandidateMail) => {
    const destination = new URL(url);
    const verification = kind === "verification";
    const pathAllowed = verification ? /^\/api\/auth\/verify-email\/?$/.test(destination.pathname) && Boolean(destination.searchParams.get("token"))
      : kind === "reset" && /^\/api\/auth\/reset-password\/[a-zA-Z0-9_-]{1,128}\/?$/.test(destination.pathname);
    if (to.toLowerCase() !== config.recipient || !pathAllowed || destination.origin !== ownerReviewOrigin
      || destination.username || destination.password || destination.hash) throw new Error("Invalid owner review mail request");
    const callback = destination.searchParams.get("callbackURL");
    if (callback && new URL(callback, ownerReviewOrigin).origin !== ownerReviewOrigin) throw new Error("Invalid owner review mail request");

    await transport({
      from: config.from,
      to: [config.recipient],
      subject: verification ? "Verify your Africa Career Desk review account" : "Reset your Africa Career Desk review password",
      text: `${verification ? "Verify your email" : "Reset your password"} for the protected Africa Career Desk owner review:\n\n${destination.href}\n\nThis link expires in 15 minutes.`,
      idempotencyKey: `acd-owner-review/${createHash("sha256").update(`${kind}\0${config.recipient}\0${destination.href}`).digest("hex")}`,
    });
  };
}

export function resendTransport(apiKey: string, request: typeof fetch = fetch): TransactionalMailTransport {
  return async ({ idempotencyKey, ...message }) => {
    try {
      const response = await request("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(message),
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) {
        const receipt: { id?: unknown } = await response.json();
        if (typeof receipt?.id === "string" && receipt.id.length > 0) return;
      }
    } catch {
      // Keep provider responses, addresses and bearer links out of logs.
    }
    throw new Error("Owner review mail delivery was not accepted");
  };
}
