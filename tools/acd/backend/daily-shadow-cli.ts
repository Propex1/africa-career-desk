import { readFile } from "node:fs/promises";
import * as registry from "../registry.ts";
import {
  abortDailyShadow, dailyShadowReport, planDailyShadowRollover, recordDailyShadowMorningCheck, runDailyShadow, setDailyInferencePause,
  type RolloverPlanRequest, type ShadowMorningCheck, type SourceCheck,
} from "./daily-shadow.ts";
import { localPool } from "./local.ts";
import { loadShadowEditorialPolicy } from "./daily-shadow-policy.ts";

function replayTime(value: string | undefined) {
  if (!value || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error("Historical replay requires an ISO timestamp with a UTC offset");
  }
  return new Date(value);
}

async function main() {
  const [command, subject, reason, ...extra] = process.argv.slice(2);
  if (!subject || extra.length || !["collect", "replay", "rollover-plan", "morning-check", "report", "replay-report", "abort", "pause", "resume"].includes(command)) {
    throw new Error("Usage: daily-shadow-cli.ts collect FILE [--policy] | replay FILE AS_OF | report DAY | replay-report DAY AS_OF | rollover-plan FILE | morning-check FILE | abort DAY REASON | pause REASON | resume REASON");
  }
  const storage = localPool();
  try {
    switch (command) {
      case "collect":
      case "replay": {
        const historical = command === "replay";
        if (!historical && reason && reason !== "--policy") throw new Error("Use --policy to enable the pinned editorial rules in the shadow run");
        const now = historical ? replayTime(reason) : undefined;
        const input = JSON.parse(await readFile(subject, "utf8")) as { day: string; cycleId?: string; checks: SourceCheck[] };
        const policy = reason ? await loadShadowEditorialPolicy() : undefined;
        const state = await runDailyShadow(storage, { day: input.day, cycleId: input.cycleId, checks: input.checks, registry, policy, now });
        console.log(JSON.stringify({ state, day: input.day, ...(now && { historicalReplayAsOf: now.toISOString() }) }));
        break;
      }
      case "report":
      case "replay-report": {
        if (command === "report" && reason) throw new Error("Use replay-report for a historical projection");
        const now = command === "replay-report" ? replayTime(reason) : undefined;
        const report = await dailyShadowReport(storage, subject, now);
        console.log(JSON.stringify({ ...report, ...(now && { historicalReplayAsOf: now.toISOString() }) }, null, 2));
        break;
      }
      case "rollover-plan": {
        if (reason) throw new Error("Supply one private rollover request file");
        const input = JSON.parse(await readFile(subject, "utf8")) as RolloverPlanRequest;
        console.log(JSON.stringify(await planDailyShadowRollover(storage, input), null, 2));
        break;
      }
      case "morning-check": {
        if (reason) throw new Error("Supply one morning check file");
        const check = JSON.parse(await readFile(subject, "utf8")) as ShadowMorningCheck;
        console.log(JSON.stringify(await recordDailyShadowMorningCheck(storage, check, registry)));
        break;
      }
      case "abort":
        await abortDailyShadow(storage, subject, reason);
        break;
      case "pause":
      case "resume":
        await setDailyInferencePause(storage, command === "pause", subject);
        break;
    }
  } finally {
    await storage.end();
  }
}

main().catch(error => {
  console.error("Daily shadow operation failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
});
