import { readFile } from "node:fs/promises";
import * as registry from "../registry.ts";
import {
  abortDailyShadow, dailyShadowReport, planDailyShadowRollover, recordDailyShadowMorningCheck, runDailyShadow, setDailyInferencePause,
  type RolloverPlanRequest, type ShadowMorningCheck, type SourceCheck,
} from "./daily-shadow.ts";
import { localPool } from "./local.ts";
import { loadShadowEditorialPolicy } from "./daily-shadow-policy.ts";

async function main() {
  const [command, subject, reason, ...extra] = process.argv.slice(2);
  if (!subject || extra.length || !["collect", "rollover-plan", "morning-check", "report", "abort", "pause", "resume"].includes(command)) {
    throw new Error("Usage: daily-shadow-cli.ts collect FILE [--policy] | rollover-plan FILE | morning-check FILE | report DAY | abort DAY REASON | pause REASON | resume REASON");
  }
  const storage = localPool();
  try {
    switch (command) {
      case "collect": {
        if (reason && reason !== "--policy") throw new Error("Use --policy to enable the pinned editorial rules in the shadow run");
        const input = JSON.parse(await readFile(subject, "utf8")) as { day: string; checks: SourceCheck[] };
        const policy = reason ? await loadShadowEditorialPolicy() : undefined;
        const state = await runDailyShadow(storage, { day: input.day, checks: input.checks, registry, policy });
        console.log(JSON.stringify({ state, day: input.day }));
        break;
      }
      case "report":
        console.log(JSON.stringify(await dailyShadowReport(storage, subject), null, 2));
        break;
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
