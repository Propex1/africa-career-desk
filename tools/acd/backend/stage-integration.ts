import type { Pool } from "pg";
import type { Opportunity } from "../../../src/types/index.ts";
import { integratedCatalogue } from "./integrated-catalogue.ts";
import { syncSnapshot } from "./sync.ts";
import { reconcileSnapshot } from "./reconcile.ts";
import { readBatch } from "../../../src/lib/research-review.ts";
import { transaction } from "./database.ts";

// Trusted operator only. The website has no credential for this operation.
export async function stageIntegration(pool: Pool, commit: string, day: string, review: string) {
  const batch = readBatch(review);
  if (!batch || batch.day !== day || !/^[a-f0-9]{40}$/.test(commit)) throw Error("Invalid integration input");
  const {rows:[context]} = await pool.query(`SELECT snapshot_id FROM acd.active_snapshot
    WHERE current_database()='acd_preview' AND current_user='acd_preview_migrator'`);
  if (!context) throw Error("Expected selected protected test catalogue");
  const parent = context.snapshot_id;
  const {rows} = await pool.query<{payload:Opportunity}>(`SELECT payload FROM acd.opportunity_revisions
    WHERE snapshot_id=$1 ORDER BY ordinal`,[parent]);
  const source = integratedCatalogue(rows.map(row=>row.payload),commit,day);
  const next = await syncSnapshot(pool,source,parent);
  const report = await reconcileSnapshot(pool,next.id,source);
  if (!report.ok) throw Error("Catalogue failed reconciliation");
  await transaction(pool, async client => {
    await client.query("SELECT pg_advisory_xact_lock(1120302)");
    const check = await client.query("SELECT 1 FROM acd.active_snapshot WHERE snapshot_id=$1 FOR UPDATE",[parent]);
    if (!check.rowCount) throw Error("Concurrent preview change");
    await client.query(`INSERT INTO acd.preview_research_batches(reviewed_on,payload)
      SELECT $1,$2::jsonb WHERE NOT EXISTS(SELECT FROM acd.preview_research_batches WHERE payload=$2::jsonb)`,
      [day,JSON.stringify(batch)]);
  });
  return {parent,report,drafts:batch.drafts.length};
}
