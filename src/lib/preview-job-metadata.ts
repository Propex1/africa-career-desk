import type { Opportunity, OpportunityLocation } from "../types/index.ts";

const egypt: OpportunityLocation[] = [{ scope: "country", country: "Egypt" }];
const casablanca: OpportunityLocation[] = [{ scope: "city", city: "Casablanca", country: "Morocco" }];

// Location evidence is already present in the reviewed listings. Keep area-wide
// descriptions broad and use the explicit work sites when the source names them.
const locations: Readonly<Record<string, OpportunityLocation[]>> = {
  "ACD-0346": egypt,
  "ACD-0294": egypt,
  "ACD-0301": egypt,
  "ACD-0005": casablanca,
  "ACD-0006": casablanca,
  "ACD-0007": casablanca,
  "ACD-0012": casablanca,
  "ACD-0014": casablanca,
  "ACD-0016": casablanca,
  "ACD-0035": [
    { scope: "city", city: "Nairobi", country: "Kenya" },
    { scope: "city", city: "Lagos", country: "Nigeria" },
    { scope: "city", city: "Dakar", country: "Senegal" },
  ],
};

// These preview-only mappings follow the documented role and requirements.
// Other missing or unsupported experience values remain on hold.
const experience: Readonly<Record<string, string>> = {
  "DRAFT-81fd6ba3b028": "Senior", // Senior Investment Officer; leads transactions and guides teams.
  "DRAFT-4142b13c28a8": "Senior", // Senior/Principal Counsel; 13 years post-qualification.
  "DRAFT-a4a8f09ce53e": "Leadership", // Senior Director; leads portfolio oversight and value creation.
  "DRAFT-ce299976d97d": "Leadership", // Head of Product; manages teams and cross-jurisdiction delivery.
  "DRAFT-d29729e873ff": "Analyst", // Portfolio Implementation Analyst; analytical and implementation duties.
};

export function withPreviewJobMetadata(job: Opportunity): Opportunity {
  return {
    ...job,
    locations: job.locations?.length ? job.locations : locations[job.id],
    experienceBucket: job.experienceBucket ?? experience[job.id],
  };
}
