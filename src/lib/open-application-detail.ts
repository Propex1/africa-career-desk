import type { Opportunity } from "@/types";

type Section = "about" | "who" | "how";
type Boundary = readonly [Section, string];

/** Group existing narrative copy without interpreting it as new eligibility. */
const boundaries: Partial<Record<string, readonly Boundary[]>> = {
  "ACD-0313": [
    ["who", "Its careers page accepts"],
    ["how", "Send an updated CV"],
    ["who", "The source does not set"],
  ],
  "ACD-0312": [
    ["who", "The official careers page provides separate employment"],
    ["how", "Review the relevant profile"],
  ],
  "ACD-0300": [
    ["who", "This standing application form allows"],
    ["how", "Enter your personal and contact details"],
    ["who", "The form does not specify"],
  ],
  "ACD-0051": [
    ["how", "Candidates can provide contact details"],
    ["who", "The position field currently displays"],
    ["how", "Use this standing route"],
  ],
  "ACD-0347": [
    ["how", "Its Join Us page explicitly invites"],
    ["who", "The main careers page provides"],
    ["how", "Candidates can identify their relevant experience"],
  ],
  "ACD-0348": [
    ["who", "Its careers page invites enquiries"],
    ["how", "To enquire about opportunities at the holding company"],
    ["about", "Qalaa describes an entrepreneurial investment environment"],
    ["how", "Applicants seeking employment at an individual subsidiary"],
  ],
  "ACD-0052": [["who", "Meridiam official spontaneous application route"]],
  "ACD-0055": [["who", "Official XSML contact route"]],
  "ACD-0176": [["who", "Bamboo Capital Partners' continuing open-application route"]],
};

export function openApplicationType({ title, company }: Pick<Opportunity, "title" | "company">) {
  return title.startsWith(company + " — ") ? title.slice(company.length + 3) : title;
}

export function openApplicationCopy({ id, summary }: Pick<Opportunity, "id" | "summary">) {
  // If editorial copy changes, show the entire text in order until its
  // original breakpoints can be checked again.
  const copy: Record<Section, string[]> = { about: [], who: [], how: [] };
  let section: Section = "about";
  let offset = 0;
  for (const [next, phrase] of boundaries[id] ?? []) {
    const index = summary.indexOf(phrase, offset);
    if (index < 0) return { about: [summary], who: [], how: [] };
    const previous = summary.slice(offset, index).trim();
    if (previous) copy[section].push(previous);
    section = next;
    offset = index;
  }
  const rest = summary.slice(offset).trim();
  if (rest) copy[section].push(rest);
  return copy;
}
