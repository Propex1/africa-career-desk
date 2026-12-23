import { readFile, stat } from "node:fs/promises";
import { createEditorialServer, editorAuthentication } from "./editorial-web.ts";
import { localPool } from "./local.ts";

async function main() {
  const file = process.env.ACD_EDITORIAL_IDENTITIES_FILE;
  if (!file || ((await stat(file)).mode & 0o077) !== 0) throw new Error("Supply an operator-only identities file (mode 0600)");
  const records = JSON.parse(await readFile(file, "utf8")) as { tokenHash: string; databaseUrl: string }[];
  const identities = records.map(record => ({ tokenHash: record.tokenHash, pool: localPool(record.databaseUrl) }));
  const closePools = () => Promise.all(identities.map(identity => identity.pool.end()));
  try {
    for (const { pool } of identities) {
      const { rows: [role] } = await pool.query<{ safe: boolean }>(`
        SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls)
          AND NOT has_table_privilege(session_user, 'acd.editorial_decisions', 'INSERT')
          AND NOT has_table_privilege(session_user, 'acd.active_snapshot', 'DELETE')
          AND pg_has_role(session_user, 'acd_phase3_editor', 'MEMBER') AS safe
        FROM pg_catalog.pg_roles WHERE rolname = session_user
      `);
      if (!role?.safe) throw new Error("The identities file must use restricted editor logins");
      await pool.query("SELECT acd.editorial_identity()");
    }
    const port = Number(process.env.ACD_EDITORIAL_PORT ?? "4317");
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid local service port");
    const server = createEditorialServer(editorAuthentication(identities));
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
    console.log(`Editorial service listening on 127.0.0.1:${port}`);
    const shutdown = () => server.close(() => { void closePools(); });
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } catch (error) {
    await closePools();
    throw error;
  }
}

main().catch(error => {
  console.error(`Editorial service could not start: ${(error as { code?: string }).code ?? "invalid local configuration"}`);
  process.exitCode = 1;
});
