import type { ClassificationEvidence, ClassificationProposal, ScopeRecommendation } from "@/contracts/acd-v2";
import { localReleaseService } from "@/lib/local-release-session";

export type QueueItem = {
  id: string;
  kind: "catalogue" | "discovery";
  title: string;
  company: string;
  review_status: string;
  publication_readiness: string;
  conflicting: boolean;
  legal_required: boolean;
  proposal_count: number;
};

export type CaseDetail = {
  current: (QueueItem & {
    source_revision: string;
    record_revision: string;
    evidence_revision: string;
    set_revision: string;
    decision_id: string | null;
    input: { title: string; company: string; sourceUrl: string; evidence: ClassificationEvidence };
  }) | null;
  proposals: Array<{
    id: string;
    source_revision: string;
    evidence_revision: string;
    envelope: {
      proposal: ClassificationProposal;
      citations: Record<"eligibility" | "geography" | "legal" | "classification", Array<{ ref: string; quote: string }>>;
    };
  }>;
  decisions: Array<{
    id: string;
    actor_id: string;
    recorded_at: string;
    request: { action: string; eligibility: ScopeRecommendation; reason: string };
  }>;
};

export async function localEditorial() {
  const request = await localReleaseService("editor");
  if (!request) return null;

  return async function read<T>(path: string): Promise<T | null> {
    const response = await request(path);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Local editorial request failed");
    const data = await response.json() as T & { version?: string };
    if (data.version !== "acd-editorial-http/1") throw new Error("Unsupported editorial response");
    return data;
  };
}
