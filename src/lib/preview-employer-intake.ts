import "server-only";
import { Pool, type PoolConfig } from "pg";
import { employerVacancyLink } from "./employer-vacancy-link";
import { previewEmployerReviewerSubject, previewRuntimeConfig, withPreviewCandidateIdentity } from "./preview-candidate-session";
import { CandidateError } from "../../tools/acd/backend/candidates";
import { postgresEmployerIntake, type EmployerEnquiry } from "../../tools/acd/backend/employer-enquiries";

let intake: ReturnType<typeof connect> | undefined;

async function connect(config: PoolConfig) {
  const pool = new Pool({ ...config, max: 2, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10_000, allowExitOnIdle: true });
  try {
    const { rows: [state] } = await pool.query<{ valid: boolean }>(`
      SELECT current_user = 'acd_preview_employer_login' AND current_database() = 'acd_preview'
        AND has_function_privilege(current_user, 'acd.submit_employer_enquiry(uuid,text,text,text,text,text,text)', 'EXECUTE')
        AND NOT has_any_column_privilege(current_user, 'acd.employer_enquiries', 'SELECT, INSERT, UPDATE, REFERENCES')
        AND NOT has_table_privilege(current_user, 'acd.employer_enquiries', 'DELETE, TRUNCATE, TRIGGER')
        AS valid
    `);
    if (state?.valid !== true) throw new Error("Preview employer intake role is unavailable");
    return postgresEmployerIntake(pool, { localStructured: true, allowLegacyLink: false });
  } catch (error) {
    await pool.end();
    throw error;
  }
}

const syntheticEmail = /^[^@\s]+@(?:[a-z0-9-]+\.)+invalid$/i;

async function employerRequest<T>(method: "GET" | "POST", run: (
  service: ReturnType<typeof postgresEmployerIntake>, requiredSyntheticEmail?: string,
) => Promise<T>) {
  const config = previewRuntimeConfig()?.employer;
  if (!config) return null;
  return withPreviewCandidateIdentity(method, async identity => {
    const { reviewer } = config;
    const email = identity.verifiedEmail?.toLowerCase();
    if (!email || identity.issuer !== reviewer.issuer) return null;
    const legacy = reviewer.issuer === "acd-protected-preview";
    if (legacy ? identity.subject !== reviewer.subject || !syntheticEmail.test(email)
      : identity.subject !== await previewEmployerReviewerSubject()) return null;
    intake ??= connect(config.pool).catch(error => { intake = undefined; throw error; });
    return run(await intake, legacy ? email : undefined);
  });
}

export async function previewEmployerAvailable() {
  try {
    return await employerRequest("GET", async () => true) === true;
  } catch {
    return false;
  }
}

export async function submitPreviewEmployerEnquiry(read: () => Promise<{
  requestKey: string; enquiry: EmployerEnquiry;
}>) {
  return employerRequest("POST", async (service, requiredSyntheticEmail) => {
    const { requestKey, enquiry } = await read();
    if (enquiry?.intent !== "vacancy" && enquiry?.intent !== "promotion") {
      throw new CandidateError("invalid", "Select a vacancy submission or promotion");
    }
    const contact = typeof enquiry.contactEmail === "string" ? enquiry.contactEmail.trim().toLowerCase() : "";
    if (!syntheticEmail.test(contact) || (requiredSyntheticEmail && contact !== requiredSyntheticEmail)) {
      throw new CandidateError("invalid", "Use a fictional address for this preview");
    }
    if (enquiry.vacancyLink !== undefined) {
      const link = typeof enquiry.vacancyLink === "string" && employerVacancyLink(enquiry.vacancyLink);
      if (!link || !new URL(link).hostname.endsWith(".invalid")) {
        throw new CandidateError("invalid", "Use a synthetic HTTPS vacancy link");
      }
    }
    return service.submit(requestKey, enquiry);
  });
}
