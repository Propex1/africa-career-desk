import { test } from "node:test";
import assert from "node:assert/strict";
import { JOBS, PROGRAMMES } from "../../../src/data/opportunities.ts";
import { integrationReviewEnabled, reviewBaseline } from "../../../src/lib/integration-review.ts";
import { visibleOnBoard } from "../../../src/lib/job-freshness.ts";
import { classifiedPreviewJobs } from "../../../src/lib/preview-job-visibility.ts";

test("local review cannot replace a hosted, production or candidate session", () => {
  const local = { NODE_ENV: "development", ACD_LOCAL_CATALOGUE_REVIEW: "1" } as const;
  assert.ok(integrationReviewEnabled(local));
  for (const change of [{ NODE_ENV: "production" }, { VERCEL: "1" }, { VERCEL_ENV: "preview" },
    { ACD_LOCAL_RELEASE_SESSION_FILE: "file" }, { ACD_LOCAL_CATALOGUE_REVIEW: "" }]) {
    assert.equal(integrationReviewEnabled({ ...local, ...change } as NodeJS.ProcessEnv), false);
  }
});

test("preserve eligible ACD1 routes, publication history and order without granting approval", () => {
  const day = "2026-12-23";
  const board = reviewBaseline([...JOBS, ...PROGRAMMES], day);
  const stable = (job: typeof JOBS[number]) => [job.id, job.slug, job.sourceUrl, job.applyUrl,
    job.publishedAt];
  assert.deepEqual(board.map(stable), JOBS.filter(job => visibleOnBoard(job, day)).map(stable));
  // One pre-existing editorial approval is carried by the legacy overlay.
  assert.deepEqual(board.filter(j => j.careerClassification?.status === "approved").map(j => j.id),
    ["DRAFT-e770d8631261"].filter(id => board.some(j => j.id === id)));
  assert.equal(new Set(board.map(job => job.id)).size, board.length);
  for (const id of ["DRAFT-85cadd45028c", "DRAFT-b569cba321c1"]) {
    assert.equal(board.find(j => j.id === id)?.careerClassification, undefined);
    assert.ok(!classifiedPreviewJobs(JOBS, day).some(j => j.id === id));
  }
  const closed = { ...JOBS[0], lifecycleStatus: "closed" as const };
  assert.deepEqual(reviewBaseline([closed, { ...JOBS[0], deadlineDate: "2026-12-22" }], day), []);
});
