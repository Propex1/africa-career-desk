import { Pool } from "pg";

export function directPreviewPool() {
  const value = process.env.ACD_OPS_DIRECT_DATABASE_URL;
  if (!value) throw new Error("Set the dedicated Preview worker's direct Neon connection in the runner secret store");
  const url = new URL(value);
  // Daily shadow uses a session advisory lock. A transaction-mode pooler cannot hold it.
  if (url.protocol !== "postgresql:" || url.hostname !== "ep-blue-cloud-bcsdhj5c.c-16.us-east-1.aws.neon.tech"
    || (url.port && url.port !== "5432") || url.pathname !== "/acd_preview" || url.username !== "acd_preview_shadow_login"
    || !url.password || url.hash || url.searchParams.size !== 2 || url.searchParams.get("sslmode") !== "verify-full"
    || url.searchParams.get("channel_binding") !== "require") throw new Error("Expected the isolated direct Neon worker endpoint");
  return new Pool({ connectionString: url.href, enableChannelBinding: true, max: 4, connectionTimeoutMillis: 8000 });
}

export async function assertPreviewRunner(storage: Pool) {
  const { rows: [role] } = await storage.query<{ allowed: boolean }>(`SELECT current_database()='acd_preview'
    AND current_user='acd_preview_shadow_login' AND pg_has_role(current_user,'acd_preview_shadow_worker','USAGE')
    AND NOT has_table_privilege(current_user,'acd.active_snapshot','SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege(current_user,'acd.candidate_accounts','SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege(current_user,'acd.employer_enquiries','SELECT,INSERT,UPDATE,DELETE') AS allowed`);
  if (!role?.allowed) throw new Error("The connected login exceeds or lacks the Preview worker role");
}
