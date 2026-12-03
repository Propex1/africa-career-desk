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
