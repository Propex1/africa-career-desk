import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "pg";
import type { ClassificationProposal } from "../../../src/contracts/acd-v2.ts";
import { dailyShadowReport } from "./daily-shadow.ts";
import { editorialWorkflow } from "./editorial.ts";
import { localPool } from "./local.ts";
import { postgresProposalStore } from "./storage.ts";
import { restrictedLogin } from "./test-db.ts";

const preserved = [
  "schema_migrations", "board_snapshots", "opportunities", "opportunity_revisions", "board_memberships",
  "url_aliases", "source_vacancies", "classification_proposals", "active_snapshot", "taxonomy_registry", "snapshot_syncs",
  "editorial_discoveries", "editorial_discovery_revisions", "editorial_proposals", "editorial_decisions",
  "sqlite_recovery_archives", "sqlite_recovery_rows", "shadow_cycle_attempts", "editorial_inference_claims",
  "daily_shadow_runs", "daily_shadow_items", "daily_shadow_inference_control", "daily_shadow_morning_checks",
  "employer_enquiries", "employer_editorial_links",
] as const;

async function catalogueDigest(pool: Pool) {
  const digests = [];
  for (const table of preserved) {
    const { rows: [relation] } = await pool.query<{ present: boolean }>("SELECT to_regclass($1) IS NOT NULL AS present", ["acd." + table]);
    if (!relation.present) continue;
    const { rows: [row] } = await pool.query(`
      SELECT count(*)::int AS count, encode(sha256(convert_to(
        coalesce(string_agg(body, chr(10) ORDER BY body), ''), 'UTF8')), 'hex') AS sha256
      FROM (SELECT to_jsonb(r)::text AS body FROM acd.${table} r) records
    `);
    digests.push({ table, ...row });
  }
  const { rows: [sequence] } = await pool.query("SELECT last_value, is_called FROM acd.board_snapshots_record_version_seq");
  return { digests, sequence };
}

test("restored Phase 2 catalogue, audit data and privileges", async t => {
  const restoreUrl = process.env.ACD_PHASE2_RESTORED_URL;
  if (!restoreUrl || new URL(restoreUrl).port === new URL(process.env.ACD_PHASE1_DATABASE_URL!).port) {
    throw new Error("Set ACD_PHASE2_RESTORED_URL to a different disposable PostgreSQL instance");
  }
  const source = localPool();
  const restored = localPool(restoreUrl);
  const logins: Awaited<ReturnType<typeof restrictedLogin>>[] = [];
  t.after(async () => {
    try {
      for (const login of logins) await login.close();
    } finally {
      await Promise.all([source.end(), restored.end()]);
    }
  });
  const before = await catalogueDigest(source);
  assert.deepEqual(await catalogueDigest(restored), before);
  const { rows: [bindings] } = await restored.query("SELECT count(*)::int AS count FROM acd.proposal_principals");
  assert.equal(bindings.count, 0);
  const reader = await restrictedLogin(restored, "acd_phase1_reader", undefined, restoreUrl);
  logins.push(reader);
  const history = await restrictedLogin(restored, "acd_phase1_history_reader", undefined, restoreUrl);
  logins.push(history);
  const proposer = await restrictedLogin(restored, "acd_phase1_proposer", undefined, restoreUrl);
  logins.push(proposer);
  const expected = await source.query("SELECT * FROM acd.public_jobs ORDER BY ordinal");
  if (expected.rowCount) {
    await assert.rejects(restored.query("DELETE FROM acd.active_snapshot"), { code: "55000" });
    const { rows: [legacy] } = await restored.query<{ id: string }>(`
      SELECT b.id FROM acd.board_snapshots b LEFT JOIN acd.snapshot_syncs s ON s.snapshot_id = b.id
      WHERE s.snapshot_id IS NULL LIMIT 1
    `);
    if (legacy) await assert.rejects(restored.query(
      "UPDATE acd.active_snapshot SET snapshot_id = $1", [legacy.id],
    ), { code: /^(23503|55000)$/ });
  }
  assert.deepEqual((await reader.pool.query("SELECT * FROM acd.public_jobs ORDER BY ordinal")).rows, expected.rows);
  await assert.rejects(reader.pool.query("SELECT payload FROM acd.opportunity_revisions"), { code: "42501" });
  await assert.rejects(reader.pool.query("SELECT * FROM acd.shadow_public_jobs"), { code: "42501" });
  await assert.rejects(reader.pool.query("DELETE FROM acd.active_snapshot"), { code: "42501" });
  assert.equal((await history.pool.query("SELECT count(*)::int AS count FROM acd.opportunity_revisions")).rows[0].count,
    before.digests.find(row => row.table === "opportunity_revisions")?.count);
  await assert.rejects(history.pool.query("DELETE FROM acd.opportunity_revisions"), { code: "42501" });
  await assert.rejects(proposer.pool.query("INSERT INTO acd.classification_proposals DEFAULT VALUES"), { code: "42501" });
  await assert.rejects(proposer.pool.query("SELECT * FROM acd.save_proposal('{}'::jsonb, 'unbound')"), { code: "42501" });
  const { rows: [saved] } = await restored.query<{
    actor_id: string; proposal: ClassificationProposal; idempotency_key: string; id: string;
  }>("SELECT actor_id, proposal, idempotency_key, id FROM acd.classification_proposals WHERE validated_login IS NOT NULL LIMIT 1");
  if (saved) {
    const bound = await restrictedLogin(restored, "acd_phase1_proposer", saved.actor_id, restoreUrl);
    logins.push(bound);
    assert.deepEqual(await postgresProposalStore(bound.pool).saveProposal(saved.proposal, saved.idempotency_key),
      { proposalId: saved.id, disposition: "already-exists" });
  }
  if (before.digests.some(row => row.table === "editorial_decisions")) {
    const { rows: [editorBindings] } = await restored.query("SELECT count(*)::int AS count FROM acd.editor_principals");
    assert.equal(editorBindings.count, 0);
    const unboundEditor = await restrictedLogin(restored, "acd_phase3_editor", undefined, restoreUrl);
    logins.push(unboundEditor);
    await assert.rejects(editorialWorkflow(unboundEditor.pool).queue(null), { code: "42501" });
    if (before.digests.some(row => row.table === "daily_shadow_morning_checks")) {
      for (const { pool } of [reader, history, proposer, unboundEditor]) {
        await assert.rejects(pool.query("SELECT * FROM acd.daily_shadow_morning_checks"), { code: "42501" });
      }
      const { rows: days } = await restored.query<{ day: string }>(
        "SELECT DISTINCT day::text AS day FROM acd.daily_shadow_morning_checks ORDER BY day",
      );
      for (const { day } of days) {
        const asOf = new Date(day + "T07:10:00Z");
        asOf.setUTCDate(asOf.getUTCDate() + 1);
        assert.deepEqual(await dailyShadowReport(restored, day, asOf), await dailyShadowReport(source, day, asOf));
      }
    }
    const { rows: [decision] } = await restored.query<{ case_id: string; actor_id: string; id: string }>(
      "SELECT case_id, actor_id, id FROM acd.editorial_decisions LIMIT 1",
    );
    if (decision) {
      const boundEditor = await restrictedLogin(restored, "acd_phase3_editor", decision.actor_id, restoreUrl);
      logins.push(boundEditor);
      const inspection = await editorialWorkflow(boundEditor.pool).inspect(decision.case_id);
      assert.ok(inspection?.decisions.some(row => row.id === decision.id));
      await assert.rejects(boundEditor.pool.query("INSERT INTO acd.editorial_decisions DEFAULT VALUES"), { code: "42501" });
    }
  }
  t.diagnostic(JSON.stringify({
    restoredCounts: Object.fromEntries(before.digests.map(row => [row.table, row.count])),
    publicJobs: expected.rowCount,
  }));
});
