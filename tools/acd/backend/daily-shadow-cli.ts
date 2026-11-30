import { readFile } from "node:fs/promises";
import * as registry from "../registry.ts";
import {
  abortDailyShadow, dailyShadowReport, runDailyShadow, setDailyInferencePause, type SourceCheck,
} from "./daily-shadow.ts";
import { localPool } from "./local.ts";

async function main() {
  const [command, subject, reason, ...extra] = process.argv.slice(2);
  if (!subject || extra.length || !["collect", "report", "abort", "pause", "resume"].includes(command)) {
    throw new Error("Usage: daily-shadow-cli.ts collect FILE | report DAY | abort DAY REASON | pause REASON | resume REASON");
  }
  const storage = localPool();
  try {
    switch (command) {
      case "collect": {
        const input = JSON.parse(await readFile(subject, "utf8")) as { day: string; checks: SourceCheck[] };
        const state = await runDailyShadow(storage, { day: input.day, checks: input.checks, registry });
        console.log(JSON.stringify({ state, day: input.day }));
        break;
      }
      case "report":
        console.log(JSON.stringify(await dailyShadowReport(storage, subject), null, 2));
        break;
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
