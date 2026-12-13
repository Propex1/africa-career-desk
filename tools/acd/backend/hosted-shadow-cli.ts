import { readFile } from "node:fs/promises";
import { dailyShadowReport } from "./daily-shadow.ts";
import { applyHostedEvidenceRepairs, readHostedEvidenceObservations } from "./hosted-editorial-evidence.ts";
import { collectHostedGreenhouse, monitoredShadowBatch, recheckHostedGreenhouse, runHostedShadow, verifyMonitoredShadowBatch } from "./hosted-shadow.ts";
import { localPool } from "./local.ts";
import { openWorkableFormBrowser } from "./workable-form-browser.ts";
import { assertPreviewRunner, directPreviewPool } from "./hosted-preview-connection.ts";

async function main() {
  const [command, subject, ...extra] = process.argv.slice(2);
  const verify = extra.length === 1 && extra[0] === "--verify-apply" && ["monitor", "local-monitor"].includes(command);
  const previewVerification = command === "verify-monitor";
  const local = command === "local-monitor";
  if ((extra.length && !verify) || !["preflight", "collect", "monitor", "local-monitor", "verify-monitor", "evening", "morning", "editorial-evidence"].includes(command)
    || (["preflight", "collect"].includes(command) ? Boolean(subject) : !subject)) {
    throw new Error("Usage: hosted-shadow-cli.ts preflight | collect | verify-monitor FILE | monitor FILE [--verify-apply] | local-monitor FILE [--verify-apply] | evening DAY | morning DAY | editorial-evidence PRIVATE_FILE");
  }
  if (["evening", "morning"].includes(command) && !/^\d{4}-\d{2}-\d{2}$/.test(subject)) throw new Error("Supply a Zurich observation day");
  if (previewVerification) {
    const batch = monitoredShadowBatch(await readFile(subject, "utf8"), [], new Date(), { verifyApply: true });
    const { summaries } = await verifyBatch(batch, []);
    console.log(JSON.stringify({ day: batch.day, sources: summaries }));
    return;
  }
  const storage = local ? localPool() : directPreviewPool();
  try {
    if (!local) await assertPreviewRunner(storage);
    if (command === "preflight") {
      console.log("Connected as the restricted preview shadow worker.");
      return;
    }
    if (command === "editorial-evidence") {
      const { review, currentDeadlines } = JSON.parse(await readFile(subject, "utf8"));
      const revisions = await applyHostedEvidenceRepairs(storage, await readHostedEvidenceObservations(storage), review, currentDeadlines);
      console.log(JSON.stringify({ cases: revisions.length, created: revisions.filter(row => row.disposition === "created").length }));
      return;
    }
    if (command === "morning") {
      console.log(JSON.stringify(await recheckHostedGreenhouse(storage, subject)));
      return;
    }
    if (command === "evening") {
      const report = await dailyShadowReport(storage, subject);
      console.log(JSON.stringify({ day: report.day, state: report.state, routing: report.routing,
        internalReview: report.eveningReview.length, blockers: report.blockers }));
      return;
    }
    const { rows: catalogue } = await storage.query<{ id: string; sourceUrl: string; applyUrl: string }>(`
      SELECT opportunity_id AS id,coalesce(payload->>'sourceUrl','') AS "sourceUrl",
        coalesce(payload->>'applyUrl','') AS "applyUrl" FROM acd.public_jobs`);
    const batch = command === "collect" ? await collectHostedGreenhouse(catalogue)
      : monitoredShadowBatch(await readFile(subject, "utf8"), catalogue, new Date(), { verifyApply: verify });
    const verified = verify ? await verifyBatch(batch, catalogue) : undefined;
    if (!local && verified && !verified.batch.checks.some(check => check.sourceReviews?.length)) {
      console.log(JSON.stringify({ day: batch.day, applicationChecks: verified.summaries }));
      throw new Error("No official application verification succeeded. The hosted day remains open for retry.");
    }
    const { state, report } = await runHostedShadow(storage, verified?.batch ?? batch);
    console.log(JSON.stringify({ day: batch.day, state, observed: report.observed, routing: report.routing, blockers: report.blockers,
      checks: report.sourceChecks.map(check => ({ outcome: check.outcome, observations: check.observations })), inference: report.inference, applicationChecks: verified?.summaries }));
  } finally {
    await storage.end();
  }
}

async function verifyBatch(batch: ReturnType<typeof monitoredShadowBatch>, catalogue: Parameters<typeof monitoredShadowBatch>[1]) {
  const executablePath = process.env.ACD_VERIFY_CHROMIUM;
  const browser = executablePath ? await openWorkableFormBrowser(executablePath) : undefined;
  try {
    return await verifyMonitoredShadowBatch(batch, catalogue, { readWorkableForm: browser?.read });
  } finally {
    await browser?.close();
  }
}

main().catch(error => {
  // Do not print connection strings, provider bodies, source evidence or private claims in runner logs.
  const safe = error instanceof Error && !/postgres|https?:\/\//i.test(error.message) ? error.message : "Operational connection or collection failed";
  console.error(safe);
  process.exitCode = 1;
});
