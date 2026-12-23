import type { Pool } from "pg";
import type {
  ClassificationEvidence, ClassificationProposal, ProposedClassificationResult, ScopeRecommendation,
} from "../../../src/contracts/acd-v2.ts";

export type EvidenceCitation = { ref: string; quote: string };
export type EditorialCitations = Record<"eligibility" | "geography" | "legal" | "classification", readonly EvidenceCitation[]>;

export interface EditorialInput {
  opportunityId: string;
  sourceRevision: string;
  evidenceRevision: string;
  evidence: ClassificationEvidence;
  title: string;
  company: string;
  sourceUrl: string;
  boardSection: string;
  investmentLegalReview: boolean;
  excerpts: Readonly<Record<string, string>>;
  producerActorId: string;
}

/** Additive private API. The nested proposal retains the shared acd-v2/1 shape. */
export interface EditorialEnvelope {
  proposal: ClassificationProposal;
  evidenceRevision: string;
  citations: EditorialCitations;
  investmentLegalReview: boolean;
}

export interface EditorialReviewCommand {
  caseId: string;
  proposalId: string;
  sourceRevision: string;
  evidenceRevision: string;
  recordRevision: string;
  proposalSetRevision: string;
  previousDecisionId: string | null;
  action: "accept" | "reject" | "correct" | "request-evidence";
  eligibility: ScopeRecommendation;
  reason: string;
  correction?: ProposedClassificationResult;
  legalReviewAcknowledged: boolean;
  verifiedApplyUrl?: string;
}

export interface EditorialQueueItem {
  id: string;
  kind: "catalogue" | "discovery";
  title: string;
  company: string;
  review_status: "awaiting-review" | "source-changed" | "new-proposals" | "on-hold" | "reviewed";
  publication_readiness: "unavailable" | "expired" | "requires-editorial-review" | "on-hold"
    | "requires-source-verification" | "requires-separate-publication-approval";
  conflicting: boolean;
  legal_required: boolean;
  proposal_count: number;
}

export interface EditorialCase {
  current: (Omit<EditorialQueueItem, "title" | "company"> & {
    source_revision: string;
    evidence_revision: string;
    record_revision: string;
    set_revision: string;
    decision_id: string | null;
    payload: unknown;
    input: { title: string; company: string; sourceUrl: string; evidence: ClassificationEvidence };
  }) | null;
  proposals: readonly { id: string; source_revision: string; evidence_revision: string; envelope: EditorialEnvelope }[];
  decisions: readonly {
    id: string; previous_id: string | null; proposal_id: string; actor_id: string; recorded_at: string;
    request: EditorialReviewCommand; result: ProposedClassificationResult | null;
  }[];
  priorCatalogueProposals: readonly { id: string; proposal: ClassificationProposal; verifiedLogin: boolean }[];
}

type Disposition = "created" | "already-exists";

/** Pool must authenticate as the actual authenticated editorial principal, server-side. */
export function editorialWorkflow(pool: Pool) {
  return {
    async queue(after: string | null, limit = 30): Promise<EditorialQueueItem[]> {
      const { rows } = await pool.query<{ item: EditorialQueueItem }>(
        "SELECT item FROM acd.editorial_queue($1, $2) AS item", [after, limit],
      );
      return rows.map(row => row.item);
    },
    async inspect(caseId: string): Promise<EditorialCase | null> {
      const { rows: [row] } = await pool.query<{ item: EditorialCase | null }>(
        "SELECT acd.editorial_inspect($1) AS item", [caseId],
      );
      return row.item;
    },
    async review(command: EditorialReviewCommand, idempotencyKey: string) {
      const { rows: [row] } = await pool.query<{ decision_id: string; disposition: Disposition }>(
        "SELECT * FROM acd.editorial_review($1::jsonb, $2)", [JSON.stringify(command), idempotencyKey],
      );
      return { decisionId: row.decision_id, disposition: row.disposition };
    },
  };
}

/** Pool authenticates as a Phase 1 producer bound to an actor ID. */
export function editorialIntake(pool: Pool) {
  return {
    async input(caseId: string): Promise<EditorialInput | null> {
      const { rows: [row] } = await pool.query<{ packet: EditorialInput | null }>(
        "SELECT acd.editorial_input_packet($1) AS packet", [caseId],
      );
      return row.packet;
    },
    async submit(envelope: EditorialEnvelope, idempotencyKey: string) {
      const { rows: [row] } = await pool.query<{ proposal_id: string; disposition: Disposition }>(
        "SELECT * FROM acd.editorial_submit($1::jsonb, $2)", [JSON.stringify(envelope), idempotencyKey],
      );
      return { proposalId: row.proposal_id, disposition: row.disposition };
    },
  };
}
