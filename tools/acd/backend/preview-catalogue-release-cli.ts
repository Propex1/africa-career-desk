import { writeFile } from "node:fs/promises";
import { Pool } from "pg";
import { planPreviewCatalogueRelease, releasePreviewCatalogue, type PreviewReleaseRequest } from "./preview-catalogue-release.ts";

async function main() {
  const [mode, privateDraftPath, ...extra] = process.argv.slice(2);
  if (extra.length || !["preflight", "plan", "apply"].includes(mode) || (privateDraftPath && mode !== "plan")) {
    throw new Error("Expected preflight, plan [private-draft-path], or apply");
  }
  const config = process.env.ACD_PREVIEW_CATALOGUE_RELEASE_DATABASE_URL;
  const request = process.env.ACD_PREVIEW_CATALOGUE_RELEASE_REQUEST;
  if (!config || (mode !== "preflight" && !request)) throw new Error("The protected preview release configuration is required");
  const url = new URL(config);
  if (url.protocol !== "postgresql:" || url.hostname !== "ep-blue-cloud-bcsdhj5c.c-16.us-east-1.aws.neon.tech"
      || (url.port && url.port !== "5432") || url.pathname !== "/acd_preview" || url.username !== "acd_preview_catalogue_login"
      || !url.password || url.hash || url.searchParams.size !== 2 || url.searchParams.get("sslmode") !== "verify-full"
      || url.searchParams.get("channel_binding") !== "require") throw new Error("Expected the dedicated owner-preview catalogue publisher");
  const pool = new Pool({ connectionString: url.href, enableChannelBinding: true, connectionTimeoutMillis: 8000 });
  try {
    const { rows: [role] } = await pool.query(`SELECT
      current_database()='acd_preview' AND session_user='acd_preview_catalogue_login'
      AND pg_has_role(session_user,'acd_preview_catalogue_publisher','USAGE')
      AND has_function_privilege(session_user,'acd.activate_preview_catalogue_release(text,uuid)','EXECUTE')
      AND NOT has_column_privilege(session_user,'acd.active_snapshot','snapshot_id','UPDATE')
      AND NOT has_table_privilege(session_user,'acd.preview_catalogue_release_approvals','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege(session_user,'acd.candidate_accounts','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege(session_user,'acd.employer_enquiries','SELECT,INSERT,UPDATE,DELETE') permitted`);
    if (!role?.permitted) throw new Error("The release role exceeds or lacks the expected permissions");
    if (mode === "preflight") {
      console.log("Connected as the restricted preview catalogue publisher. No publication attempted.");
      return;
    }
    const input = JSON.parse(request!) as PreviewReleaseRequest;
    if (mode === "plan") {
      const plan = await planPreviewCatalogueRelease(pool, input);
      if (privateDraftPath) {
        const draft = {
          digest: plan.approvalDigest,
          parent: plan.manifest.parent,
          sourceHash: plan.manifest.sourceHash,
          additions: plan.source.records.slice(-plan.additions.length),
        };
        await writeFile(privateDraftPath, `${JSON.stringify(draft, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      }
      console.log(JSON.stringify({ approvalDigest: plan.approvalDigest, parentSnapshot: plan.manifest.parent, additions: plan.additions.length }));
      return;
    }
    const approval = process.env.ACD_PREVIEW_PUBLICATION_APPROVAL_DIGEST;
    if (!approval || !/^[a-f0-9]{64}$/.test(approval)) throw new Error("The exact owner-approved release digest is required");
    const result = await releasePreviewCatalogue(pool, input, approval);
    console.log(JSON.stringify({ selectedSnapshot: result.selectedSnapshot, approvalDigest: result.approvalDigest,
      additions: result.additions.length }));
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  console.error("Protected catalogue release stopped. Check the isolated writer, release binding and approval.");
  process.exitCode = 1;
});
