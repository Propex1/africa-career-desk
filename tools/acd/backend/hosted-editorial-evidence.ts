import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { ClassificationEvidence } from "../../../src/contracts/acd-v2.ts";
import { recordDiscovery, type DiscoveryInput, type DiscoveryProvenance } from "./discovery.ts";
import { monitorText } from "./official-application.ts";
import { jsonHash } from "./revisions.ts";
import { withSourceDuties } from "./source-duty-evidence.ts";

type ObservedInput = {
  id: string; title: string; company: string; sourceUrl: string; employerId?: string; evidence: ClassificationEvidence;
};

export interface SealedEditorialObservation {
  case_id: string;
  revision_id: string;
  source_revision: string;
  observed_evidence_revision: string;
  record_revision: string;
  source_id: string;
  source_key: string;
  input_hash: string;
  state: string;
  source_review: { sourceUrl: string; verifiedApplyUrl: string; contentHash: string; identity: string; availability: string } | null;
  payload: {
    classificationInput: ObservedInput;
    provenance: DiscoveryProvenance;
    boardSection: string;
    country?: string;
    locationDisplay?: string;
    applyUrl?: string;
    deadlineDate?: string;
    availability: DiscoveryInput["availability"];
    investmentLegalReview: boolean;
  };
}

interface CheckedExcerpts {
  caseId: string;
  observedRevisionId: string;
  sourceRevision: string;
  evidenceRevision: string;
  recordRevision: string;
  retainedDescriptionSha256: string;
  deadlineExcerpt?: string;
  deadlineDate?: string;
  aboutRoleExcerpt?: string;
  responsibilityExcerpts?: string[];
}

export interface HostedEditorialExcerptPacket {
  day: string;
  inputHash: string;
  cases: CheckedExcerpts[];
}

export interface CurrentDeadlineFinding {
  caseId: string;
  observedRevisionId: string;
  sourceUrl: string;
  excerpt: string;
  deadline: string;
  checkedAt: string;
  contentHash: string;
  workflowRunId: string;
  workflowAttempt: number;
}

const dayFormatter = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/Zurich" });
const runDay = "2026-12-13";

export async function readHostedEvidenceObservations(pool: Pool) {
  const { rows } = await pool.query<SealedEditorialObservation>(`
    SELECT i.case_id,i.revision_id,r.source_revision,acd.editorial_hash(r.payload) AS record_revision,
      acd.editorial_hash(jsonb_build_array(r.source_revision,r.payload->'country',r.payload->'locationDisplay',
        r.payload->'boardSection',r.payload->'investmentLegalReview',
        coalesce(r.payload->'careerClassification'->>'jobFunction'='Investment Legal',false))) AS observed_evidence_revision,
      r.payload,d.source_id,d.source_key,i.source_review,x.input_hash,x.state
    FROM acd.daily_shadow_items i JOIN acd.daily_shadow_runs x ON x.day=i.day AND x.cycle_id=i.cycle_id
    JOIN acd.editorial_discoveries d ON d.id=i.discovery_id
    JOIN acd.editorial_discovery_revisions r ON r.id=i.revision_id
    WHERE i.day=$1 AND i.cycle_id='legacy' ORDER BY i.case_id`, [runDay]);
  return rows;
}

function deadlineDay(excerpt: string) {
  const english = /^application deadline[\s:*]*([a-z]+) (\d{1,2}),? (\d{4})$/i.exec(excerpt);
  const french = /^date limite de candidature[\s:*]*(\d{1,2}) ([\p{L}]+) (\d{4})$/iu.exec(excerpt);
  if (!english && !french) return null;
  const months = english ? "january february march april may june july august september october november december"
    : "janvier février mars avril mai juin juillet août septembre octobre novembre décembre";
  const [month, day, year] = english ? english.slice(1) : [french![2], french![1], french![3]];
  const monthNumber = months.split(" ").indexOf(month.toLowerCase()) + 1;
  const iso = `${year}-${String(monthNumber).padStart(2, "0")}-${day.padStart(2, "0")}`;
  const date = new Date(iso + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

/** Compile repairs to the sealed captures. Drafts never acquire write authorization. */
export function prepareHostedEvidenceRepairs(observations: SealedEditorialObservation[], review: HostedEditorialExcerptPacket,
  currentDeadlines: CurrentDeadlineFinding[], { draft = false, now = new Date() } = {}) {
  if (review.day !== runDay || !/^[a-f0-9]{64}$/.test(review.inputHash) || observations.length !== 15
    || new Set(observations.map(row => row.case_id)).size !== 15
    || new Set(review.cases.map(item => item.caseId)).size !== review.cases.length
    || review.cases.some(item => !observations.some(row => row.case_id === item.caseId))) {
    throw new Error("The evidence packet must bind to the 15 sealed operational observations");
  }

  const corrections = observations.map(row => {
    const { classificationInput, provenance, applyUrl, deadlineDate, locationDisplay, country, availability, investmentLegalReview } = row.payload;
    const { title, company, sourceUrl } = classificationInput;
    const description = provenance?.description;
    const observedHash = createHash("sha256").update([title, locationDisplay, description].filter(Boolean).join("\n\n")).digest("hex");
    const receipt = row.source_review;
    if (row.state !== "complete" || row.input_hash !== review.inputHash || !description || row.payload.boardSection !== "Jobs"
      || !receipt || receipt.contentHash !== observedHash || receipt.sourceUrl !== sourceUrl || receipt.verifiedApplyUrl !== applyUrl
      || receipt.identity !== "confirmed" || receipt.availability !== "active" || !applyUrl?.startsWith("https://")) {
      throw new Error("A sealed observation lacks its exact official source and Apply evidence");
    }
    const excerpts = review.cases.find(item => item.caseId === row.case_id);
    if (excerpts && (excerpts.observedRevisionId !== row.revision_id || excerpts.sourceRevision !== row.source_revision
      || excerpts.retainedDescriptionSha256 !== createHash("sha256").update(description).digest("hex")
      || excerpts.evidenceRevision !== row.observed_evidence_revision || excerpts.recordRevision !== row.record_revision)) {
      throw new Error("The excerpt packet was checked against a different editorial revision");
    }
    const quotes = [excerpts?.deadlineExcerpt, excerpts?.aboutRoleExcerpt, ...(excerpts?.responsibilityExcerpts ?? [])]
      .filter((quote): quote is string => quote !== undefined);
    if (quotes.some(quote => !quote.trim() || !description.includes(quote))) throw new Error("An editorial excerpt is absent from the retained source");

    // Cases without the full review may be costed offline with extracted duties.
    const extracted = draft ? withSourceDuties(classificationInput.evidence, description) : classificationInput.evidence;
    const evidence = { ...extracted, aboutRole: excerpts?.aboutRoleExcerpt ?? extracted.aboutRole,
      responsibilities: excerpts?.responsibilityExcerpts ?? extracted.responsibilities };
    const deadline = currentDeadlines.find(item => item.caseId === row.case_id);
    const deadlineConfirmed = deadline && deadline.observedRevisionId === row.revision_id && deadline.sourceUrl === sourceUrl
      && deadlineDay(deadline.excerpt) === deadline.deadline && excerpts?.deadlineDate === deadline.deadline
      && deadline.contentHash === observedHash && /^\d+$/.test(deadline.workflowRunId)
      && Number.isSafeInteger(deadline.workflowAttempt) && deadline.workflowAttempt > 0
      && Number.isFinite(Date.parse(deadline.checkedAt)) && Date.parse(deadline.checkedAt) <= now.getTime()
      && dayFormatter.format(new Date(deadline.checkedAt)) === dayFormatter.format(now)
      && deadline.deadline < dayFormatter.format(now);
    const evaluationAvailability = deadlineConfirmed ? "expired" : excerpts?.deadlineExcerpt || deadline ? "uncertain" : "active";
    if (!draft && (evaluationAvailability === "uncertain" || !excerpts || (evaluationAvailability === "active" && !excerpts.responsibilityExcerpts?.length))) {
      throw new Error("A current source confirmation or the complete reviewed duty packet is missing");
    }
    if (evidence.responsibilities.some(quote => !monitorText(description).includes(monitorText(quote)))) {
      throw new Error("Extracted duty evidence changed the source wording");
    }
    const revisedDeadline = deadlineConfirmed ? deadline.deadline : deadlineDate;
    const deadlineProof = deadlineConfirmed ? { checkedAt: deadline.checkedAt, contentHash: deadline.contentHash,
      excerpt: deadline.excerpt, workflowRunId: deadline.workflowRunId, workflowAttempt: deadline.workflowAttempt } : undefined;
    const captureKey = jsonHash(["hosted-editorial-evidence/1", review.inputHash, row.revision_id, evidence,
      revisedDeadline ?? null, deadlineProof ?? null]);
    const input: DiscoveryInput = { sourceId: row.source_id, sourceKey: row.source_key, captureKey,
      previousRevisionId: row.revision_id, title, company, sourceUrl, evidence, applyUrl,
      deadlineDate: revisedDeadline, locationDisplay, country, availability, investmentLegalReview,
      provenance: deadlineProof ? { ...provenance, deadlineVerification: deadlineProof } : provenance };
    return { caseId: row.case_id, evaluationAvailability, reviewedQuotes: quotes.length, input };
  });
  const expired = corrections.filter(row => row.evaluationAvailability === "expired").length;
  const reviewedQuotes = corrections.reduce((total, row) => total + row.reviewedQuotes, 0);
  if (!draft && (expired !== 2 || reviewedQuotes !== 57)) throw new Error("Expected the reviewed 13 duty cases and two current deadline confirmations");
  return { corrections, expired, reviewedQuotes, draft };
}

export async function applyHostedEvidenceRepairs(pool: Pool, observations: SealedEditorialObservation[],
  review: HostedEditorialExcerptPacket, currentDeadlines: CurrentDeadlineFinding[]) {
  const plan = prepareHostedEvidenceRepairs(observations, review, currentDeadlines);
  const revisions = [];
  for (const row of plan.corrections) revisions.push(await recordDiscovery(pool, row.input));
  // The original run and receipt still point to the observed revisions. Replays
  // reuse the same successor capture keys and cannot overwrite newer revisions.
  return revisions;
}
