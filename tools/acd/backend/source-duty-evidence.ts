import type { ClassificationEvidence } from "../../../src/contracts/acd-v2.ts";
import { monitorText } from "./official-application.ts";

// Keep the boundaries supplied by ATS markup and Markdown before normalizing text.
const blockTags = /<\/?(?:h[1-6]|p|li|ul|ol|div|section|br)\b[^>]*>/gi;
const sectionNames = [
  ["duty", /(?:your )?(?:key |main |primary )?(?:roles? and |duties and )?responsibilities(?: will (?:be|include))?|role & key responsibilities|(?:your )?(?:key |main )?(?:duties|tasks)(?:, [^:]{1,80},)?(?: will include)?|accountabilities(?: include)?|what you(?:'ll| will) do|ce que vous ferez|principales responsabilités|responsabilités(?: principales)?|missions principales/iu],
  ["role", /about (?:the|this) role|the role|role (?:overview|summary|purpose)|(?:the |this )?position|job (?:summary|purpose)|à propos du poste|description du poste|résumé du poste/iu],
  ["end", /(?:minimum |preferred |required |desired |job )?(?:qualifications|requirements|skills|experience)|skills and experience|(?:ideal |successful )?candidate (?:profile|requirements)|what you(?:'ll| will) bring|about us|who (?:we are|you are)|you are someone who|what we offer|benefits|how to apply|application deadline|equal opportunity|education|profil recherché|exigences|compétences|conditions|date limite de candidature/iu],
] as const;
const dutyVerb = /^(?:assist|advis|analys|analyz|build|collect|conduct|contribut|coordinat|creat|deliver|design|develop|draft|driv|ensur|evaluat|execut|facilitat|identif|implement|improv|lead|liais|maintain|manag|model|monitor|overse|organiz|participat|perform|pioneer|prepar|produc|provid|report|research|review|schedul|set|support|track|train|work)(?:e|es|s|ing|y|ies|ying|ling|ls)?\b|^(?:analyser|appuyer|assurer|coordonner|contribuer|développer|diriger|effectuer|élaborer|évaluer|gérer|mener|participer|préparer|rédiger|suivre)\b/iu;
const roleLead = /^(?:(?:you|the (?:candidate|role|incumbent|analyst|associate|director|manager)) (?:(?:will|is expected to|help us) )?|vous (?:allez|devrez) )/iu;
const bareHeading = /\b(Key Responsibilities|Primary Responsibilities|Role & key responsibilities|Your (?:primary|key) responsibilities will (?:be|include)|About the Role|The role|What you(?:'ll| will) do|Who you are|You are someone who|Qualifications|Requirements|Skills and Experience|How to Apply)(?=\s+\p{Lu})/gu;
const notDuty = /\b(?:years? of (?:relevant |professional )?experience|bachelor['’]s degree|master['’]s degree|equal opportunity employer|apply (?:now|by)|application deadline|date limite de candidature|research shows|report directly to|work closely with|please apply|do not hesitate to apply)\b/iu;

function dutySegments(sentence: string) {
  // Some ATS exports flatten list items without punctuation. A capitalized task
  // verb can start another item inside a duty section.
  const starts = [...sentence.matchAll(/\b\p{Lu}\p{Ll}+\b(?=\s+\p{Ll})/gu)]
    .filter(match => dutyVerb.test(match[0])).map(match => match.index);
  return starts.map((start, index) => sentence.slice(start, starts[index + 1]).trim());
}

function sections(text: string) {
  // A flattened official capture still retains explicit heading punctuation.
  const headings = sectionNames.map(([, name]) => `(?:${name.source})`).join("|");
  return text.replace(new RegExp(`(?:^|\\s)(\\*{0,2}(?:${headings})\\*{0,2}\\s*:\\*{0,2})(?=\\s|$)`, "gimu"), "\n$1\n")
    .replace(new RegExp(`\\*\\*((?:${headings}))\\*\\*`, "giu"), "\n$1\n")
    .replace(bareHeading, "\n$1\n");
}

/** Extract quoted duties only. Unknown formatting or a thin source can still require editorial review. */
export function withSourceDuties(evidence: ClassificationEvidence, description?: string): ClassificationEvidence {
  if (evidence.responsibilities.length || !description?.trim()) return evidence;

  const body = sections(description.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(blockTags, "\n").replace(/\s+[•●▪·]\s+/g, "\n").replace(/\s+(?=#{2,6}\s)/g, "\n"));
  const duties = new Set<string>();
  let mode: "duty" | "role" | "end" | undefined;
  let aboutRole = evidence.aboutRole;

  for (const line of body.split(/\r?\n/)) {
    const heading = monitorText(line).replace(/^[\s#*]+|[\s:*]+$/g, "");
    const section = sectionNames.find(([, label]) => new RegExp(`^(?:${label.source})$`, "iu").test(heading));
    if (section) {
      mode = section[0];
      continue;
    }
    if (mode === "end") continue;

    const content = monitorText(line).replace(/^(?:#{1,6}\s+)?\*\*[^*]+\*\*\s*(?:[-–]\s+)?/, "")
      .replace(/^\s*(?:[-*•●▪]+|\d+[.)])\s+/, "").replace(/^\*{1,2}|\*{1,2}$/g, "");
    const sentences = content.split(/(?<=[.!?;])\s+|\s+[-–]\s+/u);
    const candidates = mode === "duty" ? sentences.flatMap(sentence => dutySegments(sentence)) : sentences;
    for (const candidate of candidates) {
      const quote = candidate.trim();
      if (quote.length < 24 || quote.length > 800 || notDuty.test(quote)) continue;
      if (!aboutRole && mode === "role" && quote.length >= 45) aboutRole = quote;
      if ((mode === "duty" && dutyVerb.test(quote)) || roleLead.test(quote) && dutyVerb.test(quote.replace(roleLead, ""))) {
        duties.add(quote);
      }
    }
  }

  return { ...evidence, aboutRole, responsibilities: [...duties].slice(0, 12) };
}
