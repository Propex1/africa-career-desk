import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { localPool } from "./local.ts";

export type RestrictedRole = "acd_phase1_reader" | "acd_phase1_proposer" | "acd_phase1_history_reader" | "acd_phase3_editor"
  | "acd_candidate_service" | "acd_candidate_alert_worker" | "acd_employer_intake" | "acd_employer_operator"
  | "acd_local_authenticator";

export async function restrictedLogin(admin: Pool, role: RestrictedRole, actorId?: string, databaseUrl = process.env.ACD_PHASE1_DATABASE_URL) {
  const username = `phase1_test_${randomBytes(12).toString("hex")}`;
  const password = randomBytes(24).toString("hex");
  const url = new URL(databaseUrl!);
  url.username = username;
  url.password = password;
  const formatRole = async (format: string, args: string[]) => {
    const params = args.map((_, i) => `$${i + 2}::text`).join(", ");
    const { rows: [row] } = await admin.query<{ statement: string }>(
      `SELECT format($1::text, ${params}) AS statement`, [format, ...args],
    );
    await admin.query(row.statement);
  };
  await formatRole("CREATE ROLE %I LOGIN PASSWORD %L IN ROLE %I", [username, password, role]);
  if (role === "acd_local_authenticator") {
    await formatRole("ALTER ROLE %I SET search_path TO acd_local_auth, pg_catalog", [username]);
  }
  const pool = localPool(url.toString());
  const principals = role === "acd_phase3_editor" ? "editor_principals" : "proposal_principals";
  try {
    if (actorId) {
      await admin.query(`INSERT INTO acd.${principals} SELECT oid, $2 FROM pg_roles WHERE rolname = $1`, [username, actorId]);
    }
    const { rows: [identity] } = await pool.query(
      "SELECT session_user AS login, current_user AS role, rolsuper FROM pg_roles WHERE rolname = session_user",
    );
    assert.deepEqual(identity, { login: username, role: username, rolsuper: false });
  } catch (error) {
    await pool.end();
    throw error;
  }
  return {
    pool,
    async close() {
      await pool.end();
      if (actorId) await admin.query(
        `DELETE FROM acd.${principals} WHERE login_oid = (SELECT oid FROM pg_roles WHERE rolname = $1)`, [username],
      );
      await formatRole("DROP ROLE %I", [username]);
    },
  };
}
