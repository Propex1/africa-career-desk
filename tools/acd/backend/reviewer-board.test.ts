import test from "node:test";
import assert from "node:assert/strict";
import { reviewerBoard } from "../../../src/lib/reviewer-board.ts";

const day = "2026-12-23";
const draft = {
  title: "Analyst", company: "Example", location: "Africa", summary: "Review investments.",
  area: "Private Markets", sub: "Private Equity & Growth", deadline: day,
  method: "form", url: "https://example.org/jobs/42",
  board: { locations: [], jobFunction: "Investment", responsibilities: ["Model returns."],
    requirements: ["Finance degree."], notes: "Apply online." },
};
function raw(d = draft) {
  return JSON.stringify({day, total: 1, existing: 0, pending: 0, held: 0, drafts: [d]});
}
test("review is additive and does not grant approval or invent a location", () => {
  const [job] = reviewerBoard([], raw(), day);
  assert.match(job.slug, /^review-/);
  assert.equal(job.careerClassification?.status, "proposed");
  assert.equal(job.applyUrl, draft.url);
  assert.equal(job.country, undefined);
  const base = [job];
  assert.deepEqual(reviewerBoard(base, raw({...draft, title: "Renamed"}), day), base);
  assert.deepEqual(reviewerBoard(base, raw({...draft, url: draft.url+"2"}), day), base);
  assert.equal(base.length, 1);
});
test("reject invalid, incomplete, expired and future review entries", () => {
  for (const input of ["{}", raw({...draft, sub: "Other"}), raw({...draft, url: "http://example.org/jobs/42"}),
    raw({...draft, board: {...draft.board, requirements: []}})]) {
    assert.deepEqual(reviewerBoard([], input, day), []);
  }
  for (const date of ["2026-12-22", "2026-12-24"]) assert.deepEqual(reviewerBoard([], raw(), date), []);
});
