import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const BATCH_SIZE = 20;

export interface RegistryEmployer {
  id: string;
  displayName: string;
  aliases: string[];
  inclusionDecision: "Include";
  priority?: string;
  batchId: string;
  geography: string;
  opportunityTypes: string[];
  inclusionRule: string;
  careersUrl?: string;
  atsProvider?: string;
  linkedInCompanyUrl?: string;
  linkedInJobsUrl?: string;
  googleQueries: string[];
  otherVerifiedSources: Array<{ id: string; type: "official_careers" | "official_ats" | "other_verified"; url: string; required: boolean; accessMethod: "web_page"; lastVerified?: string }>;
  sourceStatus: string;
  manualReviewNotes: string;
  workbookId?: number;
  workbookSource?: string;
}

interface RegistryFile { batchSize: number; batchNames?: Record<string, string>; employers: RegistryEmployer[]; sourceWorkbook: string; sourceSheet: string; }

interface SourceUpdate {
  sourceStatus?: string;
  careersUrl?: string;
  manualReviewNotes: string;
  additionalAliases?: string[];
  additionalSources?: RegistryEmployer["otherVerifiedSources"];
  supersededSourceIds?: string[];
}

interface EmployerExpansion {
  batchNames: NonNullable<RegistryFile["batchNames"]>;
  employers: RegistryEmployer[];
  updates: Record<string, SourceUpdate>;
}

const baseRegistry = JSON.parse(readFileSync(resolve(import.meta.dirname, "employer-registry.json"), "utf8")) as RegistryFile;
const expansion = JSON.parse(readFileSync(resolve(import.meta.dirname, "employer-expansion.json"), "utf8")) as EmployerExpansion;

for (const id of Object.keys(expansion.updates)) {
  if (!baseRegistry.employers.some((employer) => employer.id === id)) throw new Error(`Unknown employer in expansion: ${id}`);
}

function applySourceUpdate(employer: RegistryEmployer): RegistryEmployer {
  const update = expansion.updates[employer.id];
  if (!update) return employer;
  const { additionalAliases = [], additionalSources = [], supersededSourceIds = [], ...fields } = update;
  return {
    ...employer,
    ...fields,
    aliases: [...employer.aliases, ...additionalAliases],
    otherVerifiedSources: [
      ...employer.otherVerifiedSources.map((source) =>
        supersededSourceIds.includes(source.id) ? { ...source, required: false } : source
      ),
      ...additionalSources,
    ],
  };
}

export const employerRegistry: RegistryFile = {
  ...baseRegistry,
  batchNames: { ...baseRegistry.batchNames, ...expansion.batchNames },
  employers: [...baseRegistry.employers.map(applySourceUpdate), ...expansion.employers],
};

export const batches = [...new Set(employerRegistry.employers.map((employer) => employer.batchId))].map((id, index) => ({
  id,
  sequence: index + 1,
  employerIds: employerRegistry.employers.filter((employer) => employer.batchId === id).map((employer) => employer.id),
}));

export function validateBatches() {
  const assigned = batches.flatMap((batch) => batch.employerIds);
  if (new Set(assigned).size !== employerRegistry.employers.length || assigned.length !== employerRegistry.employers.length) throw new Error("Every included employer must belong to exactly one batch.");
  // Batches 8 and 10 have explicitly approved 23-employer rosters; other batches retain the default cap.
  for (const batch of batches) {
    const limit = ["batch-08", "batch-10"].includes(batch.id) ? 23 : BATCH_SIZE;
    if (batch.employerIds.length < 1 || batch.employerIds.length > limit) throw new Error(`${batch.id} must contain between 1 and ${limit} employers.`);
  }
}

validateBatches();
