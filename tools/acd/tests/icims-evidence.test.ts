import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { collectScatecIcims } from "../icims-evidence.ts";

const origin = "https://careers-scatec.icims.com";
const role = origin + "/jobs/2578/project-cost-controller/job";
const apply = origin + "/jobs/2578/project-cost-controller/login";
const title = "Project Cost Controller";
const duty = "Maintain project cost forecasts.";
const sourceText = `${title}\n\nCape Town\n\n${duty}`;
const contentHash = createHash("sha256").update(sourceText).digest("hex");
const checkedAt = "2026-12-01T20:25:00Z";

function captured() {
  return {
    index: { url: "https://www.scatec.com/en/career/vacant-positions/", text: "L9: 【1†Controller†careers-scatec.icims.com】\nL10: 【2†Analyst†careers-scatec.icims.com】\nL11: [Button: Load more]" },
    listingPages: [
      { url: origin + "/jobs/search?ss=1", text: "L0: ## Search Results Page 1 of 2\nL1:   * 【4†Job Title Project Cost Controller】\nL2: ID\nL3:     2026-2578" },
      { url: origin + "/jobs/search?pr=1", text: "L0: ## Search Results Page 2 of 2\nL1:   * 【4†Job Title Analyst】\nL2: ID\nL3:     2026-2579" },
    ],
    postings: [{
      sourceKey: "2578",
      detail: { url: role, checkedAt, text: `L10: # ${title}\nL14: Job ID\nL15:     2026-2578\nL20: Location : City\nL21: Cape Town\nL40:   * ${duty}\nL80: 【2†Apply for this job online Apply】` },
      apply: { url: apply, checkedAt, requestedUrl: role + "?apply=yes&mode=apply", text: "L5: # Enter Your Information\nL7: Email [Input]" },
    }],
  };
}

const prior = {
  checks: [{
    sourceId: "registry-employer-309-scatec-careers",
    result: { observations: [{ sourceVacancyKey: "2578", sourceUrl: role, sourceText, contentHash }] },
    vacancies: [{ vacancy: { sourceKey: "2578", title, location: "Cape Town", description: duty, sourceUrl: role, applyUrl: apply, requisitionId: "2026-2578" } }],
  }],
};

test("reconciles explicit iCIMS pages and returns a same-requisition verification bound to retained evidence", () => {
  const result = collectScatecIcims(captured(), prior);
  assert.equal(result.outcome, "partial");
  assert.deepEqual(result.pagination, { checked: [1, 2], reported: 2 });
  assert.equal(result.index.linksVisible, 2);
  assert.deepEqual(result.counts, { uniqueListings: 2, detailAttempted: 1, detailVisible: 1,
    listedDetailMatches: 1, applyFollowed: 1, applyEntryVisible: 1, applyVerified: 1 });
  assert.deepEqual(result.attestations, [{
    sourceKey: "2578", sourceCheckedAt: checkedAt, applyCheckedAt: checkedAt,
    sourceUrl: role, applyUrl: apply, requisitionId: "2026-2578", contentHash, deadline: null,
  }]);
});

test("handles missing pages, duplicate requisitions and empty or unreadable boards without declaring closure", () => {
  const missing = captured();
  missing.listingPages.pop();
  assert.match(collectScatecIcims(missing).issues.join(" "), /sequence is incomplete/);
  const missingSelection = captured();
  missingSelection.listingPages.shift();
  const unlisted = collectScatecIcims(missingSelection, prior);
  assert.equal(unlisted.counts.detailVisible, 1);
  assert.equal(unlisted.counts.applyEntryVisible, 1);
  assert.equal(unlisted.counts.listedDetailMatches, 0);
  assert.equal(unlisted.attestations.length, 0);
  const duplicate = captured();
  duplicate.listingPages[1].text = duplicate.listingPages[1].text.replace("2026-2579", "2026-2578");
  const duplicateResult = collectScatecIcims(duplicate, prior);
  assert.equal(duplicateResult.outcome, "failed");
  assert.equal(duplicateResult.counts.uniqueListings, 0);
  assert.equal(duplicateResult.attestations.length, 0);
  assert.match(duplicateResult.issues.join(" "), /repeated requisition/);
  const empty = captured();
  empty.listingPages[0].text = "Page unavailable";
  empty.listingPages[1].text = "Page unavailable";
  assert.equal(collectScatecIcims(empty, prior).outcome, "failed");
  assert.match(collectScatecIcims(empty).issues.join(" "), /do not establish closure/);
});

test("withholds a morning attestation for generic, wrong-role or changed evidence", () => {
  const generic = captured();
  generic.postings[0].apply.url = origin + "/jobs/intro";
  assert.equal(collectScatecIcims(generic, prior).counts.applyVerified, 0);
  const wrongRole = captured();
  wrongRole.postings[0].apply.requestedUrl = role.replace("2578", "8899") + "?apply=yes&mode=apply";
  assert.equal(collectScatecIcims(wrongRole, prior).attestations.length, 0);
  const wrongId = captured();
  wrongId.postings[0].detail.text = wrongId.postings[0].detail.text.replace("2026-2578", "2026-8888");
  assert.equal(collectScatecIcims(wrongId, prior).counts.detailVisible, 0);
  const changedDuty = captured();
  changedDuty.postings[0].detail.text = changedDuty.postings[0].detail.text.replace(duty, "Administer project filings.");
  const changed = collectScatecIcims(changedDuty, prior);
  assert.equal(changed.counts.applyVerified, 1);
  assert.deepEqual(changed.attestations, []);
  const changedDeadline = captured();
  changedDeadline.postings[0].detail.text += "\nL82: Closing date: 03 December";
  assert.deepEqual(collectScatecIcims(changedDeadline, prior).attestations, []);
});
