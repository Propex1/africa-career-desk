import type { Pool } from "pg";
import { reconcileSnapshot } from "./reconcile.ts";
import { prepareSnapshot, type SourceSnapshot } from "./snapshot.ts";
import { syncSnapshot, type SyncDecisions } from "./sync.ts";

/** Repeatable operator job. It records attempts and never updates the selected pointer. */
export async function runShadowCycle(
  pool: Pool,
  source: SourceSnapshot,
  decisions?: SyncDecisions,
  checkAncestry?: (parentCommit: string) => void,
) {
  const { rows: [parent] } = await pool.query<{ id: string; source_commit: string; payload_hash: string }>(`
    SELECT b.id, b.source_commit, b.payload_hash FROM acd.active_snapshot a
    JOIN acd.board_snapshots b ON b.id = a.snapshot_id WHERE a.singleton
  `);
  const { rows: [{ id: attemptId }] } = await pool.query<{ id: string }>(`
    INSERT INTO acd.shadow_cycle_attempts (source_commit, projection_date, parent_snapshot_id, outcome)
    VALUES ($1, $2, $3, 'running') RETURNING id
  `, [source.sourceCommit, source.projectionDate, parent?.id ?? null]);
  let snapshotId: string | null = null;
  let step = "validate-source";
  try {
    const prepared = prepareSnapshot(source);
    if (parent) checkAncestry?.(parent.source_commit);
    const alreadySelected = parent?.source_commit === source.sourceCommit && parent.payload_hash === prepared.hash;
    step = "stage";
    snapshotId = alreadySelected ? parent.id : (await syncSnapshot(pool, source, parent?.id ?? null, decisions)).id;
    step = "reconcile";
    const report = await reconcileSnapshot(pool, snapshotId, source);
    const outcome = report.ok ? (alreadySelected ? "already-selected" : "staged") : "mismatch";
    await finish(pool, attemptId, outcome, snapshotId, report.ok ? null : "reconciliation-mismatch", report.discrepancies.length);
    return { attemptId, parentId: parent?.id ?? null, snapshotId, outcome, report };
  } catch (error) {
    const problem = error as Error & { code?: string };
    const code = `${step}:${problem.code ?? "invalid-input-or-source"}`;
    await finish(pool, attemptId, "failed", snapshotId, code, null);
    return { attemptId, parentId: parent?.id ?? null, snapshotId, outcome: "failed" as const, error: { code, message: problem.message } };
  }
}

async function finish(
  pool: Pool, id: string, outcome: string, snapshotId: string | null, code: string | null, discrepancies: number | null,
) {
  await pool.query(`
    UPDATE acd.shadow_cycle_attempts SET outcome = $2, snapshot_id = $3, issue_code = $4, discrepancies = $5,
      finished_at = clock_timestamp() WHERE id = $1
  `, [id, outcome, snapshotId, code, discrepancies]);
}

export async function shadowStatus(pool: Pool) {
  const { rows } = await pool.query(`
    SELECT id, source_commit, projection_date, parent_snapshot_id, snapshot_id, outcome,
           issue_code, discrepancies, started_at, finished_at
    FROM acd.shadow_cycle_attempts ORDER BY started_at DESC, id LIMIT 30
  `);
  return rows;
}
