import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Pool } from "pg";
import { transaction } from "./database.ts";

const tables = {
  schema_migrations: ["id"], employers: ["id"], sources: ["id"], runs: ["id"], source_checks: ["id"],
  vacancies: ["id"], duplicate_matches: ["id"], decisions: ["vacancy_id"], publication_manifests: ["id"],
  existing_listing_checks: ["id"], vacancy_freshness: ["source_id", "source_key"],
  research_imports: ["batch_run_id"], research_import_lineage: ["vacancy_id"], research_import_expired_findings: ["id"],
} as const;

type SqliteValue = string | number | bigint | null | Uint8Array;
type RecoveryRow = { table_name: string; row_key: string; payload: Record<string, SqliteValue> };

async function assertCheckpointed(path: string) {
  for (const suffix of ["-wal", "-journal"]) {
    const sidecar = await stat(path + suffix).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (sidecar?.size) throw new Error("Supply a closed, checkpointed SQLite backup without an active journal");
  }
}

function readArchivedRows(path: string) {
  // The local node:sqlite declaration predates readOnly and setReadBigInts.
  const Open = DatabaseSync as unknown as new (file: string, options: { readOnly: true }) => {
    prepare(sql: string): { setReadBigInts(on: boolean): void; all(): Record<string, SqliteValue>[] };
    close(): void;
  };
  const sqlite = new Open(path, { readOnly: true });
  try {
    if (sqlite.prepare("PRAGMA integrity_check").all()[0]?.integrity_check !== "ok") {
      throw new Error("SQLite integrity check failed");
    }
    const present = new Set(sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => row.name));
    if (!present.has("vacancies") || !present.has("decisions")) {
      throw new Error("The file does not contain the ACD SQLite vacancy and decision schema");
    }
    const rows: RecoveryRow[] = [];
    const counts: Record<string, number> = {};
    const missingTables: string[] = [];
    for (const [table, keys] of Object.entries(tables)) {
      if (!present.has(table)) {
        missingTables.push(table);
        continue;
      }
      const statement = sqlite.prepare(`SELECT * FROM "${table}"`);
      statement.setReadBigInts(true);
      const payloads = statement.all();
      counts[table] = payloads.length;
      for (const payload of payloads) {
        const key = keys.map(column => {
          const value = payload[column];
          if (typeof value !== "string" && typeof value !== "bigint") {
            throw new Error(`Missing original key for SQLite table ${table}`);
          }
          return String(value);
        });
        rows.push({ table_name: table, row_key: JSON.stringify(key), payload });
      }
    }
    return { rows, counts, missingTables };
  } finally {
    sqlite.close();
  }
}

const archiveJson = (value: unknown) => JSON.stringify(value, (_key, field: unknown) => {
  if (typeof field === "bigint") return Number.isSafeInteger(Number(field)) ? Number(field) : { sqliteInteger: field.toString() };
  if (field instanceof Uint8Array) return { sqliteBlob: Buffer.from(field).toString("base64") };
  return field;
});

/** Append-only recovery from an operator-supplied copy. No editorial decision is synthesized. */
export async function importLegacySqlite(pool: Pool, path: string, origin: string) {
  if (!origin.trim() || origin.length > 200) throw new Error("Supply a stable legacy origin");
  await assertCheckpointed(path);
  const before = await stat(path);
  const content = await readFile(path);
  const after = await stat(path);
  await assertCheckpointed(path);
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error("SQLite file changed during capture");
  const sha256 = createHash("sha256").update(content).digest("hex");
  const temporary = await mkdtemp(join(tmpdir(), "acd-sqlite-recovery-"));
  try {
    const copy = join(temporary, "snapshot.sqlite");
    await writeFile(copy, content, { mode: 0o600 });
    const { rows, counts, missingTables } = readArchivedRows(copy);
    return await transaction(pool, async client => {
      const { rows: [created] } = await client.query<{ id: string }>(`
        INSERT INTO acd.sqlite_recovery_archives (origin, sha256, counts, missing_tables)
        VALUES ($1, $2, $3::jsonb, $4::jsonb) ON CONFLICT (origin, sha256) DO NOTHING RETURNING id
      `, [origin, sha256, JSON.stringify(counts), JSON.stringify(missingTables)]);
      if (!created) {
        const { rows: [previous] } = await client.query<{ id: string }>(
          "SELECT id FROM acd.sqlite_recovery_archives WHERE origin = $1 AND sha256 = $2", [origin, sha256],
        );
        return { archiveId: previous.id, sha256, counts, missingTables, disposition: "already-exists" };
      }
      await client.query(`
        INSERT INTO acd.sqlite_recovery_rows (archive_id, table_name, row_key, payload)
        SELECT $1, table_name, row_key, payload FROM jsonb_to_recordset($2::jsonb)
          AS r(table_name text, row_key text, payload jsonb)
      `, [created.id, archiveJson(rows)]);
      return { archiveId: created.id, sha256, counts, missingTables, disposition: "recovered" };
    });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
