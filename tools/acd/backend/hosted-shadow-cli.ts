import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { simulateAutonomousPublication } from "./autonomous-publication-simulation.ts";
import { mergeHostedResearch, researchDiscoveryPlan } from "./hosted-research-handoff.ts";
import { dailyShadowReport, isShadowCycle, type HostedShadowResumeInput } from "./daily-shadow.ts";
import { applyHostedEvidenceRepairs, readHostedEvidenceObservations } from "./hosted-editorial-evidence.ts";
import { collectHostedGreenhouse, followUpOfficialVacancies, heldOfficialVacancies, monitoredShadowBatch,
  recheckHostedVacancies, runHostedShadow, verifyMonitoredShadowBatch } from "./hosted-shadow.ts";
import { localPool } from "./local.ts";
import { openWorkableFormBrowser } from "./workable-form-browser.ts";
import { assertPreviewRunner, directPreviewPool } from "./hosted-preview-connection.ts";
import { selectPreviewReleaseVacancy } from "./preview-catalogue-release.ts";
import type { Pool } from "pg";

async function prepareTarget(storage: Pool, day: string, cycleId: string) {
  const target = process.env.ACD_OPS_PLAN_TARGET;
  const path = process.env.ACD_OPS_PLAN_FILE;
  if (!target && !path) return;
  if (!target || !path) throw new Error("Supply a specific official vacancy to prepare a protected release");
  const selection = await selectPreviewReleaseVacancy(storage, day, cycleId, target);
  await writeFile(path, JSON.stringify(selection), { mode: 0o600, flag: "wx" });
}

async function main() {
  const [command, subject, ...extra] = process.argv.slice(2);
  const monitor = ["monitor", "local-monitor", "verify-monitor"].includes(command);
  const researchFile = extra.find(flag => flag.startsWith("--research-handoff="))?.slice("--research-handoff=".length);
  const extraFlags = new Set(extra);
  const broad = monitor && extraFlags.has("--broad");
  const verify = monitor && extraFlags.has("--verify-apply");
  const earlyRelevance = extraFlags.has("--early-relevance");
  const recoveringHolds = extraFlags.has("--recover-held");
  const previewVerification = command === "verify-monitor";
  const unknownFlags = extraFlags.size !== extra.length || extra.some(flag => !monitor ||
    !["--broad", "--verify-apply", "--early-relevance", "--recover-held"].includes(flag) && (!researchFile || flag !== "--research-handoff=" + researchFile) ||
    previewVerification && flag === "--verify-apply");
  const local = command === "local-monitor";
  if (unknownFlags || (recoveringHolds && (command !== "monitor" || !broad || !verify || !!researchFile))
    || (earlyRelevance && !verify) || (researchFile && (!broad || !verify || previewVerification)) || (broad && !verify && !previewVerification) || !["preflight", "collect", "monitor", "local-monitor", "verify-monitor", "evening", "morning", "editorial-evidence", "simulate-publication", "research-plan", "official-detail-followup"].includes(command)
    || (["preflight", "collect"].includes(command) ? Boolean(subject) : !subject)) {
    throw new Error("Usage: hosted-shadow-cli.ts preflight | collect | verify-monitor FILE [--broad] | {monitor|local-monitor} FILE [--verify-apply [--early-relevance] [--broad]] | evening DAY | morning DAY | editorial-evidence PRIVATE_FILE | simulate-publication FRESH_MANIFEST | research-plan IMMUTABLE_TASK");
  }
  if (["evening", "morning"].includes(command) && !/^\d{4}-\d{2}-\d{2}$/.test(subject)) throw new Error("Supply a Zurich observation day");
  if (command === "research-plan") {
    console.log(JSON.stringify(researchDiscoveryPlan(JSON.parse(await readFile(subject, "utf8")))));
    return;
  }
  if (previewVerification) {
    const batch = monitoredShadowBatch(await readFile(subject, "utf8"), [], new Date(), { verifyApply: true, broad });
    const { summaries } = await verifyBatch(batch, [], broad);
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
    if (command === "simulate-publication") {
      const { routes, ...summary } = await simulateAutonomousPublication(storage, JSON.parse(await readFile(subject, "utf8")));
      const reasons = routes.reduce<Record<string, number>>((counts, row) => {
        counts[row.reason] = (counts[row.reason] ?? 0) + 1;
        return counts;
      }, {});
      console.log(JSON.stringify({ ...summary, reasons }));
      return;
    }
    if (command === "morning") {
      const executablePath = process.env.ACD_VERIFY_CHROMIUM;
      const browser = executablePath ? await openWorkableFormBrowser(executablePath) : undefined;
      try {
        console.log(JSON.stringify(await recheckHostedVacancies(storage, subject, { readWorkableForm: browser?.read,
          cycleId: process.env.ACD_OPS_OBSERVATION_CYCLE || undefined })));
      } finally {
        await browser?.close();
      }
      return;
    }
    if (command === "evening") {
      const report = await dailyShadowReport(storage, subject, new Date(), process.env.ACD_OPS_OBSERVATION_CYCLE || undefined);
      console.log(JSON.stringify({ day: report.day, cycleId: report.cycleId, state: report.state, routing: report.routing,
        internalReview: report.eveningReview.length, blockers: report.blockers }));
      return;
    }
    const { rows: catalogue } = await storage.query<{ id: string; sourceUrl: string; applyUrl: string }>(`
      SELECT opportunity_id AS id,coalesce(payload->>'sourceUrl','') AS "sourceUrl",
        coalesce(payload->>'applyUrl','') AS "applyUrl" FROM acd.public_jobs`);
    if (command === "official-detail-followup") {
      const followup = await followUpOfficialVacancies(subject.split("\n").map(url => url.trim()).filter(Boolean), catalogue);
      const { batch, outcomes, reasons } = followup;
      if (!outcomes.verified) {
        console.log(JSON.stringify({ outcomes, reasons, recorded: 0 }));
        return;
      }
      const { state, report } = await runHostedShadow(storage, batch, new Date(), { earlyRelevance: true });
      console.log(JSON.stringify({ day: batch.day, cycleId: batch.cycleId, state, observed: report.observed,
        routing: report.routing, blockers: report.blockers, outcomes, reasons, inference: report.inference }));
      return;
    }
    const raw = command === "collect" ? undefined : await readFile(subject, "utf8");
    let batch = raw === undefined ? await collectHostedGreenhouse(catalogue)
      : monitoredShadowBatch(raw, catalogue, new Date(), { verifyApply: verify, broad });
    const capture = process.env.ACD_OPS_CAPTURE_DIGEST ?? createHash("sha256").update(raw ?? JSON.stringify(batch)).digest("hex");
    if (!isShadowCycle(capture) || capture === "legacy") throw new Error("Hosted intake requires a pinned capture digest");
    const cycleId = recoveringHolds ? createHash("sha256").update(capture + "/held-application-recovery/1").digest("hex") : capture;
    const { rows: [existingRun] } = await storage.query<{state: string; resume_input: HostedShadowResumeInput | null}>(
      "SELECT state,resume_input FROM acd.daily_shadow_runs WHERE day=$1 AND cycle_id=$2", [batch.day, cycleId]);
    if (existingRun && existingRun.state !== "running") {
      if (existingRun.state === "complete") await prepareTarget(storage, batch.day, cycleId);
      console.log(JSON.stringify({ day: batch.day, cycleId, state: existingRun.state, replayed: true }));
      return;
    }
    if (existingRun?.resume_input) {
      const { state } = await runHostedShadow(storage, { day: batch.day, cycleId, ...existingRun.resume_input }, new Date(), { earlyRelevance });
      if (state === "complete") await prepareTarget(storage, batch.day, cycleId);
      console.log(JSON.stringify({ day: batch.day, cycleId, state, resumed: true }));
      return;
    }
    if (recoveringHolds) {
      const { rows } = await storage.query<{ key: string }>(`
        SELECT d.source_id || '/' || d.source_key AS key
        FROM acd.daily_shadow_runs run JOIN acd.daily_shadow_items item USING(day,cycle_id)
        JOIN acd.editorial_discoveries d ON d.id=item.discovery_id
        WHERE run.day=$1 AND run.cycle_id=$2 AND run.state='complete'
          AND item.outcome='blocked' AND item.reason IN ('unverified-official-application','insufficient-source-evidence')
          AND item.revision_id=d.current_revision`, [batch.day, capture]);
      batch = heldOfficialVacancies(batch, cycleId, new Set(rows.map(row => row.key)));
      if (!batch.checks.length) throw new Error("The sealed capture has no current held vacancies with a supported follow-up route");
    }
    const researched = researchFile
      ? mergeHostedResearch(batch, JSON.parse(await readFile(researchFile, "utf8")), catalogue, new Date()) : undefined;
    const priorMappedCases = broad && !local ? new Set((await storage.query<{ key: string }>(`
      SELECT d.source_id || '/' || d.source_key AS key
      FROM acd.editorial_discoveries d JOIN acd.editorial_state s ON s.id='discovery:'||d.id
      WHERE s.decision_id IS NULL AND NOT s.conflicting AND NOT s.legal_required
       AND EXISTS (SELECT 1 FROM acd.editorial_proposals p WHERE p.case_id=s.id
        AND p.source_revision=s.source_revision AND p.evidence_revision=s.evidence_revision
        AND p.envelope#>>'{proposal,scopeRecommendation}'='in-scope' AND p.envelope#>>'{proposal,result,kind}'='mapped')
    `)).rows.map(row => row.key)) : undefined;
    const verified = verify ? await verifyBatch(researched?.batch ?? batch, catalogue, broad, priorMappedCases) : undefined;
    if (!local && !broad && verified && !verified.batch.checks.some(check => check.sourceReviews?.length)) {
      console.log(JSON.stringify({ day: batch.day, applicationChecks: verified.summaries }));
      throw new Error("No official application verification succeeded. The hosted day remains open for retry.");
    }
    const { state, report } = await runHostedShadow(storage, {
      ...(verified?.batch ?? batch), cycleId, ...(researched && { research: researched.summary }),
    }, new Date(), { earlyRelevance });
    console.log(JSON.stringify({ day: batch.day, cycleId, state, observed: report.observed, routing: report.routing, blockers: report.blockers,
      checks: report.sourceChecks.map(check => ({ outcome: check.outcome, observations: check.observations })),
      research: researched?.summary, inference: report.inference, applicationChecks: verified?.summaries }));
    if (state === "complete") await prepareTarget(storage, batch.day, cycleId);
  } finally {
    await storage.end();
  }
}

async function verifyBatch(batch: ReturnType<typeof monitoredShadowBatch>, catalogue: Parameters<typeof monitoredShadowBatch>[1], broad: boolean,
  priorMappedCases?: ReadonlySet<string>) {
  const executablePath = process.env.ACD_VERIFY_CHROMIUM;
  const browser = executablePath ? await openWorkableFormBrowser(executablePath) : undefined;
  try {
    return await verifyMonitoredShadowBatch(batch, catalogue, { readWorkableForm: browser?.read, priorMappedCases,
      ...(broad && { maxChecks: 32 }) });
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
