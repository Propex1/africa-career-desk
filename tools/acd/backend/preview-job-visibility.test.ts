import assert from "node:assert/strict";
import { test } from "node:test";
import { JOBS } from "../../../src/data/opportunities.ts";
import { classifiedPreviewJobs, previewSnapshotJobs } from "../../../src/lib/preview-job-visibility.ts";

test("preview discovery excludes stale proposals, ineligible jobs and unreviewed intake", () => {
  const day = "2026-12-08";
  const visible = classifiedPreviewJobs(JOBS, day);
  const entry = visible.find(job => job.careerClassification?.status === "proposed");
  assert.ok(entry);
  const raw = JOBS.find(job => job.id === entry.id);
  assert.ok(raw);
  const changed = { ...raw, summary: raw.summary + " Changed duties." };
  const inbound = { ...raw, id: "private-unreviewed-intake", slug: "private-unreviewed-intake" };
  const closed = { ...raw, lifecycleStatus: "closed" as const };
  const staleSource = { ...raw, sourceUrl: "https://example.invalid/superseded" };
  const expired = { ...raw, deadlineDate: "2026-12-07" };
  assert.deepEqual(classifiedPreviewJobs([changed, inbound, closed, staleSource, expired], day), []);
  assert.deepEqual(previewSnapshotJobs([changed, inbound, closed, staleSource, expired], day), []);
  assert.deepEqual(previewSnapshotJobs([raw], day), [entry]);
  assert.equal(raw.careerClassification, undefined);
});
