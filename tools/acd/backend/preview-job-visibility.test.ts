import assert from "node:assert/strict";
import { test } from "node:test";
import { JOBS, JOB_EXPERIENCE_BUCKETS } from "../../../src/data/opportunities.ts";
import { candidateJobCountryKeys } from "./candidate-locations.ts";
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

test("protected preview preserves evidenced metadata and holds incomplete listings", () => {
  const day = "2026-12-11";
  const visible = classifiedPreviewJobs(JOBS, day);
  assert.ok(visible.length > 0);
  assert.ok(visible.every(job => job.locations?.length && JOB_EXPERIENCE_BUCKETS.includes(job.experienceBucket ?? "")));
  const multi = visible.find(job => job.id === "ACD-0035");
  assert.ok(multi);
  assert.deepEqual(candidateJobCountryKeys(multi), ["kenya", "nigeria", "senegal"]);
  const incomplete = JOBS.find(job => job.id === "DRAFT-afd673f177a7");
  assert.ok(incomplete);
  assert.deepEqual(classifiedPreviewJobs([incomplete], day), []);
  assert.deepEqual(previewSnapshotJobs([incomplete], day), []);
  const selected = JOBS.filter(job => job.id !== multi.id);
  assert.equal(previewSnapshotJobs(selected, day).some(job => job.id === multi.id), false);
});
