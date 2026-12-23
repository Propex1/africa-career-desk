import type { Opportunity, OpportunityLocation } from "../../../src/types/index.ts";

// Proposed candidate preference labels. Keep this local to the candidate
// backend until an owner-approved location vocabulary is shared.
export const CANDIDATE_COUNTRIES = [
  "Algeria", "Angola", "Benin", "Botswana", "Burkina Faso", "Burundi", "Cabo Verde", "Cameroon",
  "Central African Republic", "Chad", "Comoros", "Côte d'Ivoire", "Djibouti", "DR Congo", "Egypt",
  "Equatorial Guinea", "Eritrea", "Eswatini", "Ethiopia", "Gabon", "Gambia", "Ghana", "Guinea",
  "Guinea-Bissau", "Kenya", "Lesotho", "Liberia", "Libya", "Madagascar", "Malawi", "Mali",
  "Mauritania", "Mauritius", "Morocco", "Mozambique", "Namibia", "Niger", "Nigeria",
  "Republic of the Congo", "Rwanda", "São Tomé and Príncipe", "Senegal", "Seychelles",
  "Sierra Leone", "Somalia", "South Africa", "South Sudan", "Sudan", "Tanzania", "Togo",
  "Tunisia", "Uganda", "Zambia", "Zimbabwe",
] as const;

export const CANDIDATE_COUNTRY_REGIONS: Readonly<Record<string, readonly string[]>> = {
  "North Africa": ["Algeria", "Egypt", "Libya", "Mauritania", "Morocco", "Tunisia"],
  "West Africa": ["Benin", "Burkina Faso", "Cabo Verde", "Côte d'Ivoire", "Gambia", "Ghana", "Guinea", "Guinea-Bissau", "Liberia", "Mali", "Niger", "Nigeria", "Senegal", "Sierra Leone", "Togo"],
  "Central Africa": ["Burundi", "Cameroon", "Central African Republic", "Chad", "Republic of the Congo", "DR Congo", "Equatorial Guinea", "Gabon", "São Tomé and Príncipe"],
  "East Africa": ["Comoros", "Djibouti", "Eritrea", "Ethiopia", "Kenya", "Madagascar", "Mauritius", "Rwanda", "Seychelles", "Somalia", "South Sudan", "Sudan", "Tanzania", "Uganda"],
  "Southern Africa": ["Angola", "Botswana", "Eswatini", "Lesotho", "Malawi", "Mozambique", "Namibia", "South Africa", "Zambia", "Zimbabwe"],
};

export function candidateCountryMatchKey(label: string) {
  const key = label.trim().toLowerCase().replace(/[‘’]/gu, "'");
  switch (key) {
    case "civ": return "côte d'ivoire";
    case "cod":
    case "democratic republic of congo":
    case "democratic republic of the congo": return "dr congo";
    case "cape verde": return "cabo verde";
    default: return key;
  }
}

function regionalCountries(region: string): readonly string[] {
  const key = region.trim().toLowerCase();
  if (key === "africa" || key === "africa-wide" || key === "pan-african") return CANDIDATE_COUNTRIES;
  return Object.entries(CANDIDATE_COUNTRY_REGIONS).find(([name]) => name.toLowerCase() === key)?.[1] ?? [];
}

export function structuredJobCountryKeys(locations: readonly OpportunityLocation[]): string[] {
  return locations.flatMap(location => {
    if (location.scope === "city" || location.scope === "country") {
      return [location.country];
    }
    if (location.scope === "multi_market") return location.countries;
    return location.countries?.length ? location.countries : regionalCountries(location.region);
  }).map(candidateCountryMatchKey).filter(Boolean);
}

export function candidateJobCountryKeys(job: Pick<Opportunity, "country" | "locations">): string[] {
  if (job.locations?.length) return structuredJobCountryKeys(job.locations);
  return job.country ? [candidateCountryMatchKey(job.country)] : [];
}
