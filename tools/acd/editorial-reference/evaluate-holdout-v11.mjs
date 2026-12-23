import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import holdout from "./holdout-v1.json" with { type: "json" };
import development from "./editorial-benchmark-v1.json" with { type: "json" };
import baseline from "./framework-v1-evaluation.json" with { type: "json" };
import { assessFrameworkV11, ELIGIBILITY_V11 } from "./framework-v11.ts";
import { isCareerSelection } from "../../../src/data/career-taxonomy.ts";
import { JOB_FUNCTIONS } from "../../../src/data/job-functions.ts";

const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
export const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const axes = ["scope", "areaId", "subcategoryId", "jobFunction"];

export function holdoutInput(row, native = false) {
  if (!native || !row.originalLanguage) return { input: row.input, sourceRevision: row.sourceRevision };
  const { language, summary, responsibilities, sourceRevision } = row.originalLanguage;
  return { input: { ...row.input, summary, aboutRole: "", requirements: [], responsibilities }, sourceRevision, language };
}

const normal = value => String(value ?? "").toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function sourceKey(url) {
  try {
    const value = new URL(url);
    for (const key of value.searchParams.keys()) {
      if (/^utm_/i.test(key)) value.searchParams.delete(key);
    }
    value.searchParams.sort();
    return value.hostname.toLowerCase() + value.pathname.toLowerCase().replace(/\/$/, "") + value.search;
  } catch {
    return null;
  }
}

function tokens(value) {
  return new Set(normal(value).split(" ").filter(word => word.length >= 4));
}

function jaccard(left, right) {
  if (!left.size || !right.size) return 0;
  const intersection = [...left].filter(word => right.has(word)).length;
  return intersection / (left.size + right.size - intersection);
}

export function inspectSample() {
  const blocked = new Set([...development.cases.map(row => row.input.id), ...baseline.provisionalChallenges.map(row => row.id)]);
  const reviewed = [];
  const overlapWarnings = [];
  for (const row of [...development.cases, ...holdout.cases]) {
    const { id, title, company, sourceUrl, responsibilities } = row.input;
    const included = holdout.cases.includes(row);
    if (included) assert.ok(!blocked.has(id), `Development case overlap: ${id}`);
    const key = sourceKey(sourceUrl);
    const titleKey = normal(title);
    const employer = normal(company);
    const dutyWords = tokens(responsibilities.join(" "));
    if (included) for (const previous of reviewed) {
      assert.notEqual(id, previous.id, "Duplicate vacancy");
      if (key && key === previous.key) overlapWarnings.push({ id, otherId: previous.id, sameSourceUrl: true });
      assert.ok(!employer || employer !== previous.employer || titleKey !== previous.titleKey, `Duplicate employer/title: ${id} / ${previous.id}`);
      const similarity = jaccard(dutyWords, previous.dutyWords);
      if (dutyWords.size >= 16 && previous.dutyWords.size >= 16 && similarity >= 0.7)
        overlapWarnings.push({ id, otherId: previous.id, dutyTokenJaccard: Number(similarity.toFixed(3)) });
    }
    reviewed.push({ id, key, titleKey, employer, dutyWords });
  }
  return overlapWarnings;
}

function verifySource() {
  const index = read("./reference-index.json");
  const recovered = read("./generated/recovered-history.json");
  assert.equal(index.sourceRef, holdout.sourceRef);
  assert.equal(recovered.sourceRef, holdout.sourceRef);
  const source = new Map(recovered.records.map(row => [row.referenceId, row]));
  const refs = new Map(index.recordShards.flatMap(name => read(name).records).map(row => [row.id, row]));
  const workbook = new Map(read("./historical-workbook-candidates.json").records.map(row => [row.id, row]));
  for (const row of holdout.cases) {
    const id = row.input.id;
    if (row.kind === "workbook-rejection") {
      const original = workbook.get(id);
      assert.equal(digest(original.sourceObservations), row.sourceRevision, id);
      assert.deepEqual(original.historicalDecisions, row.historical.originalDecisions, id);
      assert.equal(original.linkedCanonicalId, row.historical.linkedCanonicalId, id);
      assert.equal(original.sourceUrl ?? "", row.input.sourceUrl, id);
      assert.deepEqual(row.input.responsibilities, [], id);
      continue;
    }
    const record = source.get(id);
    const found = record.current ?? record.observations.filter(item => typeof item.payload?.title === "string").at(-1)?.payload;
    const ref = refs.get(id);
    assert.equal(digest(found), row.sourceRevision, id);
    assert.equal(ref.sourceRevision, row.sourceRevision, id);
    assert.equal(ref.title, row.input.title, id);
    assert.equal(ref.company, row.input.company, id);
    assert.deepEqual(ref.confirmedLabel ?? null, row.ownerConfirmed, id);
    assert.deepEqual(ref.historicalFacts, row.historical.projection, id);
    assert.deepEqual(ref.previousReview ?? null, row.historical.priorReview, id);
    for (const field of ["responsibilities", "requirements"]) assert.deepEqual(found[field] ?? [], row.input[field], id + field);
    for (const field of ["summary", "aboutRole"]) assert.deepEqual(found[field] ?? "", row.input[field], id + field);
    for (const field of ["country", "region", "locationDisplay", "boardSection", "applyUrl", "deadlineDate", "lifecycleStatus", "publicationStatus"])
      assert.deepEqual(found[field], row.input[field], id + field);
    assert.equal(found.sourceUrl ?? found.applyUrl ?? "", row.input.sourceUrl, id);
    const native = row.originalLanguage;
    if (native) {
      const { language, summary, responsibilities } = native;
      assert.equal(native.sourceField, "sourceDescription", id);
      assert.equal(digest({ sourceRevision: row.sourceRevision, language, summary, responsibilities }), native.sourceRevision, id);
      for (const excerpt of [summary, ...responsibilities]) assert.ok(found.sourceDescription.includes(excerpt), id + " native excerpt");
    }
  }
}

export function flatten(scope, result) {
  return result.kind === "mapped"
    ? { scope, areaId: result.classification.areaId, subcategoryId: result.classification.subcategoryId, jobFunction: result.classification.jobFunction }
    : { scope, areaId: result.suggestedAreaId ?? null, subcategoryId: null, jobFunction: result.suggestedJobFunction ?? null };
}

function outcomes(input) {
  const candidate = assessFrameworkV11(input, holdout.asOfDate);
  return { ...flatten(candidate.eligibility.decision, candidate.classification),
    reasons: candidate.eligibility.reasons, evidence: candidate.evidence,
    africaRelevance: candidate.eligibility.checks.africaRelevance,
    publicationReadiness: candidate.publicationReadiness };
}

function diagnosis(actual, review) {
  const tags = [];
  if (actual.scope === "in-scope" && review.scope === "outside-future-scope") tags.push("suspected-false-inclusion");
  if (actual.scope === "outside-future-scope" && review.scope === "in-scope") tags.push("suspected-false-exclusion");
  if (actual.scope === "in-scope" && review.scope === "needs-review") tags.push("eligibility-review-bypassed");
  if (actual.scope === "needs-review" && review.scope === "in-scope") tags.push("eligible-vacancy-held-for-review");
  if (actual.scope === "needs-review" && review.scope === "outside-future-scope") tags.push("outside-scope-vacancy-held-for-review");
  if (actual.scope === "outside-future-scope" && review.scope === "needs-review") tags.push("negative-decision-on-uncertain-evidence");
  if (!actual.subcategoryId && review.subcategoryId) tags.push("mapping-abstention-where-mapping-proposed");
  if (actual.subcategoryId && !review.subcategoryId) tags.push("mapping-where-review-left-unresolved");
  for (const axis of ["areaId", "subcategoryId", "jobFunction"])
    if (actual[axis] && review[axis] && actual[axis] !== review[axis]) tags.push(`suspected-${axis}-error`);
  return tags;
}

function summarize(rows) {
  const count = fn => rows.filter(fn).length;
  const countBy = fn => Object.fromEntries([...new Set(rows.flatMap(fn))].sort().map(key => [key, count(row => fn(row).includes(key))]));
  return {
    cases: rows.length,
    agreement: Object.fromEntries(axes.map(axis => [axis, count(row => row.candidate[axis] === row.editorial[axis])])),
    allFieldsAgreement: count(row => axes.every(axis => row.candidate[axis] === row.editorial[axis])),
    eligibilityTransitions: countBy(row => [`${row.editorial.scope} -> ${row.candidate.scope}`]),
    candidateScope: countBy(row => [row.candidate.scope]), analystScope: countBy(row => [row.editorial.scope]),
    candidateUnresolved: count(row => row.candidate.subcategoryId === null), analystUnresolved: count(row => row.editorial.subcategoryId === null),
    diagnoses: countBy(row => row.diagnoses),
  };
}

export function evaluateHoldout({ checkSource = false } = {}) {
  assert.equal(holdout.cases.length, 90);
  const overlapWarnings = inspectSample();
  if (checkSource) verifySource();
  const rows = holdout.cases.map(row => {
    const { input, originalLanguage, editorial } = row;
    assert.ok(!editorial.subcategoryId || isCareerSelection(editorial), input.id);
    assert.ok(!editorial.jobFunction || JOB_FUNCTIONS.includes(editorial.jobFunction), input.id);
    assert.ok(editorial.dutyNumbers.every(number => input.responsibilities[number - 1]), input.id);
    const candidate = outcomes(input);
    const native = originalLanguage ? outcomes(holdoutInput(row, true).input) : null;
    return { id: input.id, title: input.title, employer: input.company, kind: row.kind, stratum: row.stratum,
      inputLanguage: row.inputLanguage, sourceRevision: row.sourceRevision, ownerConfirmed: row.ownerConfirmed,
      editorial, candidate, diagnoses: diagnosis(candidate, editorial),
      native: native && { language: originalLanguage.language, entirePosting: false, sourceRevision: originalLanguage.sourceRevision,
        candidate: native, changedAxes: axes.filter(axis => native[axis] !== candidate[axis]) } };
  });
  const confirmed = rows.filter(row => row.ownerConfirmed);
  assert.equal(confirmed.length, 0, "Add an independently confirmed scoring cohort before reporting accuracy");
  return {
    datasetVersion: holdout.version, datasetDigest: digest(holdout), sourceRef: holdout.sourceRef,
    classifier: ELIGIBILITY_V11, classifierBase: holdout.classifierBase,
    confirmed: { cases: confirmed.length, accuracy: null },
    provisional: summarize(rows.filter(row => row.kind === "recovered-job")),
    evidenceGaps: summarize(rows.filter(row => row.kind === "workbook-rejection")),
    pairedOriginalLanguage: rows.filter(row => row.native).map(row => ({ id: row.id, ...row.native, editorialInput: row.candidate })),
    overlapWarnings, rows,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = evaluateHoldout({ checkSource: process.argv.includes("--verify-source") });
  const output = process.argv.includes("--summary") ? { ...report, rows: undefined } : report;
  process.stdout.write(JSON.stringify(output, null, 2) + "\n");
}
