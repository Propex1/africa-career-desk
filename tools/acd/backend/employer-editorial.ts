import type { Pool } from "pg";
import { previewEmployerVacancyLink } from "../../../src/lib/employer-vacancy-link.ts";
import { sources } from "../registry.ts";
import { transaction } from "./database.ts";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Link a private vacancy enquiry to an independently observed official posting. */
export function linkEmployerVacancy(pool: Pool, receipt: string, caseId: string) {
  const discoveryId = caseId.startsWith("discovery:") ? caseId.slice(10) : "";
  if (!uuid.test(receipt) || !uuid.test(discoveryId)) throw new Error("Supply an enquiry receipt and a discovery case ID");
  return transaction(pool, async client => {
    const { rows: [enquiry] } = await client.query<{ url: string | null }>(`
      SELECT to_jsonb(e)->>'vacancy_url' AS url FROM acd.employer_enquiries e
      WHERE e.id=$1 AND e.intent='vacancy' FOR UPDATE
    `, [receipt]);
    if (!enquiry) throw new Error("No vacancy enquiry for this receipt");
    const { rows: [existing] } = await client.query<{ discovery_id: string; revision_id: string }>(`
      SELECT discovery_id, revision_id FROM acd.employer_editorial_links WHERE receipt=$1
    `, [receipt]);
    if (existing) {
      if (existing.discovery_id !== discoveryId.toLowerCase()) throw new Error("This enquiry already links to another case");
      return { caseId, revisionId: existing.revision_id, disposition: "already-linked" };
    }
    await client.query("SELECT acd.lock_editorial_case($1)", [`discovery:${discoveryId.toLowerCase()}`]);
    const { rows: [capture] } = await client.query<{ revision: string; source_id: string; employer_id: string | null; detail: string }>(`
      SELECT r.id AS revision, d.source_id, r.payload#>>'{provenance,employerId}' AS employer_id,
        r.payload#>>'{classificationInput,sourceUrl}' AS detail
      FROM acd.editorial_discoveries d JOIN acd.editorial_discovery_revisions r ON r.id=d.current_revision
      WHERE d.id=$1
    `, [discoveryId]);
    const source = capture && sources.find(item => item.id === capture.source_id && item.employerId === capture.employer_id);
    const posting = enquiry.url && previewEmployerVacancyLink(enquiry.url);
    if (!capture || !source || !["official_ats", "official_careers"].includes(source.type)
      || !posting || posting !== previewEmployerVacancyLink(capture.detail)) {
      throw new Error("First retain a matching official posting from a registered employer source");
    }
    await client.query("INSERT INTO acd.employer_editorial_links (receipt, discovery_id, revision_id) VALUES ($1,$2,$3)",
      [receipt, discoveryId, capture.revision]);
    return { caseId, revisionId: capture.revision, disposition: "linked" };
  });
}
