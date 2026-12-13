import type { Pool } from "pg";
import type { ClassificationEvidence } from "../../../src/contracts/acd-v2.ts";
import { publicationDay } from "../../../src/lib/job-freshness.ts";
import { transaction } from "./database.ts";
import { canonicalJson, jsonHash } from "./revisions.ts";

export interface RetainedListingProvenance {
  sourceId: string;
  observedAt: string;
  deadline?: string;
  applicationUrl?: string;
}

export interface DiscoveryProvenance {
  employerId: string;
  registrySourceUrl: string;
  discoveredAt: string;
  sourceType: string;
  sourceEvidence: string;
  description?: string;
  requisitionId?: string;
  officialPostedAt?: string;
  officialDeadline?: string;
  routeStatus?: string;
  retainedListing?: RetainedListingProvenance;
  locationVerification?: { country: string; excerpt: string; contentHash: string };
  deadlineVerification?: {
    checkedAt: string;
    contentHash: string;
    excerpt: string;
    workflowRunId: string;
    workflowAttempt: number;
  };
}

export interface DiscoveryInput {
  sourceId: string;
  sourceKey: string;
  captureKey: string;
  previousRevisionId: string | null;
  title: string;
  company: string;
  sourceUrl: string;
  evidence: ClassificationEvidence;
  applyUrl?: string;
  country?: string;
  locationDisplay?: string;
  deadlineDate?: string;
  availability: "unverified" | "available" | "withdrawn" | "duplicate";
  investmentLegalReview: boolean;
  provenance?: DiscoveryProvenance;
}

function webUrl(value: unknown) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !/\s/.test(value);
  } catch {
    return false;
  }
}

export async function recordDiscovery(pool: Pool, source: DiscoveryInput) {
  const input = JSON.parse(canonicalJson(source)) as DiscoveryInput;
  const { sourceId, sourceKey, captureKey, previousRevisionId, title, company, sourceUrl, evidence, applyUrl, deadlineDate,
    availability, investmentLegalReview, country, locationDisplay, provenance } = input;
  const retainedListing = provenance?.retainedListing;
  if (![sourceId, sourceKey, captureKey, title, company].every(value => typeof value === "string" && value.trim() && value.length <= 500)
    || (previousRevisionId !== null && (typeof previousRevisionId !== "string" || !/^[a-f0-9-]{36}$/.test(previousRevisionId)))
    || !webUrl(sourceUrl) || (applyUrl !== undefined && !webUrl(applyUrl))
    || [country, locationDisplay].some(value => value !== undefined && typeof value !== "string")
    || (deadlineDate !== undefined && (typeof deadlineDate !== "string" || publicationDay(deadlineDate) === null))
    || !["unverified", "available", "withdrawn", "duplicate"].includes(availability)
    || typeof investmentLegalReview !== "boolean"
    || (provenance !== undefined && (
      !provenance || !webUrl(provenance.registrySourceUrl)
      || ![provenance.employerId, provenance.discoveredAt, provenance.sourceType, provenance.sourceEvidence]
        .every(value => typeof value === "string" && value.trim())
      || !Number.isFinite(Date.parse(provenance.discoveredAt))
    ))
    || (retainedListing !== undefined && (!retainedListing
      || ![retainedListing.sourceId, retainedListing.observedAt].every(value => typeof value === "string" && value.trim())
      || !/(?:Z|[+-]\d\d:\d\d)$/i.test(retainedListing.observedAt) || !Number.isFinite(Date.parse(retainedListing.observedAt))
      || (retainedListing.deadline !== undefined && typeof retainedListing.deadline !== "string")
      || (retainedListing.applicationUrl !== undefined && !webUrl(retainedListing.applicationUrl))))
    || typeof evidence?.summary !== "string" || typeof evidence?.aboutRole !== "string"
    || ![evidence.responsibilities, evidence.requirements].every(list => Array.isArray(list) && list.every(value => typeof value === "string"))) {
    throw new Error("Invalid discovery. Supply a source key, recorded evidence, availability and HTTP(S) source URL.");
  }
  return transaction(pool, async client => {
    await client.query(`
      INSERT INTO acd.source_vacancies (source_id, source_vacancy_key, payload)
      VALUES ($1, $2, $3::jsonb) ON CONFLICT (source_id, source_vacancy_key) DO NOTHING
    `, [sourceId, sourceKey, JSON.stringify({ title, company, sourceUrl, employerId: provenance?.employerId })]);
    await client.query(`
      INSERT INTO acd.editorial_discoveries (source_id, source_key) VALUES ($1, $2)
      ON CONFLICT (source_id, source_key) DO NOTHING
    `, [sourceId, sourceKey]);
    const { rows: [row] } = await client.query<{ id: string }>(
      "SELECT id FROM acd.editorial_discoveries WHERE source_id = $1 AND source_key = $2", [sourceId, sourceKey],
    );
    const caseId = `discovery:${row.id}`;
    await client.query("SELECT acd.lock_editorial_case($1)", [caseId]);
    const { rows: [identity] } = await client.query<{ employer_id: string | null }>(
      "SELECT payload->>'employerId' AS employer_id FROM acd.source_vacancies WHERE source_id = $1 AND source_vacancy_key = $2",
      [sourceId, sourceKey],
    );
    if (identity.employer_id && identity.employer_id !== provenance?.employerId) {
      throw new Error("Discovery source key is already bound to another canonical employer");
    }
    const classificationInput = { id: caseId, title, company, sourceUrl, employerId: provenance?.employerId, evidence: {
      summary: evidence.summary, aboutRole: evidence.aboutRole, responsibilities: evidence.responsibilities, requirements: evidence.requirements,
    } };
    const payload = { classificationInput, country, locationDisplay, applyUrl, deadlineDate, availability,
      investmentLegalReview, provenance, boardSection: "Jobs" };
    const { rows: [stored] } = await client.query<{ id: string; payload: typeof payload; previous_revision: string | null }>(`
      SELECT id, payload, previous_revision FROM acd.editorial_discovery_revisions
      WHERE discovery_id = $1 AND capture_key = $2
    `, [row.id, captureKey]);
    if (stored) {
      const storedPayload = canonicalJson(stored.payload);
      // Older sealed captures omitted the audit fields. Replay leaves them intact.
      const matchesLegacy = retainedListing !== undefined && stored.payload.provenance?.retainedListing === undefined
        && storedPayload === canonicalJson({ ...payload, provenance: { ...provenance, retainedListing: undefined } });
      if (stored.previous_revision !== previousRevisionId || (storedPayload !== canonicalJson(payload) && !matchesLegacy)) {
        throw new Error("Discovery capture key reused with conflicting data");
      }
      return { caseId, revisionId: stored.id, disposition: "already-exists" };
    }
    const { rows: [discovery] } = await client.query<{ current_revision: string | null; employer_id: string | null }>(`
      SELECT d.current_revision, r.payload#>>'{provenance,employerId}' AS employer_id
      FROM acd.editorial_discoveries d LEFT JOIN acd.editorial_discovery_revisions r ON r.id = d.current_revision
      WHERE d.id = $1
    `, [row.id]);
    if (discovery.employer_id && discovery.employer_id !== provenance?.employerId) {
      throw new Error("Discovery revision would change its canonical employer");
    }
    if (discovery.current_revision !== previousRevisionId) throw new Error("Discovery predecessor changed; refresh before importing");
    const { rows: [revision] } = await client.query<{ id: string }>(`
      INSERT INTO acd.editorial_discovery_revisions (discovery_id, capture_key, previous_revision, payload, source_revision)
      VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING id
    `, [row.id, captureKey, previousRevisionId, JSON.stringify(payload), `classification-v1:${jsonHash(classificationInput)}`]);
    await client.query("UPDATE acd.editorial_discoveries SET current_revision = $2 WHERE id = $1", [row.id, revision.id]);
    return { caseId, revisionId: revision.id, disposition: "created" };
  });
}
