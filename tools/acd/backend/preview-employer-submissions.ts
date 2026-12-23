import { createHmac, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { previewEmployerEmail, previewEmployerVacancyLink } from "../../../src/lib/employer-vacancy-link.ts";
import { validRequestId } from "./candidates.ts";
import { TransactionalMailFailure, type TransactionalMailTransport } from "./preview-owner-mail.ts";

type Intent = "vacancy" | "promotion";
type Submission = {
  intent: Intent;
  organisation: string;
  contactName: string | null;
  contactEmail: string;
  vacancyLink: string | null;
  message: string;
};
type MailKind = "notification" | "acknowledgement";
type QueuedMail = {
  kind: MailKind;
  sender: string;
  recipient: string;
  subject: string;
  body: string;
};
type DeliveryState = "queued" | "restricted" | "limited" | "sent" | "failed";
type DeliveryPolicy = { inboxes: readonly string[]; send?: TransactionalMailTransport };
type DeliveryAttempt = QueuedMail & { receipt: string; attempt: number };
export type ReviewedEnquiry = {
  receipt: string;
  intent: Intent | "recruitment";
  organisation: string;
  contact_name: string | null;
  contact_email: string;
  vacancy_url: string | null;
  message: string;
  received_at: Date;
  closed_at: Date | null;
  mail: {
    kind: MailKind; recipient: string; subject: string; body: string; simulated_at: string | null;
    delivery_requested_at: string | null; provider_accepted_at: string | null; delivery_failed_at: string | null;
    attempts: { attempt: number; status: string; provider_http_status: number | null; provider_code: string | null;
      provider_message_id: string | null }[] | null;
  }[];
};

export class EmployerSubmissionError extends Error {
  constructor(readonly status: number) { super("Employer submission could not be accepted"); }
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const allowedFields = new Set(["intent", "organisation", "contactName", "contactEmail", "vacancyLink", "message"]);

function inputText(value: unknown, limit: number, required: boolean, multiline = false) {
  if (value === undefined || value === null) {
    if (required) throw new EmployerSubmissionError(400);
    return "";
  }
  if (typeof value !== "string") throw new EmployerSubmissionError(400);
  const input = value.replace(/\r\n/g, "\n").trim();
  const control = multiline ? /[\x00-\x08\x0b-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if (input.length > limit || (required && !input) || control.test(input)) throw new EmployerSubmissionError(400);
  return input;
}

function parseSubmission(input: unknown) {
  if (!record(input) || !validRequestId(input.requestKey) || !record(input.enquiry)
    || Object.keys(input).some(key => !["requestKey", "enquiry", "website"].includes(key))
    || Object.keys(input.enquiry).some(key => !allowedFields.has(key))
    || (input.website !== undefined && input.website !== "")) {
    throw new EmployerSubmissionError(400);
  }
  const { intent } = input.enquiry;
  if (intent !== "vacancy" && intent !== "promotion") throw new EmployerSubmissionError(400);
  const vacancy = intent === "vacancy";
  const organisation = inputText(input.enquiry.organisation, 160, true);
  const contactName = inputText(input.enquiry.contactName, 120, !vacancy) || null;
  const contactEmail = previewEmployerEmail(inputText(input.enquiry.contactEmail, 254, true));
  if (!contactEmail) throw new EmployerSubmissionError(400);
  const link = inputText(input.enquiry.vacancyLink, 1800, vacancy);
  const vacancyLink = link ? previewEmployerVacancyLink(link) : null;
  if (link && !vacancyLink) throw new EmployerSubmissionError(400);
  const message = inputText(input.enquiry.message, 2000, !vacancy, true);
  const enquiry: Submission = { intent, organisation, contactName, contactEmail, vacancyLink: vacancyLink ?? null, message };
  return { key: input.requestKey, enquiry };
}

function messages(enquiry: Submission, receipt: string, sender: string, destination: string): QueuedMail[] {
  const vacancy = enquiry.intent === "vacancy";
  const reference = "Reference: " + receipt;
  return [
    { kind: "notification", sender, recipient: destination,
      subject: vacancy ? "ACD | New vacancy submission" : "ACD | New promotion enquiry",
      body: [reference, "Company: " + enquiry.organisation, "Contact: " + (enquiry.contactName ?? "Not provided"),
        "Work email: " + enquiry.contactEmail, "Vacancy link: " + (enquiry.vacancyLink ?? "Not provided"),
        (vacancy ? "Additional information: " : "Message: ") + (enquiry.message || "Not provided"),
        "", "Review this request in the private ACD employer enquiry queue."].join("\n"),
    },
    { kind: "acknowledgement", sender, recipient: enquiry.contactEmail,
      subject: vacancy ? "Africa Career Desk received your vacancy" : "Africa Career Desk received your promotion enquiry",
      body: [vacancy ? "Thank you for your submission." : "Thank you for your enquiry.", "",
        vacancy
          ? "We’ve received your vacancy. Our editorial team will review the role and the link you shared for relevance to our finance and investment audience. We’ll contact you if we need more information."
          : "We’ve received your promotion enquiry. Our team will review the details and contact you to discuss the options and next steps.",
        "", reference, "", "Africa Career Desk"].join("\n"),
    },
  ];
}

function employerMailHtml(subject: string, body: string) {
  const escape = (text: string) => text.replace(/[&<>"']/g, character =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
  const paragraphs = body.split("\n\n").map(paragraph =>
    `<p style="margin:0 0 16px;line-height:1.6;overflow-wrap:anywhere">${escape(paragraph).replaceAll("\n", "<br>")}</p>`,
  ).join("");
  return `<!doctype html><html lang="en"><body style="margin:0;background:#f3f5f2;color:#142b3f;font:16px Arial,sans-serif">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border:1px solid #dce5df">
        <tr><td style="background:#173e34;color:#fff;padding:22px 28px;font:22px Georgia,serif">Africa Career Desk</td></tr>
        <tr><td style="padding:26px 28px"><h1 style="margin:0 0 18px;font:25px Georgia,serif">${escape(subject)}</h1>${paragraphs}</td></tr>
      </table>
    </td></tr></table></body></html>`;
}

export function previewEmployerSubmissions(pool: Pool, config: {
  secret: string;
  sender: string;
  notificationAddress: string;
}, simulate?: TransactionalMailTransport, delivery?: DeliveryPolicy) {
  const digest = (purpose: string, value: string) =>
    createHmac("sha256", config.secret).update("acd-preview-employer:" + purpose + "\0" + value).digest("hex");

  return {
    async submit(input: unknown, client: string) {
      const { key, enquiry } = parseSubmission(input);
      const proposedReceipt = randomUUID();
      const outbox = messages(enquiry, proposedReceipt, config.sender, config.notificationAddress);
      const { rows: [row] } = await pool.query<{ receipt: string | null; delivery: DeliveryState }>(`
        SELECT * FROM acd.submit_preview_employer_with_delivery($1,$2,$3,$4,$5,$6,$7,$8)
      `, [key, proposedReceipt, digest("fingerprint", JSON.stringify(enquiry)), digest("network", client),
        digest("mailbox", enquiry.contactEmail), enquiry, JSON.stringify(outbox), Boolean(delivery?.inboxes.includes(enquiry.contactEmail))]);
      if (!row?.receipt) throw new EmployerSubmissionError(429);
      return { receipt: row.receipt, delivery: row.delivery };
    },

    async simulateMail(receipt: string) {
      if (!simulate) return;
      if (!validRequestId(receipt)) throw new EmployerSubmissionError(400);
      const { rows } = await pool.query<QueuedMail & { attempt: number }>("SELECT * FROM acd.claim_preview_employer_mail($1)", [receipt]);
      await Promise.all(rows.map(async mail => {
        let simulated = false;
        try {
          await simulate({ from: mail.sender, to: [mail.recipient], subject: mail.subject,
            text: mail.body, idempotencyKey: "acd-employer/" + digest(mail.kind, receipt) });
          simulated = true;
        } catch {
          console.warn("PREVIEW_EMPLOYER_MAIL_ATTEMPT_FAILED", mail.kind);
        }
        await pool.query("SELECT acd.finish_preview_employer_mail($1,$2,$3,$4)", [receipt, mail.kind, mail.attempt, simulated]);
      }));
    },

    async deliverMail(receipt: string | null) {
      if (!delivery?.send) return null;
      const send = delivery.send;
      if (receipt !== null && !validRequestId(receipt)) throw new EmployerSubmissionError(400);
      const { rows } = await pool.query<DeliveryAttempt>("SELECT * FROM acd.claim_preview_employer_delivery($1,$2,$3)",
        [receipt, delivery.inboxes, config.notificationAddress]);
      const retryTimes = await Promise.all(rows.map(async mail => {
        let accepted;
        let failure: TransactionalMailFailure | undefined;
        try {
          accepted = await send({
            from: `Africa Career Desk <${mail.sender}>`, to: [mail.recipient], subject: mail.subject,
            text: mail.body, html: employerMailHtml(mail.subject, mail.body),
            reply_to: config.notificationAddress,
            // The receipt itself is stable even if the preview signing key rotates.
            idempotencyKey: `acd-preview-employer/${mail.receipt}/${mail.kind}`,
          });
          if (!accepted) throw new TransactionalMailFailure(true, undefined, "missing_provider_receipt");
        } catch (error) {
          failure = error instanceof TransactionalMailFailure ? error : new TransactionalMailFailure(true, undefined, "transport_error");
        }
        const seconds = failure?.retryAfterSeconds ?? (failure?.status === 429 ? 60 : [2, 30, 120, 300][mail.attempt - 1]);
        await pool.query("SELECT acd.finish_preview_employer_delivery($1,$2,$3,$4,$5,$6,$7,$8)",
          [mail.receipt, mail.kind, mail.attempt, accepted ? "accepted" : failure?.retryable ? "retryable" : "rejected",
            accepted?.status ?? failure?.status ?? null, failure?.code ?? null, accepted?.id ?? null, seconds]);
        return failure?.retryable && mail.attempt < 4 ? Math.max(2, Math.min(seconds, 3600)) : Infinity;
      }));
      const soonestRetry = Math.min(...retryTimes);
      return Number.isFinite(soonestRetry) ? soonestRetry : null;
    },
  };
}
