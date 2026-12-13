import "server-only";
import { after } from "next/server";
import { Pool } from "pg";
import { verifiedPreviewEmployerTestMailbox, withPreviewEmployerReviewer } from "./preview-candidate-session";
import { validRequestId } from "../../tools/acd/backend/candidates";
import { isPreviewCandidateRequest } from "../../tools/acd/backend/preview-candidate-auth";
import { EmployerSubmissionError, previewEmployerSubmissions, type ReviewedEnquiry } from "../../tools/acd/backend/preview-employer-submissions";
import { stagingClientAddress } from "../../tools/acd/backend/preview-multi-account";
import { resendTransport } from "../../tools/acd/backend/preview-owner-mail";
import { previewEmployerLiveTestConfig, previewEmployerPublicConfig } from "../../tools/acd/backend/preview-postgres-config";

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
        AND has_function_privilege(current_user, 'acd.submit_preview_employer_enquiry(uuid,uuid,text,text,text,jsonb,jsonb)', 'EXECUTE')
        AND NOT has_any_column_privilege(current_user, 'acd.employer_enquiries', 'SELECT, INSERT, UPDATE, REFERENCES')
        AND NOT has_any_column_privilege(current_user, 'acd.preview_employer_mail', 'SELECT, INSERT, UPDATE, REFERENCES')
        AS valid
    `);
    if (state?.valid !== true) throw new Error("The restricted employer intake role is unavailable");
    // The same payload contract is used by other transactional messages. The
    // protected preview records both rendered messages in its private outbox.
    return previewEmployerSubmissions(pool, config, async () => {});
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
  after(() => submissions.simulateMail(result.receipt).catch(() => {
    console.warn("PREVIEW_EMPLOYER_MAIL_QUEUE_UNAVAILABLE");
  }));
  const live = previewEmployerLiveTestConfig(process.env, settings.origin);
  const tester = live?.inboxes.has(result.contactEmail)
    ? await verifiedPreviewEmployerTestMailbox(live.inboxes).catch(() => null)
    : null;
  return { receipt: result.receipt, liveTestAvailable: tester?.address === result.contactEmail };
}

export async function sendPreviewEmployerLiveTest(request: Request, receipt: string) {
  const settings = permittedSubmissionRequest(request);
  if (!validRequestId(receipt)) throw new EmployerSubmissionError(400);
  const live = previewEmployerLiveTestConfig(process.env, settings.origin);
  const tester = live ? await verifiedPreviewEmployerTestMailbox(live.inboxes) : null;
  if (!live || !tester) throw new EmployerSubmissionError(404);
  return (await service(settings)).sendLiveTest(receipt, tester, resendTransport(live.apiKey));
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
    await (await service(settings)).simulateMail(receipt);
    return true;
  });
}
