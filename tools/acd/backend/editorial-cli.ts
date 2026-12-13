import { readFile } from "node:fs/promises";
import * as registry from "../registry.ts";
import { ingestCollectedVacancy, reportCollectionFailure, type CollectionHandoff } from "./discovery-handoff.ts";
import { recordDiscovery, type DiscoveryInput } from "./discovery.ts";
import { editorialIntake, editorialWorkflow, type EditorialEnvelope, type EditorialReviewCommand } from "./editorial.ts";
import { linkEmployerVacancy } from "./employer-editorial.ts";
import { importLegacySqlite, inspectLegacySqlite } from "./history.ts";
import { localPool } from "./local.ts";

async function jsonFile<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

async function main() {
  const [command, subject, key, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error("Too many editorial arguments");
  if (command === "inspect-sqlite" && subject && !key) {
    console.log(JSON.stringify(await inspectLegacySqlite(subject), null, 2));
    return;
  }
  const pool = localPool();
  try {
    const editor = editorialWorkflow(pool);
    const intake = editorialIntake(pool);
    const result = await (async () => {
      if (command === "queue") return editor.queue(subject ?? null, key ? Number(key) : 30);
      if (command === "inspect" && subject && !key) return editor.inspect(subject);
      if (command === "input" && subject && !key) return intake.input(subject);
      if (command === "submit" && subject && key) return intake.submit(await jsonFile<EditorialEnvelope>(subject), key);
      if (command === "review" && subject && key) return editor.review(await jsonFile<EditorialReviewCommand>(subject), key);
      if (command === "source-failure" && subject && !key) return reportCollectionFailure(
        await jsonFile<Parameters<typeof reportCollectionFailure>[0]>(subject), registry,
      );
      if (command === "ingest" && subject && !key) return ingestCollectedVacancy(pool, await jsonFile<CollectionHandoff>(subject), registry);
      if (command === "discover" && subject && !key) return recordDiscovery(pool, await jsonFile<DiscoveryInput>(subject));
      if (command === "link-enquiry" && subject && key) return linkEmployerVacancy(pool, subject, key);
      if (command === "recover-sqlite" && subject && key) return importLegacySqlite(pool, subject, key);
      throw new Error("Usage: editorial queue [after] [limit] | inspect CASE | input CASE | submit FILE KEY | review FILE KEY | discover FILE | ingest FILE | source-failure FILE | link-enquiry RECEIPT CASE | inspect-sqlite FILE | recover-sqlite FILE ORIGIN");
    })();
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(JSON.stringify({ error: error.message, code: error.code ?? "editorial-command-failed" }));
  process.exitCode = 1;
});
