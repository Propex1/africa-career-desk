import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { collectScatecIcims } from "../icims-evidence.ts";

const origin = "https://careers-scatec.icims.com";
const role = origin + "/jobs/2578/project-cost-controller/job";
const apply = origin + "/jobs/2578/project-cost-controller/login";
const title = "Project Cost Controller";
const duty = "Maintain project cost forecasts.";
const secondDuty = "Review outstanding project commitments.";
const description = `${duty}\n${secondDuty}`;
const sourceText = `${title}\n\nCape Town\n\n${description}`;
const contentHash = createHash("sha256").update(sourceText).digest("hex");
const checkedAt = "2026-12-01T20:25:00Z";

function captured() {
  return {
    index: { url: "https://www.scatec.com/en/career/vacant-positions/", checkedAt, text: "L9: 【1†Controller†careers-scatec.icims.com】\nL10: 【2†Analyst†careers-scatec.icims.com】\nL11: [Button: Load more]" },
    listingPages: [
      { url: origin + "/jobs/search?ss=1", checkedAt, text: "L0: ## Search Results Page 1 of 2\nL1:   * 【4†Job Title Project Cost Controller】\nL2: ID\nL3:     2026-2578" },
      { url: origin + "/jobs/search?pr=1", checkedAt, text: "Crawled: yesterday;\nL0: ## Search Results Page 2 of 2\nL1:   * 【4†Job Title Analyst】\nL2: ID\nL3:     2026-2579" },
    ],
    postings: [{
      sourceKey: "2578",
      detail: { url: role, checkedAt, text: `L10: # ${title}\nL14: Job ID\nL15:     2026-2578\nL20: Location : City\nL21: Cape Town\nL39: What you’ll be doing\nL40:   * ${duty}\nL41:   * ${secondDuty}\nL42: What you’ll gain\nL80: 【2†Apply for this job online Apply】` },
      apply: { url: apply, checkedAt, requestedUrl: role + "?apply=yes&mode=apply", text: "L5: # Enter Your Information\nL7: Email [Input]" },
    }],
  };
}

const prior = {
  checks: [{
    sourceId: "registry-employer-309-scatec-careers",
    result: { observations: [{ sourceVacancyKey: "2578", sourceUrl: role, sourceText, contentHash }] },
    vacancies: [{ vacancy: { sourceKey: "2578", title, location: "Cape Town", description, sourceUrl: role, applyUrl: apply, requisitionId: "2026-2578" } }],
  }],
};

test("reconciles explicit iCIMS pages and returns a same-requisition verification bound to retained evidence", () => {
  const result = collectScatecIcims(captured(), prior);
  assert.equal(result.outcome, "partial");
  assert.deepEqual(result.pagination, { checked: [1, 2], reported: 2 });
  assert.equal(result.index.linksVisible, 2);
  assert.equal(result.parity.counts, "equal");
  assert.equal(result.parity.identities, "unknown");
  assert.equal(result.listingPages[1].readerCrawlLabel, "yesterday");
  assert.equal(result.listingPages[1].checkedAt, checkedAt);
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
  const timestampMissing = captured();
  timestampMissing.listingPages[0].checkedAt = "unknown";
  assert.equal(collectScatecIcims(timestampMissing, prior).listingPages[0].checkedAt, null);
  assert.deepEqual(collectScatecIcims(timestampMissing, prior).attestations, []);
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

test("matches a retained excerpt without reusing its digest when another duty changed", () => {
  const excerpt = structuredClone(prior);
  excerpt.checks[0].vacancies[0].vacancy.description = duty;
  const oldText = `${title}\n\nCape Town\n\n${duty}`;
  excerpt.checks[0].result.observations[0].sourceText = oldText;
  excerpt.checks[0].result.observations[0].contentHash = createHash("sha256").update(oldText).digest("hex");
  const earlier = captured();
  earlier.postings[0].detail.checkedAt = "2026-12-01T19:25:00Z";

  const unchanged = collectScatecIcims(captured(), excerpt, earlier);
  assert.equal(unchanged.rechecks[0].comparison, "same-visible-duties");
  assert.equal(unchanged.rechecks[0].retainedScope, "retained-excerpt-present");
  assert.deepEqual(unchanged.attestations, []);
  const current = captured();
  current.postings[0].detail.text = current.postings[0].detail.text.replace(secondDuty, "Negotiate project equity financing.");
  const changed = collectScatecIcims(current, excerpt, earlier);
  assert.equal(changed.rechecks[0].comparison, "visible-duties-changed");
  assert.equal(changed.rechecks[0].retainedScope, "retained-excerpt-present");
  assert.equal(changed.rechecks[0].nextAction, "hold-for-current-editorial-evidence");
  assert.deepEqual(changed.attestations, []);

  const incomplete = captured();
  incomplete.postings[0].detail.text = incomplete.postings[0].detail.text.replace(`L41:   * ${secondDuty}\n`, "");
  assert.equal(collectScatecIcims(incomplete, prior).rechecks[0].dutyEvidence.scope, "missing-or-incomplete");
  assert.deepEqual(collectScatecIcims(incomplete, prior).attestations, []);
});

test("separates equal listing counts from conflicting identities and holds a closed detail", () => {
  const capture = captured();
  const index = { ...capture.index, visiblePostingUrls: [role, origin + "/jobs/9999/analyst/job"] };
  const different = collectScatecIcims({ ...capture, index }, prior);
  assert.deepEqual(different.parity, { counts: "equal", identities: "different", indexOnly: ["9999"], atsOnly: ["2579"] });
  const earlier = captured();
  earlier.listingPages[1].text = earlier.listingPages[1].text.replace("2026-2579", "2026-9999");
  assert.deepEqual(collectScatecIcims(capture, prior, earlier).listingChanges,
    { onlyInCurrentCapture: ["2579"], onlyInEarlierCapture: ["9999"] });

  capture.postings[0].detail.text = "L10: # This job is no longer available.";
  const closure = collectScatecIcims(capture, prior);
  assert.equal(closure.details[0].source, "closed-detail");
  assert.equal(closure.details[0].listingIdentity, "conflicting");
  assert.equal(closure.counts.listedDetailMatches, 0);
  assert.equal(closure.rechecks[0].nextAction, "hold-for-source-review");
  assert.deepEqual(closure.attestations, []);

  const wrongTitle = captured();
  wrongTitle.listingPages[0].text = wrongTitle.listingPages[0].text.replace(title, "Senior Equity Analyst");
  const conflict = collectScatecIcims(wrongTitle, prior);
  assert.equal(conflict.details[0].listingIdentity, "conflicting");
  assert.equal(conflict.counts.listedDetailMatches, 0);
  assert.deepEqual(conflict.attestations, []);
});
