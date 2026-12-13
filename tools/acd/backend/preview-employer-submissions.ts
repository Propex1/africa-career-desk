import { createHmac, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { previewEmployerEmail, previewEmployerVacancyLink } from "../../../src/lib/employer-vacancy-link.ts";
import { validRequestId } from "./candidates.ts";
import type { TransactionalMailTransport } from "./preview-owner-mail.ts";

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
  mail: { kind: MailKind; recipient: string; subject: string; body: string; simulatedAt: string | null }[];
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
          ? "We have received your vacancy and will review it for relevance to Africa Career Desk. We will contact you if further information is needed. Relevant vacancies are listed for free, subject to editorial review."
          : "We have received your promotion request and will contact you to discuss the available options.",
        "", reference, "", "Africa Career Desk"].join("\n"),
    },
  ];
}

export function previewEmployerSubmissions(pool: Pool, config: {
  secret: string;
  sender: string;
  notificationAddress: string;
}, simulate: TransactionalMailTransport) {
  const digest = (purpose: string, value: string) =>
    createHmac("sha256", config.secret).update("acd-preview-employer:" + purpose + "\0" + value).digest("hex");

  return {
    async submit(input: unknown, client: string) {
      const { key, enquiry } = parseSubmission(input);
      const proposedReceipt = randomUUID();
      const outbox = messages(enquiry, proposedReceipt, config.sender, config.notificationAddress);
      const { rows: [row] } = await pool.query<{ receipt: string | null }>(`
        SELECT acd.submit_preview_employer_enquiry($1,$2,$3,$4,$5,$6,$7) AS receipt
      `, [key, proposedReceipt, digest("fingerprint", JSON.stringify(enquiry)), digest("network", client),
        digest("mailbox", enquiry.contactEmail), enquiry, JSON.stringify(outbox)]);
      if (!row?.receipt) throw new EmployerSubmissionError(429);
      return { receipt: row.receipt, contactEmail: enquiry.contactEmail };
    },

    async simulateMail(receipt: string) {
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

    async sendLiveTest(receipt: string, tester: { address: string; subject: string }, send: TransactionalMailTransport) {
      const { address, subject } = tester;
      if (!validRequestId(receipt) || !subject || previewEmployerEmail(address) !== address) {
        throw new EmployerSubmissionError(400);
      }
      const { rows } = await pool.query<Pick<QueuedMail, "kind" | "subject" | "body"> & { attempt: number }>(
        "SELECT * FROM acd.claim_preview_employer_live_test($1,$2,$3,$4)",
        [receipt, address, subject, digest("live-mailbox", address)],
      );
      await Promise.all(rows.map(async mail => {
        let accepted = false;
        try {
          await send({
            from: config.sender, to: [address], subject: "[ACD preview live test] " + mail.subject,
            text: "Controlled preview test. Both messages are routed to the verified test inbox.\n\n" + mail.body,
            idempotencyKey: "acd-employer-live/" + digest(mail.kind, receipt),
          });
          accepted = true;
        } catch {
          console.warn("PREVIEW_EMPLOYER_LIVE_TEST_FAILED", mail.kind);
        }
        await pool.query("SELECT acd.finish_preview_employer_live_test($1,$2,$3,$4)", [receipt, mail.kind, mail.attempt, accepted]);
      }));
      const { rows: [status] } = await pool.query<{ state: string }>(
        "SELECT acd.status_preview_employer_live_test($1,$2,$3) AS state", [receipt, address, subject],
      );
      if (status?.state === "unavailable") throw new EmployerSubmissionError(404);
      return { state: status?.state === "sent" ? "sent" : status?.state === "exhausted" ? "exhausted" : "pending" };
    },
  };
}
