import type { Pool } from "pg";
import type { OpportunityQuery } from "../../../src/contracts/acd-v2.ts";
import type { BoardSection, Opportunity } from "../../../src/types/index.ts";
import { getApprovedCareerClassification } from "../../../src/lib/career-classification.ts";
import { EMPTY_JOB_BOARD_FILTERS } from "../../../src/lib/job-board-state.ts";
import { filterJobsForBoard } from "../../../src/lib/job-filters.ts";
import { newestJobs, publicationDay, visibleOnBoard } from "../../../src/lib/job-freshness.ts";
import { transaction } from "./database.ts";
import { canonicalJson, classificationInput, classificationRevision } from "./revisions.ts";
import { BOARD_SECTIONS, prepareSnapshot, type SourceSnapshot } from "./snapshot.ts";
import { queryPublishedJobs } from "./storage.ts";

const causes = {
  staging: "Snapshot has no staging ledger entry; stage the exact source before reconciling",
  provenance: "Snapshot was built from another source commit, date, or payload",
  records: "Catalogue row is missing, unexpected, or was transformed during import",
  recordOrder: "Snapshot record ordinals differ from the source projection",
  classification: "Stored input or revision differs from the canonical classification evidence",
  boards: "Board membership or ordinal differs from the source export",
  redirects: "Redirect source or destination differs from the publishing catalogue",
  visibility: "The database public projection differs from source board visibility or metadata",
  queries: "Search, filters, sort or underlying public rows differ",
} as const;

type Scope = keyof typeof causes;

export interface ReconciliationReport {
  version: 1;
  snapshotId: string;
  sourceCommit: string;
  projectionDate: string;
  sourceHash: string;
  ok: boolean;
  checks: Record<Scope, { matched: number; mismatched: number }>;
  discrepancies: { scope: Scope; key: string; fields?: string[]; likelyCause: string }[];
}

export async function reconcileSnapshot(pool: Pool, snapshotId: string, source: SourceSnapshot): Promise<ReconciliationReport> {
  const prepared = prepareSnapshot(JSON.parse(canonicalJson(source)) as SourceSnapshot);
  const expected = prepared.source;
  return transaction(pool, async client => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    const { rows: [snapshot] } = await client.query<{
      source_commit: string; projection_date: string; payload_hash: string; staged: boolean;
    }>(`
      SELECT b.source_commit, to_char(b.projection_date, 'YYYY-MM-DD') AS projection_date, b.payload_hash, s.snapshot_id IS NOT NULL AS staged
      FROM acd.board_snapshots b LEFT JOIN acd.snapshot_syncs s ON s.snapshot_id = b.id WHERE b.id = $1
    `, [snapshotId]);
    const checks = Object.fromEntries(Object.keys(causes).map(scope => [scope, { matched: 0, mismatched: 0 }])) as ReconciliationReport["checks"];
    const report: ReconciliationReport = {
      version: 1, snapshotId, sourceCommit: expected.sourceCommit, projectionDate: expected.projectionDate,
      sourceHash: prepared.hash, ok: true, checks, discrepancies: [],
    };
    const compare = (scope: Scope, key: string, left: unknown, right: unknown, fields?: string[]) => {
      if (canonicalJson(left) === canonicalJson(right)) {
        checks[scope].matched++;
        return;
      }
      checks[scope].mismatched++;
      report.ok = false;
      report.discrepancies.push({ scope, key, fields, likelyCause: causes[scope] });
    };
    compare("staging", "ledger", true, snapshot?.staged);
    compare("provenance", "source_commit", expected.sourceCommit, snapshot?.source_commit);
    compare("provenance", "projection_date", expected.projectionDate, snapshot?.projection_date);
    compare("provenance", "payload_hash", prepared.hash, snapshot?.payload_hash);

    const { rows: revisions } = await client.query<{
      opportunity_id: string; ordinal: number; payload: Opportunity;
      classification_input: unknown; classification_input_revision: string;
    }>(`
      SELECT opportunity_id, ordinal, payload, classification_input, classification_input_revision
      FROM acd.opportunity_revisions WHERE snapshot_id = $1 ORDER BY ordinal
    `, [snapshotId]);
    const records = new Map(expected.records.map(record => [record.id, record]));
    const byId = new Map(revisions.map(row => [row.opportunity_id, row]));
    for (const id of [...new Set([...records.keys(), ...byId.keys()])].sort()) {
      const sourceRow = records.get(id);
      const databaseRow = byId.get(id);
      const fields = sourceRow && databaseRow
        ? [...new Set([...Object.keys(sourceRow), ...Object.keys(databaseRow.payload)])].filter(field =>
          canonicalJson(sourceRow[field as keyof Opportunity]) !== canonicalJson(databaseRow.payload[field as keyof Opportunity]),
        ).sort()
        : undefined;
      compare("records", id, sourceRow, databaseRow?.payload, fields);
      if (sourceRow && databaseRow) {
        compare("classification", id, [classificationInput(sourceRow), classificationRevision(sourceRow)],
          [databaseRow.classification_input, databaseRow.classification_input_revision]);
      }
    }
    compare("recordOrder", "catalogue", expected.records.map((record, ordinal) => [record.id, ordinal]),
      revisions.map(row => [row.opportunity_id, row.ordinal]));

    const { rows: memberships } = await client.query<{ section: BoardSection; ordinal: number; opportunity_id: string }>(
      "SELECT section, ordinal, opportunity_id FROM acd.board_memberships WHERE snapshot_id = $1 ORDER BY section, ordinal", [snapshotId],
    );
    for (const section of BOARD_SECTIONS) {
      compare("boards", section, expected.boards[section].map((id, ordinal) => [id, ordinal]),
        memberships.filter(row => row.section === section).map(row => [row.opportunity_id, row.ordinal]));
    }
    const { rows: aliases } = await client.query<{ original_slug: string; destination_slug: string }>(
      "SELECT original_slug, destination_slug FROM acd.url_aliases WHERE snapshot_id = $1", [snapshotId],
    );
    const redirects = new Map(aliases.map(row => [row.original_slug, row.destination_slug]));
    for (const slug of [...new Set([...Object.keys(expected.redirects), ...redirects.keys()])].sort()) {
      compare("redirects", slug, Object.hasOwn(expected.redirects, slug) ? expected.redirects[slug] : undefined, redirects.get(slug));
    }

    // The website's detail route is based on the Jobs export. It does not use the
    // board's additional display-date filter; query probes below exercise that filter.
    const publicSource = expected.boards.Jobs.map(id => {
      const { careerClassification, ...job } = records.get(id)!;
      const approved = getApprovedCareerClassification(careerClassification);
      return approved ? { ...job, careerClassification: approved } : job;
    });
    const { rows: shadow } = await client.query<{ payload: Opportunity; classification_input_revision: string }>(`
      SELECT payload, classification_input_revision FROM acd.shadow_public_jobs WHERE snapshot_id = $1 ORDER BY ordinal
    `, [snapshotId]);
    compare("visibility", "public Jobs detail IDs", publicSource.map(job => job.id), shadow.map(row => row.payload.id));
    const publicById = new Map(shadow.map(row => [row.payload.id, row]));
    for (const job of publicSource) compare("visibility", job.id, [job, classificationRevision(job)],
      [publicById.get(job.id)?.payload, publicById.get(job.id)?.classification_input_revision]);
    for (const [name, query] of queryProbes(publicSource, expected.projectionDate)) {
      const filtered = filterJobsForBoard(publicSource.filter(job => visibleOnBoard(job, query.asOfDate)), query.filters, query.search);
      const reference = query.sort === "recent" ? newestJobs(filtered) : query.sort === "deadline"
        ? filtered.sort((a, b) => (publicationDay(a.deadlineDate) ?? Infinity) - (publicationDay(b.deadlineDate) ?? Infinity))
        : filtered;
      const actual = queryPublishedJobs(shadow.map(row => row.payload), query);
      compare("queries", name, reference.map(job => job.id), actual.map(job => job.id));
    }

    // A comparison against a different checkout must not overwrite the original
    // reconciliation. When provenance matches, any discrepancy revokes eligibility.
    if (snapshot?.staged && checks.provenance.mismatched === 0) {
      // Match the lock order of selection and serialize a report change with
      // proposals that hold a shared lock on the selected pointer.
      await client.query("SELECT snapshot_id FROM acd.active_snapshot WHERE singleton FOR UPDATE");
      await client.query(`
        UPDATE acd.snapshot_syncs SET reconciliation = $2::jsonb, reconciled_at = now()
        WHERE snapshot_id = $1
      `, [snapshotId, JSON.stringify(report)]);
    }
    return report;
  });
}

function queryProbes(jobs: readonly Opportunity[], asOfDate: string) {
  type Query = Omit<OpportunityQuery, "limit" | "cursor">;
  const base: Query = { filters: EMPTY_JOB_BOARD_FILTERS, search: "", asOfDate, sort: "curated" };
  const queries = new Map<string, Query>([
    ["curated", base], ["recent", { ...base, sort: "recent" }], ["deadline", { ...base, sort: "deadline" }],
    ["unclassified", { ...base, filters: { ...base.filters, career: ["unclassified"] } }],
  ]);
  const example = jobs.find(job => visibleOnBoard(job, asOfDate));
  if (example) {
    queries.set("company search", { ...base, search: example.company.toUpperCase() });
    queries.set("role and country", { ...base, filters: {
      ...base.filters, roleType: [example.roleType], country: example.country ? [example.country] : [],
    } });
  }
  for (const job of jobs) {
    const classification = job.careerClassification;
    if (classification) {
      queries.set(`taxonomy:${classification.subcategoryId}`, { ...base, filters: {
        ...base.filters, career: [classification.subcategoryId],
      }, search: classification.jobFunction });
    }
  }
  return queries;
}
