import type { Pool } from "pg";
import { validRequestId } from "./candidates.ts";

type Intent = "vacancy" | "promotion" | "recruitment";
interface EmployerEnquiry {
  intent: Intent;
  contactName: string;
  organisation: string;
  contactEmail: string;
  message: string;
}

/** Anonymous intake receives only a receipt. Its login cannot read the queue. */
export function postgresEmployerIntake(pool: Pool) {
  return {
    async submit(requestKey: string, input: EmployerEnquiry) {
      if (!validRequestId(requestKey) || !input || !["vacancy", "promotion", "recruitment"].includes(input.intent)
        || ![[input.contactName, 120], [input.organisation, 160], [input.contactEmail, 254], [input.message, 4000]]
          .every(([value, limit]) => typeof value === "string" && value.trim().length > 0
            && value.trim().length <= Number(limit) && !value.includes("\x00"))
        || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.contactEmail.trim())) {
        throw new Error("Invalid employer enquiry");
      }
      const { rows: [row] } = await pool.query<{ receipt: string }>(`
        SELECT acd.submit_employer_enquiry($1,$2,$3,$4,$5,$6) AS receipt
      `, [requestKey, input.intent, input.contactName.trim(), input.organisation.trim(), input.contactEmail.trim(), input.message.trim()]);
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
        SELECT id AS receipt, intent, contact_name AS "contactName", organisation,
          contact_email AS "contactEmail", message, received_at AS "receivedAt"
        FROM acd.employer_enquiries WHERE closed_at IS NULL ORDER BY received_at, id LIMIT $1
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
