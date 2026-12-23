import { test } from "node:test";
import assert from "node:assert/strict";
import { JOBS } from "../../../src/data/opportunities.ts";
import { integratedSnapshotJobs, resolvePreviewJob } from "../../../src/lib/preview-job-visibility.ts";
import { integratedCatalogue } from "./integrated-catalogue.ts";

test("protected integration preserves reviewed routes and never adds missing roles to a partial result", () => {
  const day = "2026-12-23";
  const source = integratedCatalogue([], "a".repeat(40), day);
  assert.deepEqual(source.boards.Jobs,JOBS.map(j=>j.id));
  const board = integratedSnapshotJobs(JOBS,day);
  assert.equal(board.length,114);
  for (const job of board) {
    assert.equal(resolvePreviewJob(board,job.slug)?.id,job.id);
    assert.equal(integratedSnapshotJobs([job],day).length,1);
    assert.equal(integratedSnapshotJobs([{...job,summary:"changed"}],day).length,0);
    assert.equal(integratedSnapshotJobs([{...job,lifecycleStatus:"closed"}],day).length,0);
  }
  assert.equal(integratedSnapshotJobs([],day).length,0);
  const unmapped = board.find(j=>!j.careerClassification);
  assert.ok(unmapped);
  assert.deepEqual(integratedSnapshotJobs([{...unmapped,sourceUrl:"https://example.org"}],day),[]);
});

test("an old detail link resolves only to an unambiguous role from the same employer", () => {
  const job = JOBS.find(j=>j.sourceUrl)!;
  const discovery = {...job,slug:"discovery-slug",id:"discovery:11111111-1111-1111-1111-111111111111"};
  assert.equal(resolvePreviewJob([discovery],job.slug),discovery);
  assert.equal(resolvePreviewJob([discovery,discovery],job.slug),undefined);
  assert.equal(resolvePreviewJob([{...discovery,company:"other"}],job.slug),undefined);
});
