import { readFile, writeFile } from "node:fs/promises";
import { Pool } from "pg";
import { planPreviewCatalogueRelease, releasePreviewCatalogue, selectPreviewReleaseVacancy,
  type PreviewReleaseRequest } from "./preview-catalogue-release.ts";
import { autonomousReviewDecoder } from "../editorial-reference/classification-calibration-review.ts";
import { buildHostedEditorialPlan, readHostedEditorialBatch } from "../editorial-reference/hosted-evaluation-plan.mjs";
import type { SimulationManifest } from "./autonomous-publication-simulation.ts";

async function main() {
  const [mode, privateDraftPath, ...extra] = process.argv.slice(2);
  if (extra.length || !["preflight", "plan", "plan-cycle", "apply"].includes(mode) ||
      (privateDraftPath && !["plan", "plan-cycle"].includes(mode)) || (mode === "plan-cycle" && !privateDraftPath)) {
    throw new Error("Expected preflight, plan [private-draft-path], plan-cycle candidate-file, or apply");
  }
  const config = process.env.ACD_PREVIEW_CATALOGUE_RELEASE_DATABASE_URL;
  const request = process.env.ACD_PREVIEW_CATALOGUE_RELEASE_REQUEST;
  const target = process.env.ACD_OPS_PLAN_TARGET;
  const completedApproval = process.env.ACD_EDITORIAL_APPROVAL_DIGEST;
  const sourceCommit = process.env.ACD_PREVIEW_CATALOGUE_RELEASE_SOURCE_COMMIT;
  const requestedCycle = ["plan", "apply"].includes(mode) && Boolean(target || sourceCommit);
  if (!config || (!request && !requestedCycle && (mode === "plan" || mode === "apply"))) {
    throw new Error("The protected preview release configuration is required");
  }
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
    if (mode === "plan-cycle") {
      const selection = JSON.parse(await readFile(privateDraftPath, "utf8")) as Pick<PreviewReleaseRequest, "day" | "cycleId" | "caseIds">;
      if (!selection.cycleId || selection.cycleId === "legacy") throw new Error("A pinned collection cycle is required");
      const { rows: [parent] } = await pool.query<{ snapshot_id: string }>("SELECT snapshot_id FROM acd.reconciled_selection");
      const input = { ...selection, expectedParent: parent?.snapshot_id, sourceCommit: process.env.GITHUB_SHA ?? "" };
      const plan = await planPreviewCatalogueRelease(pool, input);
      console.log(JSON.stringify({ approvalDigest: plan.approvalDigest, parentSnapshot: plan.manifest.parent,
        sourceHash: plan.manifest.sourceHash, cycleId: selection.cycleId, day: selection.day, additions: plan.additions.length }));
      return;
    }
    let input: PreviewReleaseRequest;
    if (requestedCycle) {
      const day = process.env.ACD_OPS_DAY, cycleId = process.env.ACD_OPS_OBSERVATION_CYCLE;
      if (!day || !cycleId || !target || !sourceCommit) throw new Error("Supply the exact cycle, vacancy and planned source revision");
      const { rows: [parent] } = await pool.query<{ snapshot_id: string }>("SELECT snapshot_id FROM acd.reconciled_selection");
      if (completedApproval) {
        const sourceUrls = target.split("\n").map(url => url.trim()).filter(Boolean);
        const batch = await readHostedEditorialBatch(pool, "operations", { day, cycleId, sourceUrls, completedApproval });
        if (!batch) throw new Error("No current completed editorial evaluation found");
        const { manifest } = buildHostedEditorialPlan(batch, autonomousReviewDecoder, "operations");
        if (manifest.approvalDigest !== completedApproval) throw new Error("The completed editorial evaluation has a different digest");
        const evaluation: SimulationManifest = { ...manifest, approvalDigest: completedApproval };
        input = { day, cycleId, caseIds: evaluation.cases.map(item => item.id),
          expectedParent: parent?.snapshot_id, sourceCommit, evaluation };
      } else {
        const selection = await selectPreviewReleaseVacancy(pool, day, cycleId, target);
        input = { ...selection, expectedParent: parent?.snapshot_id, sourceCommit };
      }
    } else {
      input = JSON.parse(request!) as PreviewReleaseRequest;
    }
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
