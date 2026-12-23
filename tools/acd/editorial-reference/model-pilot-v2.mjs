import { readFileSync } from "node:fs";
import { ACD_V2_TAXONOMY_VERSION } from "../../../src/contracts/acd-v2.ts";
import holdout from "./holdout-v1.json" with { type: "json" };
import development from "./editorial-benchmark-v1.json" with { type: "json" };
import selection from "./pilot-selection-v2.json" with { type: "json" };
import { digest, flatten, holdoutInput } from "./evaluate-holdout-v11.mjs";
import { prepareEvaluationAttempt, validateConfig } from "./model-evaluation-v1.mjs";
import { decodePilotProposal, makePilotBody, PILOT_PROMPT_VERSION, PILOT_VALIDATOR_VERSION } from "./classification-pilot-v2.ts";

const sources = new Map([...holdout.cases, ...development.cases].map(row => [row.input.id, row]));
const holdoutIds = new Set(holdout.cases.map(row => row.input.id));

export function createPilotPlan() {
  const config = validateConfig(selection.config);
  if (holdout.sourceRef !== development.sourceRef || new Set(selection.cases.map(row => row.id)).size !== config.maxCases ||
      selection.cases.length !== config.maxCases) throw new Error("Invalid frozen pilot selection");

  const cases = selection.cases.map(row => {
    const record = sources.get(row.id);
    if (!record || (row.view === "original" && !record.originalLanguage)) throw new Error(`Missing fixed pilot evidence: ${row.id}`);
    const { input, sourceRevision, language } = holdoutInput(record, row.view === "original");
    // Field allow-list. Role summaries were screened for editorial verdicts. Original views
    // replace the English summary and duties entirely with already-verified excerpts.
    const selected = { id: input.id, company: input.company, title: input.title, summary: input.summary,
      aboutRole: "", responsibilities: input.responsibilities, requirements: [], country: input.country,
      locationDisplay: input.locationDisplay };
    const request = {
      input: { ...selected, sourceUrl: input.sourceUrl, boardSection: input.boardSection },
      sourceRevision, evidenceRevision: digest(selected), investmentLegalReview: row.investmentLegalReview === true,
    };
    const attempt = prepareEvaluationAttempt(request, makePilotBody(request, config), config);
    return { ...attempt, archiveRevision: record.sourceRevision, view: row.view,
      language: language ?? "en", cohort: holdoutIds.has(row.id) ? "holdout" : "development-control", focus: row.focus };
  });
  const maxSpendNanoUsd = Math.floor(config.budgetUsd * 1_000_000_000);
  const allAttemptsReserve = config.maxAttemptsPerCase * cases.reduce((sum, row) => sum + row.reserveNanoUsd, 0);
  if (allAttemptsReserve > maxSpendNanoUsd) throw new Error("Pilot cap cannot cover the full pre-registered selection and retry envelope");
  const evaluationCodeDigest = digest(["classification-pilot-v2.ts", "model-pilot-v2.mjs",
    "run-model-pilot-v2.mjs", "model-evaluation-v1.mjs"].map(file => readFileSync(new URL(file, import.meta.url), "utf8")));
  const plan = {
    evaluationCodeDigest, protocol: selection.version, promptVersion: PILOT_PROMPT_VERSION, validatorVersion: PILOT_VALIDATOR_VERSION,
    taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
    sourceRef: holdout.sourceRef, holdoutDigest: digest(holdout), developmentDigest: digest(development),
    provider: "openai-responses", reasoning: "medium", config, maxSpendNanoUsd,
    maxRequests: cases.length * config.maxAttemptsPerCase, expectedMaximumReserveNanoUsd: allAttemptsReserve,
    cases: cases.map(row => ({ id: row.request.input.id, archiveRevision: row.archiveRevision, sourceRevision: row.request.sourceRevision,
      evidenceRevision: row.request.evidenceRevision, investmentLegalReview: row.request.investmentLegalReview,
      requestDigest: row.requestDigest, inputTokenCeiling: row.inputTokenCeiling, reserveNanoUsd: row.reserveNanoUsd,
      view: row.view, language: row.language, cohort: row.cohort, focus: row.focus })),
  };
  return { config, cases, manifest: { ...plan, approvalDigest: digest(plan) } };
}

function rawDecision(output) {
  const { areaId, subcategoryId, jobFunction } = output.classification;
  return { scope: output.eligibility.decision, areaId, subcategoryId, jobFunction };
}

const axes = ["scope", "areaId", "subcategoryId", "jobFunction"];
const count = (rows, predicate) => rows.filter(predicate).length;

function cohort(rows) {
  const validated = rows.filter(row => row.effective);
  const agreement = field => Object.fromEntries(axes.map(axis =>
    [axis, count(validated, row => row[field][axis] === row.reference[axis])]));
  return {
    planned: rows.length, validated: validated.length,
    outcomes: Object.fromEntries([...new Set(rows.map(row => row.outcome))]
      .map(outcome => [outcome, count(rows, row => row.outcome === outcome)])),
    readyForHumanReview: count(validated, row => row.review.required),
    rawMapped: count(validated, row => row.raw.subcategoryId !== null),
    proposedMapped: count(validated, row => row.effective.subcategoryId !== null),
    mappingAbstentions: count(validated, row => row.effective.subcategoryId === null),
    scopeAbstentions: count(validated, row => row.effective.scope === "needs-review"),
    scopeRoutedToReview: count(validated, row => row.raw.scope !== "needs-review" && row.effective.scope === "needs-review"),
    rawAgreement: agreement("raw"), effectiveAgreement: agreement("effective"),
  };
}

export function reviewPilotJournal(events) {
  const { manifest, cases } = createPilotPlan();
  if (events[0]?.event !== "run-start" || digest(events[0].manifest) !== digest(manifest))
    throw new Error("Journal does not match the frozen pilot plan");
  const outcomes = new Map();
  const expectedIds = new Set(cases.map(row => row.request.input.id));
  for (const entry of events.filter(value => value.event === "case-result")) {
    if (!expectedIds.has(entry.id) || outcomes.has(entry.id)) throw new Error("Unexpected or duplicate journal case");
    outcomes.set(entry.id, entry);
  }
  const rows = cases.map(row => {
    const { request, language, view } = row;
    const id = request.input.id;
    const { editorial, ownerConfirmed } = sources.get(id);
    const reference = ownerConfirmed ? { scope: ownerConfirmed.scope, ...ownerConfirmed.selection, jobFunction: ownerConfirmed.function } :
      Object.fromEntries(axes.map(axis => [axis, editorial[axis]]));
    const saved = outcomes.get(id);
    const outcome = saved?.outcome ?? "unrecorded";
    const model = outcome === "validated" ? decodePilotProposal(request, saved.modelOutput,
      { model: saved.proposal.producer.model, createdAt: saved.proposal.createdAt }) : null;
    if (model && (model.outcome !== "validated" || model.proposal.producer.model !== manifest.config.model ||
        ["proposal", "evidenceRevision", "citations", "editorialReview", "publicationReadiness"].some(key => digest(model[key]) !== digest(saved[key]))))
      throw new Error(`Stored proposal does not pass exact replay: ${id}`);
    return { id, language, view, cohort: row.cohort, outcome, validationError: saved?.validationError ?? null, reference,
      raw: model ? rawDecision(model.modelOutput) : null, review: model?.editorialReview ?? null,
      effective: model ? flatten(model.proposal.scopeRecommendation, model.proposal.result) : null, ownerConfirmed: Boolean(ownerConfirmed) };
  });
  return {
    approvalDigest: manifest.approvalDigest,
    completed: events.at(-1)?.event === "run-end",
    holdoutProvisional: cohort(rows.filter(row => row.cohort === "holdout" && !row.ownerConfirmed)),
    developmentProvisional: cohort(rows.filter(row => row.cohort === "development-control" && !row.ownerConfirmed)),
    existingOwnerControl: cohort(rows.filter(row => row.ownerConfirmed)),
    independentlyConfirmedHoldoutLabels: 0,
    independentlyMeasuredAccuracy: null,
    originalLanguageViews: cohort(rows.filter(row => row.view === "original")),
    rows,
  };
}
