import assert from "node:assert/strict";
import { test } from "node:test";
import { screenEarlyRelevance, type EarlyRelevanceInput } from "./early-relevance.ts";
import type { ClassificationEvidence } from "../../../src/contracts/acd-v2.ts";

const technology = [
  "Design and maintain cloud infrastructure and network devices for production services.",
  "Investigate security incidents and resolve issues escalated by the service desk.",
  "Implement security controls and maintain a documented incident response process.",
];

function source(duties: string[], options: Partial<EarlyRelevanceInput> = {}) {
  const evidence: ClassificationEvidence = { summary: "Investment Analyst", aboutRole: "", responsibilities: duties, requirements: [] };
  return { evidence, completeOfficialSource: true, description: `Key Responsibilities:\n${duties.join("\n")}\nQualifications:\n`
    + "Applicants should have relevant experience and be available during the working hours stated in the official job description.",
    ...options };
}

test("screens only affirmative primary work across the targeted functions", () => {
  const examples = {
    "technology-operations": technology,
    "compliance-operations": ["Investigate suspicious transactions and record the findings.", "Review sanctions hits and escalate confirmed cases to Compliance."],
    "retail-branch-service": ["Resolve customer complaints and answer enquiries about retail accounts.", "Process cash withdrawals and handle card replacement requests at the counter."],
    "people-operations": ["Administer the HRIS and maintain employee records.", "Prepare payroll and monitor headcount reports for people managers."],
    "administrative-support": ["Manage calendars and schedule team meetings across time zones.", "Coordinate travel arrangements and prepare supporting documentation."],
    communications: ["Develop communications plans and prepare materials for the press office.", "Manage media relations and produce coverage reports for the communications team."],
    "internal-audit": ["Conduct internal audits and document deficiencies for remediation.", "Prepare audit findings and monitor closure of audit recommendations."],
  };
  for (const [reason, duties] of Object.entries(examples)) {
    const candidate = source(duties);
    const outcome = screenEarlyRelevance(candidate);
    assert.equal(outcome.disposition, "screen-out", reason);
    assert.equal(outcome.reason, reason);
    const { description } = candidate;
    assert.ok(description);
    assert.ok(outcome.excerpts.every(quote => description.includes(quote)));
  }
});

test("preserves mixed roles, inconclusive evidence and legally protected cases", () => {
  const mixed = source([...technology, "Build financial models for investment committee decisions on digital infrastructure."]);
  const narrowedPacket = { ...mixed, evidence: { ...mixed.evidence, responsibilities: technology } };
  for (const input of [narrowedPacket, source([...technology, "Conduct investment research on network businesses and compare prospective transactions."]),
    source(technology, { completeOfficialSource: false }),
    source(technology, { conflictingEvidence: true }), source(technology, { investmentLegalReview: true }),
    source(technology, { description: "Technology operations vacancy with no stated responsibilities." }),
    source(["Support technology teams with an initial assessment of their requests."]),
    source(technology, { description: "About the employer. " + "Our firm hires IT staff. ".repeat(16) })]) {
    assert.equal(screenEarlyRelevance(input).disposition, "continue");
  }
});

test("excludes an explicit foreign remit with affirmative duties and retains cross-border mandates", () => {
  const duties = ["Build financial models and financing proposals for client transactions.",
    "Present investment memoranda and structuring alternatives to the advisory team."];
  const input = source(duties, { location: "Mumbai, India" });
  assert.ok(input.description);
  assert.equal(screenEarlyRelevance(input).disposition, "continue");
  const aboutRole = "The successful candidate will join the Asia Pacific Advisory practice.";
  const regional = { ...input, description: `${aboutRole} ${input.description}`, evidence: { ...input.evidence, aboutRole } };
  assert.deepEqual(screenEarlyRelevance(regional), { disposition: "screen-out", reason: "explicit-non-african-remit", excerpts: [aboutRole] });
  const africa = "Lead origination for African markets, including energy projects in Kenya and Senegal.";
  assert.equal(screenEarlyRelevance({ ...regional, description: `${aboutRole} ${input.description.replace("Qualifications:", `${africa}\nQualifications:`)}`,
    evidence: { ...regional.evidence, responsibilities: [...duties, africa] } }).disposition, "continue");
  const legal = "Negotiate investment agreements as legal adviser for the financing team.";
  const legalInput = source([...duties, legal]);
  assert.equal(screenEarlyRelevance({ ...legalInput, description: `${aboutRole} ${legalInput.description}` }).disposition, "continue");
});
