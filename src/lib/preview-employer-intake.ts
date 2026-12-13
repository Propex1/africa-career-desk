import "server-only";
import { setTimeout as delay } from "node:timers/promises";
import { after } from "next/server";
import { Pool } from "pg";
import { withPreviewEmployerReviewer } from "./preview-candidate-session";
import { validRequestId } from "../../tools/acd/backend/candidates";
import { isPreviewCandidateRequest } from "../../tools/acd/backend/preview-candidate-auth";
import { EmployerSubmissionError, previewEmployerSubmissions, type ReviewedEnquiry } from "../../tools/acd/backend/preview-employer-submissions";
import { stagingClientAddress } from "../../tools/acd/backend/preview-multi-account";
import { resendTransport } from "../../tools/acd/backend/preview-owner-mail";
import { previewEmployerDeliveryConfig, previewEmployerPublicConfig } from "../../tools/acd/backend/preview-postgres-config";

type Config = NonNullable<ReturnType<typeof previewEmployerPublicConfig>>;
let intake: ReturnType<typeof connect> | undefined;

function config() {
  try {
    return previewEmployerPublicConfig(process.env);
  } catch {
    return null;
  }
}

async function connect(config: Config) {
  const pool = new Pool({ ...config.pool, max: 2, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10_000, allowExitOnIdle: true });
  try {
    const { rows: [state] } = await pool.query<{ valid: boolean }>(`
      SELECT current_user='acd_preview_employer_login' AND current_database()='acd_preview'
        AND has_function_privilege(current_user, 'acd.submit_preview_employer_with_delivery(uuid,uuid,text,text,text,jsonb,jsonb,boolean)', 'EXECUTE')
        AND NOT has_any_column_privilege(current_user, 'acd.employer_enquiries', 'SELECT, INSERT, UPDATE, REFERENCES')
        AND NOT has_any_column_privilege(current_user, 'acd.preview_employer_mail', 'SELECT, INSERT, UPDATE, REFERENCES')
        AS valid
    `);
    if (state?.valid !== true) throw new Error("The restricted employer intake role is unavailable");
    const delivery = previewEmployerDeliveryConfig(process.env, config.origin, config.notificationAddress);
    return previewEmployerSubmissions(pool, config, async () => {}, delivery
      ? { inboxes: delivery.inboxes, send: resendTransport(delivery.apiKey) } : undefined);
  } catch (error) {
    await pool.end();
    throw error;
  }
}

function service(settings: Config) {
  intake ??= connect(settings).catch(error => { intake = undefined; throw error; });
  return intake;
}

export function previewEmployerAvailable() {
  return Boolean(config());
}

function permittedSubmissionRequest(request: Request) {
  const settings = config();
  if (!settings) throw new EmployerSubmissionError(404);
  if (request.headers.get("host") !== new URL(settings.origin).hostname
    || !isPreviewCandidateRequest(new Request(settings.origin, { method: "POST", headers: request.headers }), {
      mode: "preview", origin: settings.origin,
    })) throw new EmployerSubmissionError(403);
  return settings;
}

export async function submitPreviewEmployerEnquiry(request: Request, read: () => Promise<unknown>) {
  const settings = permittedSubmissionRequest(request);
  const client = stagingClientAddress(request.headers.get("x-vercel-forwarded-for"));
  if (!client) throw new EmployerSubmissionError(503);
  const input = await read();
  const submissions = await service(settings);
  const result = await submissions.submit(input, client);
  after(async () => {
    try {
      if (result.delivery === "queued") {
        const deadline = Date.now() + 38_000;
        let retryIn = await submissions.deliverMail(result.receipt);
        while (retryIn !== null && Date.now() + retryIn * 1000 < deadline) {
          await delay(retryIn * 1000 + 200);
          retryIn = await submissions.deliverMail(result.receipt);
        }
        await submissions.deliverMail(null);
      } else if (result.delivery === "restricted" || result.delivery === "limited") {
        await submissions.simulateMail(result.receipt);
      }
    } catch {
      console.warn("PREVIEW_EMPLOYER_MAIL_QUEUE_UNAVAILABLE");
    }
  });
  return result;
}

export function listPreviewEmployerEnquiries(reviewed: boolean, offset: number) {
  return withPreviewEmployerReviewer("GET", async (subject, pool) => {
    const { rows } = await pool.query<ReviewedEnquiry>("SELECT * FROM acd.review_preview_employer_enquiries($1,$2,$3)",
      [subject, reviewed, offset]);
    return rows;
  });
}

export function closePreviewEmployerEnquiry(receipt: string) {
  return withPreviewEmployerReviewer("POST", async (subject, pool) => {
    if (!validRequestId(receipt)) throw new EmployerSubmissionError(400);
    await pool.query("SELECT acd.close_preview_employer_enquiry($1,$2)", [subject, receipt]);
    return true;
  });
}

export function retryPreviewEmployerMail(receipt: string) {
  return withPreviewEmployerReviewer("POST", async () => {
    const settings = config();
    if (!settings || !validRequestId(receipt)) throw new EmployerSubmissionError(400);
    const submissions = await service(settings);
    await submissions.deliverMail(receipt);
    await submissions.simulateMail(receipt);
    return true;
  });
}
