import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectMonitorExclusion } from "./monitor-recall.ts";

const base = {
  label: "OUT OF SCOPE", ruleIds: ["explicit_retail_function"], geography: "evidenced",
};
const analysis = "Support quality credit applications, annual credit reviews and portfolio administration.";
const advice = "Understand client needs and recommend suitable lending and wealth solutions.";
const advisoryDuties = `Key Responsibilities: ${advice} ${analysis} Required Experience: Client servicing.`;

test("returns an exact treasury duty for evidence review", () => {
  const duty = "Support the identification, analysis and reporting of short-term liquidity and funding requirements under the settlement system.";
  assert.deepEqual(inspectMonitorExclusion({ ...base, ruleIds: ["explicit_support_function"],
    description: `**Key Responsibilities** - ${duty} ### **Requirements** - Graduate degree.` }), {
    outcome: "review-evidence", reason: "liquidity-or-funding-analysis", citations: [duty],
  });
});

test("returns both credit work and advice as exact duties", () => {
  assert.deepEqual(inspectMonitorExclusion({ ...base, description: advisoryDuties }), {
    outcome: "review-evidence", reason: "financial-analysis-and-tailored-advice", citations: [analysis, advice],
  });
});

test("servicing and sales controls stay outside the evidence-review sample", () => {
  for (const duties of [
    "Answer product enquiries, open accounts and refer customers to the lending team.",
    "Grow sales from existing accounts and recommend suitable lending products.",
    "Action credit violation reports daily and maintain client data.",
  ]) {
    assert.equal(inspectMonitorExclusion({ ...base, description: `Key Responsibilities: ${duties}` }).outcome,
      "no-guard-signal");
  }
});

test("experience and a title leave the specialist duty unconfirmed", () => {
  assert.equal(inspectMonitorExclusion({ ...base, description: "Private Banking Relationship Manager" }).outcome,
    "duties-unavailable");
  const description = `Key Responsibilities: ${advice} Required Experience: ${analysis}`;
  assert.equal(inspectMonitorExclusion({ ...base, description }).outcome, "no-guard-signal");
});

test("requires affirmed Africa evidence and a targeted monitor exclusion", () => {
  for (const geography of ["unknown", "explicitly-non-africa"]) {
    assert.equal(inspectMonitorExclusion({ ...base, description: advisoryDuties, geography }).outcome,
      "geography-unconfirmed");
  }
  assert.equal(inspectMonitorExclusion({ ...base, label: "POSSIBLY RELEVANT", description: advisoryDuties }).outcome,
    "outside-analysis");
  assert.equal(inspectMonitorExclusion({ ...base, ruleIds: ["explicit_operating_function"], description: advisoryDuties }).outcome,
    "outside-analysis");
});
