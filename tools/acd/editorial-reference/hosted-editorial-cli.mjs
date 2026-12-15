import { mkdtemp, open, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindRegressionGeography } from "../backend/source-geography.ts";
import { autonomousReviewDecoder, liveAuditReviewDecoder } from "./classification-calibration-review.ts";
import { assertPreviewRunner, directPreviewPool } from "../backend/hosted-preview-connection.ts";
import { executeHostedEditorialEvaluation } from "./execute-hosted-evaluation.mjs";
import { buildHostedEditorialPlan, readHostedEditorialBatch } from "./hosted-evaluation-plan.mjs";
import { checkHostedProviders, verifyOpenAiModel } from "./hosted-provider-preflight.mjs";
import { meterHostedProvider } from "./hosted-provider-meter.mjs";

const reportCohort = process.env.ACD_EDITORIAL_COHORT ?? "baseline";

async function main() {
  const [command, privateManifestPath, ...extra] = process.argv.slice(2);
  if (extra.length || !["preflight", "execute", "bind-regression-geography"].includes(command) ||
      (privateManifestPath && command !== "preflight")) {
    throw Error("Unknown hosted editorial command");
  }
  const storage = directPreviewPool();
  try {
    await assertPreviewRunner(storage);
    if (command === "bind-regression-geography") {
      if (reportCohort !== "regression") throw Error("Geography enrichment is restricted to the regression cohort");
      console.log(JSON.stringify({ geographyRevisions: await bindRegressionGeography(storage), inferenceRequests: 0 }));
      return;
    }
    const profile = ["fresh", "operations"].includes(reportCohort) ? autonomousReviewDecoder
      : reportCohort === "regression" ? liveAuditReviewDecoder : undefined;
    const selection = reportCohort === "operations" ? { day: process.env.ACD_OPS_DAY, cycleId: process.env.ACD_OPS_OBSERVATION_CYCLE,
      sourceUrls: (process.env.ACD_OPS_PLAN_TARGET || "").split("\n").map(url => url.trim()).filter(Boolean) } : undefined;
    const batch = await readHostedEditorialBatch(storage, reportCohort, selection);
    if (!batch) {
      console.log(JSON.stringify({ cohort: reportCohort, status: "awaiting-verified-fresh-observations", inferenceRequests: 0 }));
      if (command !== "preflight") process.exitCode = 1;
      return;
    }
    const plan = buildHostedEditorialPlan(batch, profile, reportCohort);
    const apiKey = process.env.ACD_MODEL_EVAL_OPENAI_KEY;
    const report = { cohort: reportCohort, day: batch.day, model: plan.config.model, profile: plan.manifest.prompt, cases: plan.cases.length,
      skipped: plan.manifest.cases.length - plan.cases.length,
      inputTokenCeiling: plan.cases.reduce((total, item) => total + item.inputTokenCeiling, 0),
      outputTokenCeiling: plan.cases.length * plan.config.maxOutputTokens,
      maximumNanoUsd: plan.manifest.maxSpendNanoUsd, approvalDigest: plan.manifest.approvalDigest };
    if (command === "preflight") {
      const providers = await checkHostedProviders(plan.config.model, {
        openAiKey: apiKey, gatewayKey: process.env.ACD_MODEL_EVAL_GATEWAY_KEY,
      });
      if (privateManifestPath && plan.manifest.approvalDigest) {
        await writeFile(privateManifestPath, `${JSON.stringify(plan.manifest, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      }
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
      const fetchImpl = meterHostedProvider({ ...plan.config,
        maxCases: plan.cases.length - Number(reportCohort === "baseline" && continueHeld) },
        entry => console.log(JSON.stringify(entry)));
      const result = await executeHostedEditorialEvaluation(batch, {
        approvalDigest, approvedNanoUsd, storage, producer: storage, apiKey, fetchImpl, journal, continueHeld,
        profile, cohort: reportCohort,
      });
      const completed = result.outcomes.filter(row => row.status === "stored" || row.status === "reused").length;
      const held = result.outcomes.filter(row => row.status === "held").length;
      const responseHolds = result.outcomes.filter(row => row.reason).reduce((counts, row) => {
        const code = row.validationCode ?? row.reason;
        counts[code] = (counts[code] ?? 0) + 1;
        return counts;
      }, {});
      console.log(JSON.stringify({ ...report, completed, held, responseHolds, stopped: result.stopped,
        reservedNanoUsd: result.reservedNanoUsd }));
      if (result.stopped || completed + held !== plan.cases.length ||
          (reportCohort === "baseline" && completed !== plan.cases.length)) process.exitCode = 1;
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
