import type { Pool, PoolClient } from "pg";
import type { BoardSection, Opportunity } from "../../../src/types/index.ts";
import { publicationDay } from "../../../src/lib/job-freshness.ts";
import { transaction } from "./database.ts";
import { classificationInput, classificationRevision, jsonHash } from "./revisions.ts";

export const SNAPSHOT_IMPORT_LOCK = 1120302;
export const BOARD_SECTIONS = ["Jobs", "Programmes", "Open Applications"] as const;

export interface SourceSnapshot {
  sourceCommit: string;
  projectionDate: string;
  records: readonly Opportunity[];
  boards: Readonly<Record<BoardSection, readonly string[]>>;
  redirects: Readonly<Record<string, string>>;
}

export type SnapshotIdentity = { id: string; record_version: string };

export function prepareSnapshot(source: SourceSnapshot) {
  if (publicationDay(source.projectionDate) === null) throw new Error("Invalid projection date");
  const records = new Map(source.records.map(job => [job.id, job]));
  if (records.size !== source.records.length) throw new Error("Duplicate opportunity ID");
  if (new Set(source.records.map(job => job.slug)).size !== records.size) throw new Error("Duplicate opportunity slug");
  if (Object.keys(source.boards).length !== BOARD_SECTIONS.length) throw new Error("Invalid board section set");
  const memberships = BOARD_SECTIONS.flatMap(section =>
    source.boards[section].map((id, ordinal) => {
      if (records.get(id)?.boardSection !== section) throw new Error(`Invalid ${section} membership: ${id}`);
      return { section, id, ordinal };
    }),
  );
  return { source, memberships, hash: jsonHash(source) };
}

export async function findSnapshot(client: PoolClient, prepared: ReturnType<typeof prepareSnapshot>) {
  const { rows: [existing] } = await client.query<SnapshotIdentity>(
    "SELECT id, record_version FROM acd.board_snapshots WHERE source_commit = $1 AND payload_hash = $2",
    [prepared.source.sourceCommit, prepared.hash],
  );
  return existing;
}

export async function writeSnapshot(
  client: PoolClient,
  prepared: ReturnType<typeof prepareSnapshot>,
  reuse?: { parentId: string; ordinals: ReadonlyMap<string, number> },
): Promise<SnapshotIdentity> {
  const { source, hash, memberships } = prepared;
  const { rows: [created] } = await client.query<SnapshotIdentity>(`
    INSERT INTO acd.board_snapshots (source_commit, payload_hash, projection_date) VALUES ($1, $2, $3)
    ON CONFLICT (source_commit, payload_hash) DO NOTHING RETURNING id, record_version
  `, [source.sourceCommit, hash, source.projectionDate]);
  if (!created) {
    const existing = await findSnapshot(client, prepared);
    if (!existing) throw new Error("Conflicting snapshot unavailable; retry the import");
    return existing;
  }

  const revisions = source.records.flatMap((job, ordinal) => reuse?.ordinals.has(job.id) ? [] : [{
    id: job.id,
    ordinal,
    payload: job,
    input: classificationInput(job),
    revision: classificationRevision(job),
  }]);
  await client.query(`
    INSERT INTO acd.opportunities (id)
      SELECT value FROM jsonb_array_elements_text($1::jsonb) ORDER BY value
    ON CONFLICT (id) DO NOTHING
  `, [JSON.stringify(revisions.map(record => record.id))]);
  if (reuse?.ordinals.size) {
    await client.query(`
      INSERT INTO acd.opportunity_revisions
        (snapshot_id, opportunity_id, ordinal, payload, classification_input, classification_input_revision)
      SELECT $1, r.opportunity_id, copied.ordinal, r.payload, r.classification_input, r.classification_input_revision
      FROM acd.opportunity_revisions r
      JOIN jsonb_to_recordset($3::jsonb) AS copied(id text, ordinal integer) ON copied.id = r.opportunity_id
      WHERE r.snapshot_id = $2
    `, [created.id, reuse.parentId, JSON.stringify([...reuse.ordinals].map(([id, ordinal]) => ({ id, ordinal })))]);
  }
  await client.query(`
    INSERT INTO acd.opportunity_revisions
      (snapshot_id, opportunity_id, ordinal, payload, classification_input, classification_input_revision)
    SELECT $1, id, ordinal, payload, input, revision
    FROM jsonb_to_recordset($2::jsonb)
      AS row(id text, ordinal integer, payload jsonb, input jsonb, revision text)
  `, [created.id, JSON.stringify(revisions)]);
  await client.query(`
    INSERT INTO acd.board_memberships (snapshot_id, section, opportunity_id, ordinal)
    SELECT $1, section, id, ordinal
    FROM jsonb_to_recordset($2::jsonb) AS row(section text, id text, ordinal integer)
  `, [created.id, JSON.stringify(memberships)]);
  await client.query(`
    INSERT INTO acd.url_aliases (snapshot_id, original_slug, destination_slug)
    SELECT $1, key, value FROM jsonb_each_text($2::jsonb)
  `, [created.id, JSON.stringify(source.redirects)]);
  return created;
}

export async function importSnapshot(pool: Pool, source: SourceSnapshot) {
  const prepared = prepareSnapshot(source);
  return transaction(pool, async client => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [SNAPSHOT_IMPORT_LOCK]);
    return writeSnapshot(client, prepared);
  });
}

/** Explicit operator action. Importing or replaying a snapshot never activates it. */
export async function selectActiveSnapshot(pool: Pool, snapshotId: string): Promise<void> {
  await pool.query(`
    INSERT INTO acd.active_snapshot (snapshot_id) VALUES ($1)
    ON CONFLICT (singleton) DO UPDATE SET snapshot_id = EXCLUDED.snapshot_id
  `, [snapshotId]);
}
