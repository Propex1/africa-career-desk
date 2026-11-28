import { mkdir, open, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import lockedPlan from "./pilot-plan-v2.json" with { type: "json" };
import { digest } from "./evaluate-holdout-v11.mjs";
import { decodePilotProposal } from "./classification-pilot-v2.ts";
import { createPilotPlan, reviewPilotJournal } from "./model-pilot-v2.mjs";
import { runModelEvaluation } from "./model-evaluation-v1.mjs";

const { values } = parseArgs({ options: {
  "execute-approved": { type: "string" },
  "review-log": { type: "string" },
} });
const print = value => process.stdout.write(JSON.stringify(value, null, 2) + "\n");
const plan = createPilotPlan();
if (digest(plan.manifest) !== digest(lockedPlan)) throw new Error("Frozen pilot manifest changed. Review and pin a new plan before proceeding.");

if (values["review-log"] !== undefined) {
  if (Object.keys(values).length !== 1) throw new Error("Journal review is offline and takes only --review-log");
  const events = (await readFile(values["review-log"], "utf8")).trim().split("\n").map(line => JSON.parse(line));
  print(reviewPilotJournal(events));
} else if (values["execute-approved"] === undefined) {
  print({ mode: "dry-run", externalCalls: 0, ...plan.manifest });
} else {
  if (values["execute-approved"] !== plan.manifest.approvalDigest)
    throw new Error("Use the explicitly approved frozen plan digest. No request was sent.");
  const apiKey = process.env.ACD_MODEL_EVAL_OPENAI_KEY;
  if (!apiKey?.trim()) throw new Error("A separately provisioned evaluation credential is required. No request was sent.");
  const directory = new URL("./generated/", import.meta.url);
  const journalPath = new URL(`model-pilot-${plan.manifest.approvalDigest}.jsonl`, directory);
  await mkdir(directory, { recursive: true });
  // A second process using the same workspace cannot claim the same approved plan.
  // Interrupted runs retain their reservations and require a separately approved recovery plan.
  const file = await open(journalPath, "wx", 0o600);
  try {
    const record = await runModelEvaluation(plan, {
      apiKey, fetchImpl: globalThis.fetch, decodeProposal: decodePilotProposal,
      journal: async event => {
        await file.appendFile(JSON.stringify(event) + "\n");
        await file.sync();
      },
    });
    print({ mode: "approved-run", journal: journalPath.pathname, ...record.summary });
    if (record.summary.stop) process.exitCode = 2;
  } finally {
    await file.close();
  }
}
