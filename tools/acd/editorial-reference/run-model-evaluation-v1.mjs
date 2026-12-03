import { open, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import holdout from "./holdout-v1.json" with { type: "json" };
import { createPlan, runModelEvaluation, reviewModelJournal } from "./model-evaluation-v1.mjs";

const { values } = parseArgs({ options: {
  config: { type: "string" }, ids: { type: "string" }, native: { type: "boolean" },
  "execute-approved": { type: "boolean" }, journal: { type: "string" }, "review-log": { type: "string" },
} });
const print = value => process.stdout.write(JSON.stringify(value, null, 2) + "\n");

if (values["review-log"]) {
  if (Object.keys(values).length !== 1) throw new Error("Review mode is offline and takes only --review-log");
  const events = (await readFile(values["review-log"], "utf8")).trim().split("\n").map(line => JSON.parse(line));
  print(reviewModelJournal(holdout, events));
} else {
  if (!values.config) throw new Error("Specify --config for a dry-run plan or --review-log for offline comparison");
  const config = JSON.parse(await readFile(values.config, "utf8"));
  const plan = createPlan(holdout, config, { ids: values.ids?.split(",").map(id => id.trim()), native: values.native });
  if (!values["execute-approved"]) {
    if (values.journal) throw new Error("--journal applies only to an approved inference run");
    print({ mode: "dry-run", externalCalls: 0, ...plan.manifest });
  } else {
    if (!values.journal) throw new Error("Approved runs require a new --journal path");
    const apiKey = process.env.ACD_MODEL_EVAL_OPENAI_KEY;
    if (!apiKey?.trim()) throw new Error("Use a separately provisioned ACD_MODEL_EVAL_OPENAI_KEY");
    const output = await open(values.journal, "wx", 0o600);
    try {
      const record = await runModelEvaluation(plan, { apiKey, fetchImpl: globalThis.fetch,
        journal: async event => {
          await output.writeFile(JSON.stringify(event) + "\n");
          await output.sync();
        },
      });
      print({ mode: "approved-run", journal: values.journal, ...record.summary });
      if (record.summary.stop) process.exitCode = 2;
    } finally {
      await output.close();
    }
  }
}
