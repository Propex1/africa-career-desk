import type { Pool } from "pg";
import type { ClassificationProposal } from "../../../src/contracts/acd-v2.ts";
import { editorialIntake, type EditorialCitations, type EditorialEnvelope, type EditorialInput } from "./editorial.ts";

type ClaimResult =
  | { status: "skipped"; reason: string }
  | { status: "reused"; proposalId: string }
  | { status: "in-progress" | "held" }
  | { status: "claimed"; claimToken: string };

type FinishResult = { status: "stored" | "reused"; proposalId: string } | { status: "held" };

export interface ClassificationAdapter<Request> {
  prepare(input: EditorialInput): { request: Request; inferenceKey: string };
  decode(input: EditorialInput, request: Request, response: unknown): EditorialEnvelope;
}

export async function classifyEditorialCase<Request>(
  pool: Pool, caseId: string, adapter: ClassificationAdapter<Request>,
  respond: (request: Request) => Promise<unknown>,
) {
  const input = await editorialIntake(pool).input(caseId);
  if (!input) return { status: "skipped" as const, reason: "case-unavailable" };
  const { request, inferenceKey } = adapter.prepare(input);
  const { rows: [{ result }] } = await pool.query<{ result: ClaimResult }>(
    "SELECT acd.claim_editorial_inference($1, $2, $3, $4) AS result",
    [caseId, input.sourceRevision, input.evidenceRevision, inferenceKey],
  );
  if (result.status !== "claimed") return result;
  const finish = async (envelope: EditorialEnvelope | null) => (await pool.query<{ result: FinishResult }>(
    "SELECT acd.finish_editorial_inference($1, $2, $3::jsonb) AS result",
    [inferenceKey, result.claimToken, envelope === null ? null : JSON.stringify(envelope)],
  )).rows[0].result;
  try {
    return await finish(adapter.decode(input, request, await respond(request)));
  } catch (error) {
    // Unknown upstream or storage outcomes must never silently issue another call.
    // If this write also fails, the durable in-progress claim still blocks retries.
    await finish(null);
    throw error;
  }
}

export interface AgentAPacket {
  input: {
    id: string; title: string; company: string; sourceUrl: string; boardSection: string;
    summary: string; aboutRole: string; responsibilities: readonly string[]; requirements: readonly string[];
    country?: string; locationDisplay?: string;
  };
  sourceRevision: string;
  evidenceRevision: string;
  investmentLegalReview: boolean;
}

interface AgentAConfig { model: string; maxOutputTokens: number }
interface AgentADecoder {
  PHASE3_MODEL: string;
  makePhase3Body(packet: AgentAPacket, config: AgentAConfig): unknown;
  phase3InferenceKey(packet: AgentAPacket, config: AgentAConfig): string;
  decodePhase3Proposal(packet: AgentAPacket, raw: unknown, provenance: { model: string; createdAt: string }):
    | { outcome: "invalid-output"; validationError: string }
    | { outcome: "validated"; proposal: ClassificationProposal; citations: EditorialCitations; editorialReview: { investmentLegalReview: boolean } };
}

export function agentAAdapter(decoder: AgentADecoder, maxOutputTokens: number, now = () => new Date()) {
  const config = { model: decoder.PHASE3_MODEL, maxOutputTokens };
  return {
    prepare(input) {
      const packet: AgentAPacket = {
        input: {
          id: input.opportunityId, title: input.title, company: input.company, sourceUrl: input.sourceUrl,
          boardSection: input.boardSection, ...input.evidence,
          country: input.excerpts.country, locationDisplay: input.excerpts.locationDisplay,
        },
        sourceRevision: input.sourceRevision, evidenceRevision: input.evidenceRevision,
        investmentLegalReview: input.investmentLegalReview,
      };
      const body = decoder.makePhase3Body(packet, config);
      return { request: { packet, body }, inferenceKey: decoder.phase3InferenceKey(packet, config) };
    },
    decode(input, request, response) {
      const decoded = decoder.decodePhase3Proposal(request.packet, response, { model: config.model, createdAt: now().toISOString() });
      if (decoded.outcome !== "validated") throw new Error(`Agent A rejected the model response: ${decoded.validationError}`);
      const proposal = decoded.proposal;
      if (proposal.opportunityId !== input.opportunityId || proposal.sourceRevision !== input.sourceRevision) {
        throw new Error("Agent A proposal does not match the claimed source");
      }
      return {
        proposal: {
          ...proposal,
          evidence: input.evidence,
          producer: { ...proposal.producer, actorId: input.producerActorId },
          result: proposal.result.kind === "mapped"
            ? { ...proposal.result, classification: { ...proposal.result.classification, proposedBy: input.producerActorId } }
            : proposal.result,
        },
        evidenceRevision: request.packet.evidenceRevision,
        citations: decoded.citations,
        investmentLegalReview: input.investmentLegalReview || decoded.editorialReview.investmentLegalReview,
      };
    },
  } satisfies ClassificationAdapter<{ packet: AgentAPacket; body: unknown }>;
}
