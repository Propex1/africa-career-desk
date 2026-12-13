import { mkdtemp, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertPreviewRunner, directPreviewPool } from "../backend/hosted-preview-connection.ts";
import { executeHostedEditorialEvaluation } from "./execute-hosted-evaluation.mjs";
import { buildHostedEditorialPlan, readHostedEditorialBatch } from "./hosted-evaluation-plan.mjs";
import { checkHostedProviders, verifyOpenAiModel } from "./hosted-provider-preflight.mjs";
import { meterHostedProvider } from "./hosted-provider-meter.mjs";

async function main() {
  const [command] = process.argv.slice(2);
  if (process.argv.length !== 3 || !["preflight", "execute"].includes(command)) throw Error("Use preflight or execute");
  const storage = directPreviewPool();
  try {
    await assertPreviewRunner(storage);
    const batch = await readHostedEditorialBatch(storage);
    const plan = buildHostedEditorialPlan(batch);
    const apiKey = process.env.ACD_MODEL_EVAL_OPENAI_KEY;
    const report = { model: plan.config.model, profile: plan.manifest.prompt, cases: plan.cases.length,
      skipped: plan.manifest.cases.length - plan.cases.length,
      inputTokenCeiling: plan.cases.reduce((total, item) => total + item.inputTokenCeiling, 0),
      outputTokenCeiling: plan.cases.length * plan.config.maxOutputTokens,
      maximumNanoUsd: plan.manifest.maxSpendNanoUsd, approvalDigest: plan.manifest.approvalDigest };
    if (command === "preflight") {
      const providers = await checkHostedProviders(plan.config.model, {
        openAiKey: apiKey, gatewayKey: process.env.ACD_MODEL_EVAL_GATEWAY_KEY,
      });
      console.log(JSON.stringify({ ...report, providers, inferenceRequests: 0 }));
      if (providers.openAi.status !== "authenticated-model-access" || !plan.manifest.approvalDigest) process.exitCode = 1;
      return;
    }

    const approvalDigest = process.env.ACD_EDITORIAL_APPROVAL_DIGEST;
    const approvedNanoUsd = Number(process.env.ACD_EDITORIAL_MAX_NANO_USD);
    if (!approvalDigest || approvalDigest !== report.approvalDigest || !Number.isSafeInteger(approvedNanoUsd) ||
        approvedNanoUsd !== report.maximumNanoUsd || approvedNanoUsd <= 0) throw Error("The exact hosted manifest and cap require owner approval");
    if ((await verifyOpenAiModel(plan.config.model, apiKey)).status !== "authenticated-model-access") {
      throw Error("The OpenAI project key could not access the approved model");
    }

    const directory = await mkdtemp(join(tmpdir(), "acd-hosted-editorial-"));
    const file = await open(join(directory, "private-journal.jsonl"), "wx", 0o600);
    try {
      const journal = async entry => {
        await file.appendFile(JSON.stringify(entry) + "\n");
        await file.sync();
      };
      const continueHeld = process.env.ACD_EDITORIAL_CONTINUATION === "true";
      const fetchImpl = meterHostedProvider({ ...plan.config, maxCases: plan.cases.length - Number(continueHeld) },
        entry => console.log(JSON.stringify(entry)));
      const result = await executeHostedEditorialEvaluation(batch, {
        approvalDigest, approvedNanoUsd, storage, producer: storage, apiKey, fetchImpl, journal, continueHeld,
      });
      const completed = result.outcomes.filter(row => row.status === "stored" || row.status === "reused").length;
      const held = result.outcomes.filter(row => row.status === "held").length;
      const responseHolds = result.outcomes.filter(row => row.reason).reduce((counts, row) => {
        const code = row.validationCode ?? row.reason;
        counts[code] = (counts[code] ?? 0) + 1;
        return counts;
      }, {});
      console.log(JSON.stringify({ ...report, completed, held, responseHolds, reservedNanoUsd: result.reservedNanoUsd }));
      if (completed !== plan.cases.length) process.exitCode = 1;
    } finally {
      await file.close();
    }
  } finally {
    await storage.end();
  }
}

main().catch(() => {
  // A connection or provider response can contain a credential or private source evidence.
  console.error("Hosted editorial phase stopped before completion. Check the protected runner configuration and manifest.");
  process.exitCode = 1;
});
