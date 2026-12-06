import type { Pool } from "pg";
import { employerVacancyLink } from "../../../src/lib/employer-vacancy-link.ts";
import { validRequestId } from "./candidates.ts";

type Intent = "vacancy" | "promotion" | "recruitment";
export interface EmployerEnquiry {
  intent: Intent;
  contactName?: string | null;
  organisation: string;
  contactEmail: string;
  message?: string;
  vacancyLink?: string;
}

/** Anonymous intake receives only a receipt. Its login cannot read the queue. */
export function postgresEmployerIntake(pool: Pool, { localStructured = false, allowLegacyLink = true } = {}) {
  return {
    async submit(requestKey: string, input: EmployerEnquiry) {
      const requiredText = (value: unknown, limit: number, optional = false): value is string => typeof value === "string"
        && (optional || value.trim().length > 0) && value.trim().length <= limit && !value.includes("\x00");
      const vacancy = localStructured && input?.intent === "vacancy";
      const contact = input?.contactName ?? (vacancy ? "" : undefined);
      const legacy = localStructured && allowLegacyLink && !input?.vacancyLink && typeof input?.message === "string"
        ? /^Vacancy link: (https:\/\/[^\r\n]+)(?:\r?\n\r?\n([\s\S]*))?$/.exec(input.message) : null;
      const message = legacy ? legacy[2] ?? "" : input?.message ?? (vacancy ? "" : undefined);
      if (!validRequestId(requestKey) || !input || !["vacancy", "promotion", "recruitment"].includes(input.intent)
        || !requiredText(contact, 120, vacancy) || !requiredText(input.organisation, 160)
        || !requiredText(input.contactEmail, 254) || !requiredText(message, 4000, vacancy)
        || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.contactEmail.trim())) {
        throw new Error("Invalid employer enquiry");
      }
      const details = [requestKey, input.intent, contact.trim(), input.organisation.trim(), input.contactEmail.trim(), message.trim()];
      if (localStructured) {
        let link: string | undefined;
        const vacancyLink = input.vacancyLink ?? legacy?.[1];
        if (vacancyLink || vacancy) {
          if (!requiredText(vacancyLink, 1800)) throw new Error("Invalid employer enquiry");
          link = employerVacancyLink(vacancyLink);
          if (!link || input.intent === "recruitment") {
            throw new Error("Invalid employer enquiry");
          }
        }
        const { rows: [row] } = await pool.query<{ receipt: string }>(`
          SELECT acd.submit_employer_enquiry($1,$2,$3,$4,$5,$6,$7) AS receipt
        `, [...details, link ?? null]);
        return { receipt: row.receipt };
      }
      const { rows: [row] } = await pool.query<{ receipt: string }>(`
        SELECT acd.submit_employer_enquiry($1,$2,$3,$4,$5,$6) AS receipt
      `, details);
      return { receipt: row.receipt };
    },
  };
}

/** A separate operator login owns private queue review and closure. */
export function postgresEmployerQueue(pool: Pool, { closedRetentionDays }: { closedRetentionDays: number }) {
  if (!Number.isSafeInteger(closedRetentionDays) || closedRetentionDays < 1 || closedRetentionDays > 3660) {
    throw new Error("Supply a valid closed-enquiry retention period");
  }
  return {
    async listOpen(limit = 50) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid queue page size");
      const { rows } = await pool.query<EmployerEnquiry & { receipt: string; receivedAt: Date }>(`
        SELECT id AS receipt, intent, contact_name AS "contactName", organisation, to_jsonb(e)->>'vacancy_url' AS "vacancyLink",
          contact_email AS "contactEmail", message, received_at AS "receivedAt"
        FROM acd.employer_enquiries e WHERE closed_at IS NULL ORDER BY received_at, id LIMIT $1
      `, [limit]);
      return rows;
    },
    async close(receipt: string) {
      if (!validRequestId(receipt)) throw new Error("Invalid enquiry receipt");
      const { rows: [row] } = await pool.query<{ closedAt: Date }>(`
        UPDATE acd.employer_enquiries SET closed_at=coalesce(closed_at, clock_timestamp())
        WHERE id=$1 RETURNING closed_at AS "closedAt"
      `, [receipt]);
      return row ?? null;
    },
    async purgeClosed() {
      const result = await pool.query(`
        DELETE FROM acd.employer_enquiries WHERE closed_at <= clock_timestamp() - make_interval(days => $1)
      `, [closedRetentionDays]);
      return result.rowCount;
    },
  };
}
