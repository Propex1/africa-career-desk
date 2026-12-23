import type { Pool } from "pg";
import { validRequestId } from "./candidates.ts";
import { transaction } from "./database.ts";
import { jsonHash } from "./revisions.ts";

interface CandidateDeletion {
  sequence: number;
  candidateId: string;
  identityKey: string;
  deletedAt: string;
}

export interface CandidateDeletionJournal {
  catalogueId: string;
  sequence: number;
  deletions: CandidateDeletion[];
}

export interface CandidateDeletionCheckpoint {
  catalogueId: string;
  sequence: number;
  digest: string;
}

/** Export on the authoritative isolated database before opening a restore. Keep both values private. */
export async function captureCandidateDeletionJournal(operator: Pick<Pool, "query">) {
  const { rows: [state] } = await operator.query<{
    catalogue_id: string;
    deletion_sequence: number;
    ready: boolean;
    deletions: { sequence: number; candidate_id: string; identity_key: string; deleted_at: string }[];
  }>(`
    SELECT catalogue_id, deletion_sequence, acd.candidate_privacy_ready() AS ready,
      (SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY sequence), '[]') FROM acd.candidate_deletions d) AS deletions
    FROM acd.candidate_recovery
  `);
  if (!state?.ready || state.deletions.length !== state.deletion_sequence) {
    throw new Error("Candidate deletion journal is unavailable or incomplete");
  }
  const journal: CandidateDeletionJournal = {
    catalogueId: state.catalogue_id, sequence: state.deletion_sequence,
    deletions: state.deletions.map(row => ({
      sequence: row.sequence, candidateId: row.candidate_id, identityKey: row.identity_key,
      deletedAt: new Date(row.deleted_at).toISOString(),
    })),
  };
  const checkpoint: CandidateDeletionCheckpoint = { catalogueId: journal.catalogueId, sequence: journal.sequence, digest: jsonHash(journal) };
  return { journal, checkpoint };
}

/** The expected checkpoint comes from outside the catalogue backup and must cover the latest acknowledged deletion. */
export async function recoverCandidateAccounts(operator: Pool, journal: CandidateDeletionJournal, expected: CandidateDeletionCheckpoint) {
  if (!journal || !expected || !validRequestId(journal.catalogueId) || journal.catalogueId !== expected.catalogueId
    || !Number.isSafeInteger(journal.sequence) || journal.sequence < 0 || journal.sequence !== expected.sequence
    || !Array.isArray(journal.deletions) || journal.deletions.length !== journal.sequence
    || journal.deletions.some((row, i) => !row || row.sequence !== i + 1 || !validRequestId(row.candidateId)
      || typeof row.identityKey !== "string" || !/^[a-f0-9]{64}$/.test(row.identityKey)
      || typeof row.deletedAt !== "string" || !Number.isFinite(Date.parse(row.deletedAt)))
    || new Set(journal.deletions.map(row => row.candidateId)).size !== journal.deletions.length
    || jsonHash(journal) !== expected.digest) {
    throw new Error("Candidate recovery requires the latest verified deletion checkpoint and journal");
  }
  return transaction(operator, async db => {
    const { rows: [anchor] } = await db.query<{ catalogue_id: string; deletion_sequence: number }>(
      "SELECT catalogue_id, deletion_sequence FROM acd.candidate_recovery FOR UPDATE",
    );
    if (!anchor || anchor.catalogue_id !== journal.catalogueId || anchor.deletion_sequence > journal.sequence) {
      throw new Error("Deletion journal does not cover this catalogue backup");
    }
    const { rows: [state] } = await db.query<{ ready: boolean; occupied: boolean }>(`
      SELECT acd.candidate_privacy_ready() AS ready, EXISTS(SELECT FROM acd.candidate_deletions) AS occupied
    `);
    if (state.ready) {
      const active = await captureCandidateDeletionJournal(db);
      if (active.checkpoint.digest === expected.digest) return { removed: 0, disposition: "already-recovered" } as const;
      throw new Error("Candidate recovery requires an isolated, unactivated restore");
    }
    if (state.occupied) throw new Error("Expected an empty restored deletion journal");
    // Replay by internal candidate ID, so a deliberate new registration is preserved.
    await db.query(`
      INSERT INTO acd.candidate_deletions (sequence,candidate_id,identity_key,deleted_at)
      SELECT sequence,"candidateId","identityKey","deletedAt" FROM jsonb_to_recordset($1::jsonb)
      AS records(sequence integer,"candidateId" uuid,"identityKey" text,"deletedAt" timestamptz)
    `, [JSON.stringify(journal.deletions)]);
    const deletion = await db.query("DELETE FROM acd.candidate_accounts WHERE id IN (SELECT candidate_id FROM acd.candidate_deletions)");
    await db.query("UPDATE acd.candidate_recovery SET deletion_sequence=$1", [journal.sequence]);
    await db.query("INSERT INTO acd.candidate_privacy_ready DEFAULT VALUES");
    return { removed: deletion.rowCount ?? 0, disposition: "recovered" } as const;
  });
}
