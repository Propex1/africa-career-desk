import type { Pool } from "pg";
import { publicationDay } from "../../../src/lib/job-freshness.ts";
import type { Opportunity } from "../../../src/types/index.ts";
import { transaction } from "./database.ts";
import { classificationRevision, jsonHash, canonicalJson } from "./revisions.ts";
import { BOARD_SECTIONS, SNAPSHOT_IMPORT_LOCK, findSnapshot, prepareSnapshot, writeSnapshot, type SourceSnapshot } from "./snapshot.ts";

export interface SyncDecisions {
  readonly withdrawMissing: Readonly<Record<string, string>>;
  readonly reopen: Readonly<Record<string, string>>;
}

const NO_DECISIONS: SyncDecisions = { withdrawMissing: {}, reopen: {} };

function decisionsFrom(input: SyncDecisions): SyncDecisions {
  if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).some(key => key !== "withdrawMissing" && key !== "reopen")) {
    throw new Error("Expected an object with withdrawMissing and reopen decisions");
  }
  const collect = (kind: keyof SyncDecisions) => {
    const decisions = input[kind];
    if (!decisions || typeof decisions !== "object" || Array.isArray(decisions) ||
      Object.entries(decisions).some(([id, reason]) => !id.trim() || typeof reason !== "string" || !reason.trim())) {
      throw new Error(`Expected non-empty opportunity IDs and reasons in ${kind}`);
    }
    return Object.assign(Object.create(null), decisions) as Record<string, string>;
  };
  return { withdrawMissing: collect("withdrawMissing"), reopen: collect("reopen") };
}

const unavailable = (job: Opportunity) =>
  job.publicationStatus === "removed" || job.lifecycleStatus === "closed" ||
  (job.boardSection === "Jobs" && job.status !== "Active");

function expired(job: Opportunity, date: string) {
  const deadline = publicationDay(job.deadlineDate);
  return deadline !== null && deadline < publicationDay(date)!;
}

type PriorRecord = Pick<Opportunity, "id" | "slug" | "publishedAt" | "firstSeenAt">;

/** Stage a complete projected source catalogue against an explicit predecessor. */
export async function syncSnapshot(
  pool: Pool,
  source: SourceSnapshot,
  parentId: string | null,
  approvals: SyncDecisions = NO_DECISIONS,
) {
  const prepared = prepareSnapshot(JSON.parse(canonicalJson(source)) as SourceSnapshot);
  const candidate = prepared.source;
  const decisions = decisionsFrom(approvals);
  return transaction(pool, async client => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [SNAPSHOT_IMPORT_LOCK]);
    const existing = await findSnapshot(client, prepared);
    if (existing) {
      const { rows: [ledger] } = await client.query<{ parent_snapshot_id: string | null; decisions: SyncDecisions }>(
        "SELECT parent_snapshot_id, decisions FROM acd.snapshot_syncs WHERE snapshot_id = $1", [existing.id],
      );
      if (ledger) {
        if (ledger.parent_snapshot_id !== parentId || canonicalJson(ledger.decisions) !== canonicalJson(decisions)) {
          throw new Error("Snapshot already staged with different lineage or decisions");
        }
        return existing;
      }
      if (parentId) throw new Error("A legacy import can only be staged as the initial snapshot");
    }

    const { rows: [parent] } = await client.query<{ projection_date: string }>(`
      SELECT to_char(b.projection_date, 'YYYY-MM-DD') AS projection_date
      FROM acd.board_snapshots b JOIN acd.snapshot_syncs s ON s.snapshot_id = b.id WHERE b.id = $1
    `, [parentId]);
    if (parentId && !parent) throw new Error("Unknown or unstaged parent snapshot");
    if (parent && candidate.projectionDate < parent.projection_date) throw new Error("Source projection predates the predecessor");
    if (!parentId && (await client.query("SELECT 1 FROM acd.active_snapshot")).rowCount) {
      throw new Error("Supply the selected snapshot as a predecessor");
    }
    const { rows: previous } = await client.query<{ payload: Opportunity }>(
      "SELECT payload FROM acd.opportunity_revisions WHERE snapshot_id = $1 ORDER BY ordinal", [parentId],
    );
    const { rows: previousBoards } = await client.query<{ section: string; opportunity_id: string }>(
      "SELECT section, opportunity_id FROM acd.board_memberships WHERE snapshot_id = $1 ORDER BY section, ordinal", [parentId],
    );
    const { rows: history } = await client.query<PriorRecord & { listed: boolean; input_revision: string }>(`
      WITH RECURSIVE lineage(snapshot_id, depth) AS (
        SELECT $1::uuid, 0 WHERE $1::uuid IS NOT NULL
        UNION ALL
        SELECT s.parent_snapshot_id, l.depth + 1 FROM lineage l
        JOIN acd.snapshot_syncs s USING (snapshot_id) WHERE s.parent_snapshot_id IS NOT NULL
      )
      SELECT r.opportunity_id AS id, r.payload->>'slug' AS slug,
             r.payload->>'publishedAt' AS "publishedAt", r.payload->>'firstSeenAt' AS "firstSeenAt",
             r.classification_input_revision AS input_revision,
             EXISTS (SELECT 1 FROM acd.board_memberships m
                     WHERE m.snapshot_id = l.snapshot_id AND m.opportunity_id = r.opportunity_id) AS listed
      FROM lineage l JOIN acd.opportunity_revisions r USING (snapshot_id)
      ORDER BY l.depth DESC
    `, [parentId]);

    const identity = new Map<string, PriorRecord>();
    const historicalSlugs = new Map<string, string>();
    const lastInput = new Map<string, string>();
    const everListed = new Set<string>();
    for (const row of history) {
      historicalSlugs.set(row.slug, row.id);
      lastInput.set(row.id, row.input_revision);
      if (row.listed) everListed.add(row.id);
      const prior = identity.get(row.id);
      identity.set(row.id, {
        id: row.id, slug: prior?.slug ?? row.slug, publishedAt: prior?.publishedAt ?? row.publishedAt,
        firstSeenAt: prior?.firstSeenAt ?? row.firstSeenAt,
      });
    }
    const priorRecords = new Map(previous.map(({ payload }) => [payload.id, payload]));
    const wasListed = new Set(previousBoards.map(row => row.opportunity_id));
    const nowListed = new Set(prepared.memberships.map(row => row.id));
    const candidateIds = new Set(candidate.records.map(job => job.id));
    const unchanged = new Map<string, number>();
    const applied = { withdrawMissing: new Set<string>(), reopen: new Set<string>() };
    const changes: {
      id: string; kind: string; before: string | null; after: string | null; classificationInputChanged: boolean;
    }[] = [];

    for (const [ordinal, job] of candidate.records.entries()) {
      const anchor = identity.get(job.id);
      const before = priorRecords.get(job.id);
      const slugOwner = historicalSlugs.get(job.slug);
      if (slugOwner && slugOwner !== job.id) throw new Error(`Historical slug belongs to ${slugOwner}: ${job.slug}`);
      if (anchor && (anchor.slug !== job.slug || (anchor.publishedAt && anchor.publishedAt !== job.publishedAt)
        || (anchor.firstSeenAt && anchor.firstSeenAt !== job.firstSeenAt))) {
        throw new Error(`Stable slug or original dates changed for ${job.id}`);
      }
      if (nowListed.has(job.id) && unavailable(job)) {
        throw new Error(`Unavailable opportunity is still listed: ${job.id}`);
      }
      const reopened = !!anchor && !unavailable(job) && (
        !before || unavailable(before) ||
        (nowListed.has(job.id) && ((!wasListed.has(job.id) && everListed.has(job.id)) ||
          (expired(before, parent.projection_date) && !expired(job, candidate.projectionDate))))
      );
      if (reopened) {
        if (!Object.hasOwn(decisions.reopen, job.id)) throw new Error(`Explicit reopening required for ${job.id}`);
        applied.reopen.add(job.id);
      }
      const afterHash = jsonHash(job);
      const beforeHash = before ? jsonHash(before) : null;
      if (beforeHash === afterHash) unchanged.set(job.id, ordinal);
      if (reopened || beforeHash !== afterHash) {
        changes.push({
          id: job.id,
          kind: reopened ? "reopened" : !before ? (anchor ? "reintroduced" : "added")
            : !unavailable(before) && unavailable(job) ? "withdrawn" : "updated",
          before: beforeHash, after: afterHash,
          classificationInputChanged: lastInput.get(job.id) !== classificationRevision(job),
        });
      }
    }
    for (const [id, before] of priorRecords) {
      if (candidateIds.has(id)) continue;
      if (!Object.hasOwn(decisions.withdrawMissing, id)) throw new Error(`Explicit withdrawal required for missing ${id}`);
      applied.withdrawMissing.add(id);
      changes.push({ id, kind: "missing", before: jsonHash(before), after: null, classificationInputChanged: false });
    }
    for (const kind of ["withdrawMissing", "reopen"] as const) {
      for (const id of Object.keys(decisions[kind])) {
        if (!applied[kind].has(id)) throw new Error(`Unused ${kind} decision for ${id}`);
      }
    }

    const boardChanges = BOARD_SECTIONS.filter(section => canonicalJson(candidate.boards[section]) !== canonicalJson(
      previousBoards.filter(row => row.section === section).map(row => row.opportunity_id),
    ));
    // Stage the exact Phase 1 import in place. Reconciliation must still verify
    // its actual rows against the source before the ID can be selected again.
    const snapshot = existing ?? await writeSnapshot(client, prepared, parentId ? { parentId, ordinals: unchanged } : undefined);
    await client.query(`
      INSERT INTO acd.snapshot_syncs (snapshot_id, parent_snapshot_id, decisions, changes)
      VALUES ($1, $2, $3::jsonb, $4::jsonb)
    `, [snapshot.id, parentId, JSON.stringify(decisions), JSON.stringify({ records: changes, reused: unchanged.size, boardChanges })]);
    return snapshot;
  });
}
