import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";

const executorRoles = ["acd_phase1_proposal_executor", "acd_phase3_editorial_executor", "acd_candidate_executor"];
const guardedPreview = `
DO $acd_empty_preview$
BEGIN
  IF current_database() <> 'acd_preview' OR current_user <> 'acd_preview_migrator'
    OR current_setting('server_version_num')::int / 10000 <> 17
    OR to_regnamespace('acd') IS NOT NULL
    OR to_regnamespace('acd_preview_identity') IS NOT NULL
    OR to_regnamespace('acd_preview_mail') IS NOT NULL THEN
    RAISE EXCEPTION 'Expected a fresh, dedicated ACD PostgreSQL 17 preview database';
  END IF;
END
$acd_empty_preview$`;

/** Keep each reviewed SQL file intact when the provider accepts one statement per request. */
export function previewSqlStatement(sql: string) {
  if (sql.includes("$acd_preview_bundle$") || sql.includes("$acd_preview_body$")) {
    throw new Error("Unexpected SQL delimiter in the checked-in preview migration");
  }
  return `DO $acd_preview_bundle$ BEGIN EXECUTE $acd_preview_body$${sql}$acd_preview_body$; END $acd_preview_bundle$`;
}

/** Submit this manifest as a single transaction to the dedicated empty preview database. */
export async function neonPreviewCatalogueBootstrap() {
  const directory = new URL("./migrations/", import.meta.url);
  const names = (await readdir(directory)).filter(name => /^\d{3}_[a-z_]+\.sql$/.test(name)).sort();
  const stagedRoles = new Set<string>();
  const ledger = await Promise.all(names.map(async name => {
    const sql = await readFile(new URL(name, directory), "utf8");
    let previewSql = sql;
    for (const role of executorRoles) {
      const declaration = `CREATE ROLE ${role} NOLOGIN;`;
      if (sql.includes(declaration)) {
        stagedRoles.add(role);
        previewSql = previewSql.replace(declaration, declaration + `\nGRANT CREATE ON SCHEMA acd TO ${role};`);
      }
    }
    const checksum = createHash("sha256").update(sql).digest("hex");
    return previewSqlStatement(previewSql + `\nINSERT INTO acd.schema_migrations (name, checksum) VALUES ('${name}', '${checksum}');`);
  }));
  if (stagedRoles.size !== executorRoles.length) throw new Error("Review changed ownership declarations before bootstrapping the preview");
  const [intake, boundaries] = await Promise.all([
    readFile(new URL("./local-employer-intake.sql", import.meta.url), "utf8"),
    readFile(new URL("./preview-candidate-boundaries.sql", import.meta.url), "utf8"),
  ]);
  return [
    "SELECT pg_advisory_xact_lock(1120301)",
    guardedPreview,
    "SET LOCAL createrole_self_grant = 'set, inherit'",
    "CREATE SCHEMA acd",
    "CREATE TABLE acd.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())",
    ...ledger,
    previewSqlStatement(intake),
    `REVOKE CREATE ON SCHEMA acd FROM ${executorRoles.join(", ")}`,
    previewSqlStatement(boundaries),
  ];
}
