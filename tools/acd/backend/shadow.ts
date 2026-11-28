import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { migrate } from "./database.ts";
import { captureRepositorySnapshot, localPool } from "./local.ts";
import { reconcileSnapshot } from "./reconcile.ts";
import type { SourceSnapshot } from "./snapshot.ts";
import { syncSnapshot, type SyncDecisions } from "./sync.ts";

async function main() {
  const { positionals: [command, id, ...extra], values } = parseArgs({
    allowPositionals: true, options: { snapshot: { type: "string" }, decisions: { type: "string" } },
  });
  if (command === "capture" && !id && !values.snapshot && !values.decisions) {
    console.log(JSON.stringify(await captureRepositorySnapshot(), null, 2));
    return;
  }
  if (!id || extra.length || (command !== "stage" && !(command === "reconcile" && !values.decisions))) {
    throw new Error("Usage: acd:backend:shadow capture | stage PARENT_UUID|none [--decisions FILE] [--snapshot FILE] | reconcile UUID [--snapshot FILE]");
  }
  const source = values.snapshot
    ? JSON.parse(await readFile(values.snapshot, "utf8")) as SourceSnapshot
    : await captureRepositorySnapshot();
  const pool = localPool();
  try {
    await migrate(pool);
    if (command === "stage") {
      const parentId = id === "none" ? null : id;
      if (parentId) {
        const { rows: [parent] } = await pool.query<{ source_commit: string }>(
          "SELECT source_commit FROM acd.board_snapshots WHERE id = $1", [parentId],
        );
        if (!parent || !/^[a-f0-9]{40}$/.test(source.sourceCommit)) throw new Error("Unknown parent or invalid source commit");
        try {
          execFileSync("git", ["merge-base", "--is-ancestor", parent.source_commit, source.sourceCommit], { stdio: "ignore" });
        } catch {
          throw new Error("The candidate Git commit must descend from the predecessor. Fetch missing commits before staging.");
        }
      }
      const decisions = values.decisions ? JSON.parse(await readFile(values.decisions, "utf8")) as SyncDecisions : undefined;
      const snapshot = await syncSnapshot(pool, source, parentId, decisions);
      console.log(JSON.stringify({ ...snapshot, sourceCommit: source.sourceCommit, projectionDate: source.projectionDate }, null, 2));
      return;
    }
    const report = await reconcileSnapshot(pool, id, source);
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
