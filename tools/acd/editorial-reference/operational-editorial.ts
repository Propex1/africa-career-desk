import { lstat, mkdir, open, readFile, rename } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ClassificationProposal } from "../../../src/contracts/acd-v2.ts";
import {
  decodePhase3Proposal, makePhase3Body, phase3InferenceKey, PHASE3_MODEL, PHASE3_PROMPT,
} from "./classification-pilot-v3.ts";

type Validated = Extract<ReturnType<typeof decodePhase3Proposal>, { outcome: "validated" }>;
type EditorialEnvelope = Pick<Validated, "evidenceRevision" | "citations"> & {
  proposal: ClassificationProposal;
  investmentLegalReview: boolean;
};

interface CurrentEvidence {
  opportunityId: string;
  sourceRevision: string;
  evidenceRevision: string;
  evidence: ClassificationProposal["evidence"];
  title: string;
  company: string;
  sourceUrl: string;
  boardSection?: string | null;
  investmentLegalReview: boolean;
  excerpts: Readonly<Record<string, string | null>>;
  producerActorId: string;
}

type EditorialContext = Pick<Validated, "uncertainty" | "editorialReview" | "publicationReadiness">;
type PendingSubmission = { envelope: EditorialEnvelope; context: EditorialContext };
type StoredProposal = { id: string; envelope: EditorialEnvelope };
type Receipt = { proposalId: string; disposition: "created" | "already-exists" };
type Dependencies = {
  input: (id: string) => Promise<CurrentEvidence | null>;
  findCurrent: (packet: CurrentEvidence) => Promise<readonly StoredProposal[]>;
  submit: (envelope: EditorialEnvelope, key: string) => Promise<Receipt>;
  generate: (body: ReturnType<typeof makePhase3Body>) => Promise<{ model: string; output: unknown }>;
  attemptDirectory: string;
  now?: () => string;
};

function currentProposal(packet: CurrentEvidence, candidate: EditorialEnvelope) {
  const { proposal } = candidate;
  return proposal.opportunityId === packet.opportunityId &&
    proposal.sourceRevision === packet.sourceRevision && candidate.evidenceRevision === packet.evidenceRevision &&
    proposal.producer.model === PHASE3_MODEL &&
    proposal.producer.promptVersion === PHASE3_PROMPT &&
    (!packet.investmentLegalReview || candidate.investmentLegalReview);
}

function missing(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

async function syncDirectory(directory: string) {
  const handle = await open(directory, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

async function privateDirectory(path: string) {
  await mkdir(path, { mode: 0o700 });
  await syncDirectory(resolve(path, ".."));
}

async function writeExclusive(path: string, value: unknown) {
  const file = await open(path, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify(value));
    await file.sync();
  } finally {
    await file.close();
  }
}

const config = { model: PHASE3_MODEL, maxOutputTokens: 4096 };

/**
 * Local filesystem rehearsal retained for the Phase 4 integration checks.
 * Deployment uses Agent B's PostgreSQL-backed classifyEditorialCase instead.
 */
export function operationalEditorial(deps: Dependencies) {
  return {
    async propose(id: string, expectedEvidenceRevision: string) {
      const packet = await deps.input(id);
      if (!packet || packet.opportunityId !== id || packet.evidenceRevision !== expectedEvidenceRevision)
        return { outcome: "stale-evidence" } as const;
      const request = {
        input: { ...packet.evidence, responsibilities: [...packet.evidence.responsibilities],
          requirements: [], id, title: packet.title, company: packet.company, sourceUrl: packet.sourceUrl,
          country: packet.excerpts.country ?? undefined, locationDisplay: packet.excerpts.locationDisplay ?? undefined,
          boardSection: packet.boardSection ?? undefined },
        sourceRevision: packet.sourceRevision, evidenceRevision: packet.evidenceRevision,
        investmentLegalReview: packet.investmentLegalReview,
      };
      const key = phase3InferenceKey(request, config);
      const root = resolve(deps.attemptDirectory);
      const rootStat = await lstat(root);
      if (!rootStat.isDirectory() || (rootStat.mode & 0o077)) throw new Error("Attempt directory must be private");
      const directory = join(root, key);
      const ready = join(directory, "envelope.json");
      const recover = async (): Promise<PendingSubmission | null> => {
        try { return JSON.parse(await readFile(ready, "utf8")); }
        catch (error) { if (!missing(error, "ENOENT")) throw error; return null; }
      };
      const [first, ...conflicts] = (await deps.findCurrent(packet)).filter(row => currentProposal(packet, row.envelope));
      if (conflicts.length)
        return { outcome: "conflicting-proposals", proposalIds: [first.id, ...conflicts.map(row => row.id)] } as const;
      if (first) {
        const saved = await recover();
        const context = saved && isDeepStrictEqual(saved.envelope, first.envelope) ? saved.context : null;
        return { outcome: "reused", proposalId: first.id, envelope: first.envelope, context } as const;
      }
      try {
        await privateDirectory(directory);
      } catch (error) {
        if (!missing(error, "EEXIST")) throw error;
        const saved = await recover();
        // A pending claim can be active, rejected, or interrupted after a billable send.
        if (!saved) return { outcome: "attempt-unavailable", key } as const;
        const { envelope, context } = saved;
        if (!currentProposal(packet, envelope)) throw new Error("Recovered proposal does not match the current packet");
        if (envelope.proposal.producer.actorId !== packet.producerActorId)
          return { outcome: "attempt-unavailable", key } as const;
        const receipt = await deps.submit(envelope, key);
        return { outcome: "replayed", ...receipt, envelope, ...context } as const;
      }

      const result = await deps.generate(makePhase3Body(request, config));
      const decoded = decodePhase3Proposal(request, result.output, {
        model: result.model, createdAt: deps.now?.() ?? new Date().toISOString(),
      });
      if (decoded.outcome !== "validated") {
        await writeExclusive(join(directory, "rejection.json"), decoded);
        await syncDirectory(directory);
        return decoded;
      }
      const { proposal } = decoded;
      for (const section of Object.values(decoded.citations)) {
        if (section.some(({ ref, quote }) => !packet.excerpts[ref]?.includes(quote)))
          throw new Error("Citation is absent from the authenticated input");
      }
      const envelope = {
        proposal: {
          ...proposal, evidence: packet.evidence, producer: { ...proposal.producer, actorId: packet.producerActorId },
          result: proposal.result.kind === "mapped" ? {
            ...proposal.result,
            classification: { ...proposal.result.classification, proposedBy: packet.producerActorId },
          } : proposal.result,
        },
        evidenceRevision: decoded.evidenceRevision, citations: decoded.citations,
        investmentLegalReview: decoded.editorialReview.investmentLegalReview,
      } satisfies EditorialEnvelope;
      const { uncertainty, editorialReview, publicationReadiness } = decoded;
      const context = { uncertainty, editorialReview, publicationReadiness };
      const staging = join(directory, "envelope.pending");
      await writeExclusive(staging, { envelope, context } satisfies PendingSubmission);
      await rename(staging, ready);
      await syncDirectory(directory);
      const receipt = await deps.submit(envelope, key);
      return { outcome: "submitted", ...receipt, envelope, ...context } as const;
    },
  };
}
