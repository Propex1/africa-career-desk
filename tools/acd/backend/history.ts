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
  batches: ["id"], batch_employers: ["batch_id", "employer_id"], employer_research: ["batch_id", "employer_id"],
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
    const unmappedTables = [...present].filter(name => typeof name === "string" && !name.startsWith("sqlite_")
      && !Object.hasOwn(tables, name)).sort();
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
    return { rows, counts, missingTables, unmappedTables };
  } finally {
    sqlite.close();
  }
}

const archiveJson = (value: unknown) => JSON.stringify(value, (_key, field: unknown) => {
  if (typeof field === "bigint") return Number.isSafeInteger(Number(field)) ? Number(field) : { sqliteInteger: field.toString() };
  if (field instanceof Uint8Array) return { sqliteBlob: Buffer.from(field).toString("base64") };
  return field;
});

async function captureLegacySqlite(path: string) {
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
    return { sha256, ...readArchivedRows(copy) };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** Inspect a checkpointed copy without connecting to PostgreSQL or attributing SQLite decisions to an actor. */
export async function inspectLegacySqlite(path: string) {
  const { sha256, rows, counts, missingTables, unmappedTables } = await captureLegacySqlite(path);
  const decisions = rows.filter(row => row.table_name === "decisions");
  const duplicates = rows.filter(row => row.table_name === "duplicate_matches");
  const undecided = new Set(rows.filter(row => row.table_name === "vacancies").map(row => row.payload.id));
  decisions.forEach(row => undecided.delete(row.payload.vacancy_id));
  const byValue = (records: RecoveryRow[], field: string) => {
    const values = new Map<string, number>();
    for (const { payload } of records) {
      const key = String(payload[field] ?? "(missing)");
      values.set(key, (values.get(key) ?? 0) + 1);
    }
    return Object.fromEntries([...values].sort(([left], [right]) => left.localeCompare(right)));
  };
  return { sha256, counts, missingTables, unmappedTables, savedDecisionActions: byValue(decisions, "action"),
    vacanciesWithoutSavedDecision: undecided.size, duplicateMatchesByKind: byValue(duplicates, "kind"),
    vacanciesWithDuplicateEvidence: new Set(duplicates.map(row => row.payload.vacancy_id)).size };
}

/** Append-only recovery from an operator-supplied copy. No editorial decision is synthesized. */
export async function importLegacySqlite(pool: Pool, path: string, origin: string) {
  if (!origin.trim() || origin.length > 200) throw new Error("Supply a stable legacy origin");
  const { sha256, rows, counts, missingTables, unmappedTables } = await captureLegacySqlite(path);
  if (unmappedTables.length) throw new Error(`Reconcile SQLite archive tables before importing: ${unmappedTables.join(", ")}`);
  return transaction(pool, async client => {
    const { rows: [created] } = await client.query<{ id: string }>(`
      INSERT INTO acd.sqlite_recovery_archives (origin, sha256, counts, missing_tables)
      VALUES ($1, $2, $3::jsonb, $4::jsonb) ON CONFLICT (origin, sha256) DO NOTHING RETURNING id
    `, [origin, sha256, JSON.stringify(counts), JSON.stringify(missingTables)]);
    const existing = created ? undefined : (await client.query<{ id: string; counts: Record<string, number> }>(
      "SELECT id, counts FROM acd.sqlite_recovery_archives WHERE origin = $1 AND sha256 = $2 FOR UPDATE", [origin, sha256],
    )).rows[0];
    const archiveId = created?.id ?? existing?.id;
    if (!archiveId || (existing && Object.entries(existing.counts).some(([name, count]) => counts[name] !== count))) {
      throw new Error("Recorded archive counts differ from the supplied SQLite snapshot");
    }
    const supplementalTables = existing && Object.keys(counts).filter(name => !Object.hasOwn(existing.counts, name));
    if (supplementalTables?.length === 0) return { archiveId, sha256, counts, missingTables, disposition: "already-exists" };
    const pending = supplementalTables ? rows.filter(row => supplementalTables.includes(row.table_name)) : rows;
    for (let offset = 0; offset < pending.length; offset += 500) {
      await client.query(`
        INSERT INTO acd.sqlite_recovery_rows (archive_id, table_name, row_key, payload)
        SELECT $1, table_name, row_key, payload FROM jsonb_to_recordset($2::jsonb)
          AS r(table_name text, row_key text, payload jsonb)
      `, [archiveId, archiveJson(pending.slice(offset, offset + 500))]);
    }
    if (existing) await client.query(`
      UPDATE acd.sqlite_recovery_archives SET counts=counts || $2::jsonb, missing_tables=$3::jsonb WHERE id=$1
    `, [archiveId, JSON.stringify(counts), JSON.stringify(missingTables)]);
    return { archiveId, sha256, counts, missingTables, disposition: existing ? "supplemented" : "recovered" };
  });
}
