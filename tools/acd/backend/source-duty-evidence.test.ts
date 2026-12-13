import assert from "node:assert/strict";
import { test } from "node:test";
import { withSourceDuties } from "./source-duty-evidence.ts";

const empty = { summary: "Credit analyst", aboutRole: "", responsibilities: [], requirements: [] };

test("extracts quoted duties when an official feed flattens headings and list items", () => {
  const first = "Prepare credit committee memoranda and portfolio risk analysis";
  const second = "Build financial models for new lending transactions.";
  const text = `Primary Responsibilities ${first} ${second} Qualifications Research shows that applicants often underestimate their experience.`;
  assert.deepEqual(withSourceDuties(empty, text).responsibilities, [first, second]);
});

test("uses HTML and Markdown duties without inheriting qualifications or changing supplied evidence", () => {
  const duty = "Analyse financing options for infrastructure investments.";
  const html = `<h3>Key Responsibilities</h3><ul><li>${duty}</li></ul><h3>Requirements</h3><p>Support customers with a relevant degree.</p>`;
  const candidate = withSourceDuties(empty, html);
  assert.deepEqual(candidate.responsibilities, [duty]);
  assert.equal(withSourceDuties(candidate, "Other capture"), candidate);
  assert.deepEqual(withSourceDuties(empty, "**Key Responsibilities** - " + duty + " **Requirements** - Manage a team for 5 years.")
    .responsibilities, [duty]);
  assert.deepEqual(withSourceDuties(empty, "A growing investment business with a competitive benefits package.").responsibilities, []);
});

test("retains substantive French excerpts and stays conservative about reporting lines", () => {
  const duty = "Préparer des analyses financières et des recommandations pour le comité de crédit.";
  const text = `Responsabilités principales : ${duty} Exigences : Un master est obligatoire.`;
  assert.deepEqual(withSourceDuties(empty, text).responsibilities, [duty]);
  assert.deepEqual(withSourceDuties(empty, "You will report directly to the Chief Financial Officer.").responsibilities, []);
});
