import { open, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { collectOwnerFeedback, prepareEditorialRegressions } from "./editorial-feedback.ts";

async function main() {
  const { values } = parseArgs({ options: {
    case: { type: "string", multiple: true }, output: { type: "string" },
    routes: { type: "string" }, feedback: { type: "string" }, decision: { type: "string", multiple: true },
  } });
  const read = async path => JSON.parse(await readFile(path, "utf8"));
  if (!values.output) throw new Error("Supply a new private output file");
  let records;
  if (values.feedback && values.decision?.length && !values.case && !values.routes) {
    records = prepareEditorialRegressions(await read(values.feedback), values.decision);
  } else if (values.case?.length && !values.feedback && !values.decision) {
    const ownerActorId = process.env.ACD_EDITORIAL_OWNER_ACTOR_ID?.trim();
    if (!ownerActorId) throw new Error("Configure the reviewed owner actor");
    // Use Agent B's protected editorial reader in the combined checkout.
    const [{ localPool }, { editorialWorkflow }] = await Promise.all([
      import(new URL("../backend/local.ts", import.meta.url).href),
      import(new URL("../backend/editorial.ts", import.meta.url).href),
    ]);
    const pool = localPool();
    try {
      const { rows: [identity] } = await pool.query("SELECT acd.editorial_identity() AS actor");
      if (identity?.actor !== ownerActorId) throw new Error("Use the configured owner's authenticated editorial login");
      const { inspect } = editorialWorkflow(pool);
      const routes = values.routes ? await read(values.routes) : [];
      records = [];
      for (const caseId of new Set(values.case)) {
        records.push(...await collectOwnerFeedback({ caseId, ownerActorId, inspect, routes }));
      }
    } finally {
      await pool.end();
    }
  } else {
    throw new Error("Select cases for capture or explicit decisions for fixture export");
  }
  const file = await open(values.output, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify(records, null, 2) + "\n");
    await file.sync();
  } finally { await file.close(); }
  console.log(JSON.stringify({ records: records.length }));
}

try { await main(); }
catch (error) {
  // Emit only known input errors. Database or filesystem diagnostics can contain private context.
  const messages = ["Supply a new private output file", "Configure the reviewed owner actor",
    "Use the configured owner's authenticated editorial login", "Select cases for capture or explicit decisions for fixture export"];
  console.error(messages.includes(error.message) ? error.message : "Editorial feedback export could not complete.");
  process.exitCode = 1;
}
