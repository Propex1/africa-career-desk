import type { ClassificationEvidence } from "../../../src/contracts/acd-v2.ts";
import { africaRelevance, normalizeEvidence } from "../editorial-reference/framework-v11.ts";
import { monitorText } from "./official-application.ts";
import { withSourceDuties } from "./source-duty-evidence.ts";

export const EARLY_RELEVANCE_VERSION = "early-relevance/1.0.0";

// Match a responsibility and its work product. The role title, employer name,
// programme name and qualifications do not supply exclusion evidence.
const families = {
  "technology-operations": [
    /\b(?:design|build|develop|deploy|administer|maintain|monitor|implement|manage|operate|configure|harden|test|perform|support)\w*\b[^.;]{0,85}\b(?:software applications?|software solutions?|source code|software features?|code reviews?|application code|software releases?|cloud infrastructure|cloud architecture|software systems?|data pipelines?|data platforms?|data warehouses?|cloud services?|network infrastructure|network devices?|servers?|firewalls?|ci\/cd pipelines?|it infrastructure|database servers?|servicenow (?:applications?|solutions?|workflows?)|software licences?|software lifecycle|enterprise systems?)\b/,
    /\b(?:handle|monitor|investigate|remediate|respond to|resolve|implement|manage|triage|detect)\w*\b[^.;]{0,85}\b(?:cybersecurity incidents?|security incidents?|security alerts?|digital threats?|security vulnerabilities|threat detection|security hardening|security testing|security controls?|cloud security|vulnerabilities|incident response|access rights?|system outages?|user tickets?)\b/,
  ],
  "compliance-operations": [
    /\b(?:monitor|review|screen|investigate|process|report|escalate|conduct|perform|manage)\w*\b[^.;]{0,85}\b(?:aml alerts?|transaction monitoring alerts?|suspicious transactions?|sanctions hits?|sanctions screening|customer due diligence|know your customer|kyc files?|kyc reviews?|regulatory breaches)\b/,
    /\b(?:monitor|review|audit|manage|implement|respond to|oversee|maintain|ensure|provide|conduct|assess|enabl|defin)\w*\b[^.;]{0,85}\b(?:privacy policies|privacy incidents?|data protection compliance|data protection policies|data protection legislation|data subject requests?|personal data breaches?|privacy impact assessments?|applicable data protection laws?|compliance testing|compliance monitoring|compliance risks?|compliance obligations|gfcc (?:policies|strateg\w*|guidance|related guidance))\b/,
  ],
  "retail-branch-service": [
    /\b(?:assist|handle|resolve|respond to|address|answer|process|provide|serve|help|support)\w*\b[^.;]{0,85}\b(?:customer complaints?|customer (?:inquiries|queries|enquiries)|customer calls?|branch customers?|retail customers?|counter transactions?|cash withdrawals?|customer receipts?|service tickets?)\b/,
    /\b(?:open|process|sell|reconcile|manage|perform|drive|execute|oversee)\w*\b[^.;]{0,85}\b(?:customer accounts?|retail banking products?|branch operations|branch sales|cash tills?|cash handling|daily teller|consumer banking products?|account openings?)\b/,
  ],
  "people-operations": [
    /\b(?:manage|administer|maintain|produce|track|prepare|coordinate|process|develop|report|analy[sz]e|lead|ensure|guarantee)\w*\b[^.;]{0,85}\b(?:hris|hr dashboards?|hr data|hr indicators?|hr budget|hr reporting|employee records?|compensation campaigns?|workforce data|headcount|payroll|people operations|talent acquisition|employee benefits?|recruitment process|training programmes?|variable compensation|peoplesphere)\b/,
  ],
  "administrative-support": [
    /\b(?:manage|maintain|coordinate|organis[eé]|organiz[eé]|execute|book|prepare|schedule|track|process|support|plan|handle)\w*\b[^.;]{0,85}\b(?:calendars?|scheduling|travel arrangements?|travel logistics|travel packs?|travel for|inbox|appointments?|meeting logistics|event logistics|guest lists?|event budgets?|expense reports?|timesheets?|executive assistant support|venues|customer billing records?|billing invoices)\b/,
  ],
  "communications": [
    /\b(?:draft|write|manage|develop|coordinate|lead|produce|implement|prepare|deliver|piloter|re[dg]iger|elaborer|gerer|produire|soutenir|concevoir|coordonner|assurer)\w*\b[^.;]{0,85}\b(?:press releases?|media relations?|press enquiries|social media|communications strategies|communications plans?|communications materials?|brand campaigns?|marketing campaigns?|relations? (?:de presse|avec les medias)|communiques? de presse|communications? (?:internes?|externes?)|strategies? de communication|plans? de communication|contenus? de communication|medias sociaux)\b/,
  ],
  "internal-audit": [
    /\b(?:plan|lead|conduct|perform|design|execute|manage|deliver|develop|document|report|test|assess|review|monitor|evaluate|validat)\w*\b[^.;]{0,85}\b(?:internal audits?|risk-based audits?|audit plans?|audit engagements?|audit findings?|audit workpapers?|control testing|internal control effectiveness|effectiveness of internal controls|audit recommendations?|audit remediation)\b/,
  ],
  "commercial-sales": [
    /\b(?:manage|lead|drive|develop|execute|grow|support|negotiat|secur|prepar|submit|analys|analyz|track|report)\w*\b[^.;]{0,85}\b(?:sales pipeline|commercial sales cycle|client acquisition|customer acquisition|customer accounts?|sales targets?|tendering processes?|tendering lifecycle|tender proposals?|bids? and proposals?|requests? for quotation|offer documentation|gross margin targets?|logistics solutions|commercial contracts)\b/,
  ],
} as const;

type PrimaryFunction = keyof typeof families;
type ScreeningReason = PrimaryFunction | "explicit-non-african-remit";

export type EarlyRelevance =
  | { disposition: "continue" }
  | { disposition: "screen-out"; reason: ScreeningReason; excerpts: readonly string[] };

export interface EarlyRelevanceInput {
  description?: string | null;
  evidence: ClassificationEvidence;
  location?: string | null;
  /** This must come from the capture path, including any truncation or source limitation. */
  completeOfficialSource: boolean;
  investmentLegalReview?: boolean;
  conflictingEvidence?: boolean;
}

// A broad veto protects mixed, junior and hard-to-classify financial duties.
// It can only retain a case. The scan covers the whole capture, including text
// beyond the ordinary duty-extraction cap.
const possibleFinance = [
  /\b(?:investment (?:committee|analys[ie]s|research|theses?|due diligence|memoran\w*|appraisal|recommendations?|opportunities|proposals?|agreements?|legal)|equity research|investor relations|shareholder disclosures?)\b/,
  /\b(?:blended finance|project financ(?:e|ing)|structured financ(?:e|ing)|transaction (?:advisory|execution)|financing (?:agreements?|solutions?)|financial (?:model\w*|forecasts?|due diligence|structur\w*)|capital (?:allocation|rais\w*|mobili[sz]\w*|planning))\b/,
  /\b(?:credit (?:assessment|applications?|underwriting|risks?|committee|papers?|recommendations?)|borrower(?:s| covenant| cash flows?)|loan (?:syndicat\w*|structuring|negotiation)|liquidity (?:management|monitoring|risk)|risk appetite|stress test\w*)\b/,
  /\b(?:portfolio (?:valuation|companies|management|allocation|construction|assets)|fund (?:accounting|valuation|administration)|quarterly valuation|asset allocation|market risk limits?|securities trading|trade execution|asset liability management|hedging (?:strategy|strategies|solutions?))\b/,
  /\b(?:comite d'investissement|modelisation financiere|mobilisation (?:de |des )?capitaux|financement climatique|occasions d'investissement)\b/,
];
const legalExecution = /\b(?:draft|review|negotiat|advis)\w*\b[^.;]{0,90}\b(?:loan agreements?|investment agreements?|financing agreements?|fund agreements?|transaction documents?|shareholder agreements?)\b/;

// A geography exclusion needs an affirmative work assignment, not a foreign
// office or an employer's wider footprint. Unsupported formulations stay open.
const remit = /\b(?:join (?:our |the )?|assigned to (?:our |the )?)(?:asia[ -]pacific|apac|latin america(?:n)?|european|us domestic|uk domestic) (?:advisory )?(?:practice|team)\b|\bdedicated to (?:investing in|financing|supporting)\b[^.;]{0,55}\b(?:european (?:smes|companies)|us (?:companies|borrowers)|uk (?:companies|borrowers)|indian (?:companies|enterprises))\b|\b(?:focus(?:ed|es)?|mandate|remit|coverage)\b[^.;]{0,70}\b(?:only|exclusively|solely)\b[^.;]{0,50}\b(?:europe|united states|united kingdom|canada|india|china|asia[ -]pacific|latin america)\b|\b(?:role|specialist|incumbent|you) will (?:attract|mobilis[eé]|mobiliz[eé]|direct|channel)\b[^.;]{0,85}\binvestment into (?:honduras|colombia|brazil|india|the balkans)\b/;
const namedHiringMandate = /\b(?:role|position|candidate|specialist|incumbent|recruiting|hiring|seeking|you will)\b/i;
const regionNegation = /\b(?:no|not|never|except|outside|excluding)\b/;

// Some official feeds flatten headings and present a role purpose instead of a
// duty list. Keep the source span from an explicit heading to the qualifications.
const workHeading = /\b(?:sense of purpose for you\.|(?:job (?:description|purpose|summary)|role (?:summary|overview|purpose)|about the role|the role (?=you )|key (?:responsibilities|accountabilities|duties|outputs)|primary responsibilities|accountabilities & responsibilities|essential functions|what (?:you['’]ll|you will) (?:do|be doing)|what will you do|responsabilit[eé]s(?: principales)?(?=\s*:)|principales responsabilit[eé]s|ce que vous ferez|vos missions|description du poste|aper[cç]u du r[oô]le|votre r[oô]le)\b)/i;
const afterWork = /\b(?:[Tt]ype of [Qq]ualification|(?:[Mm]inimum|[Rr]equired|[Pp]referred) [Qq]ualifications?|Qualifications(?=\s*[:*#]|\s+\p{Lu})|Requirements(?=\s*[:*#]|\s+\p{Lu})|[Ss]kills and [Ee]xperience|[Ww]hat you(?:['’]ll| will) bring|[Ww]hat we offer|[Yy]ou will have access|[Aa]dditional [Ii]nformation|[Pp]rofil recherch[eé]|[Cc]omp[eé]tences requises|Exigences|[Cc]e que vous apportez|[Cc]omment postuler|[Hh]ow to apply)\b/u;
const actionBoundary = /(?<=[.!?;])\s+|\s+[•●▪·]\s+|\s+-\s+(?=\p{Lu})|\s+(?=To [a-z]|(?:Develop|Design|Deliver|Deploy|Build|Advise|Manage|Oversee|Monitor|Maintain|Conduct|Lead|Support|Prepare|Review|Produce|Create|Perform|Implement|Provide|Coordinate|Contribute|Assurer|Rédiger|Gérer|Élaborer|Coordonner|Concevoir|Produire)\b)/u;
const workAction = /^(?:(?:in this role,? )?(?:to|you will|you['’]ll) )?(?:develop|design|deliver|deploy|build|advis|manag|overse|monitor|maintain|conduct|lead|support|prepar|review|produc|creat|perform|implement|provid|coordinat|contribut|execut|ensur|assess|analys|analyz|process|handle|assist|identif|validat|evaluat|test|configur|write|resolv|gerer|diriger|elaborer|coordonner|concevoir|assurer|mettre|produire|rediger|contribuer|participer)\w*\b/i;
const commercialRemit = /\b(?:role|position) (?:is responsible for|focuses on)\b[^.;]{0,100}\b(?:commercial development|client acquisition|revenue growth|marketing and sales)\b|\b(?:hiring|seeking)\b[^.;]{0,90}\blead the full tendering lifecycle\b/;

export function screenEarlyRelevance(input: EarlyRelevanceInput): EarlyRelevance {
  const retain = { disposition: "continue" } as const;
  if (!input.completeOfficialSource || input.investmentLegalReview || input.conflictingEvidence) return retain;
  const description = monitorText(input.description?.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ""));
  if (description.length < 280 || /\b(?:search-index evidence only|description truncated)\b/i.test(description)) return retain;

  const extracted = withSourceDuties({ ...input.evidence, responsibilities: [] }, input.description ?? undefined);
  const heading = workHeading.exec(description);
  const work = heading ? description.slice(heading.index + heading[0].length).split(afterWork, 1)[0] : "";
  const scopedDuties = work.split(actionBoundary).map(line => line.replace(/^[\s:*#\-]+/, "").trim())
    .filter(line => workAction.test(normalizeEvidence(line)));
  const sourceBound = (value: string) => {
    const excerpt = monitorText(value);
    return excerpt.length >= 24 && excerpt.length <= 800 && description.includes(excerpt);
  };
  const dutySet = [...new Set([...input.evidence.responsibilities, ...extracted.responsibilities, ...scopedDuties]
    .filter(sourceBound).map(monitorText))];
  // Flattened sections can rediscover a longer or shorter form of the same duty.
  const duties = dutySet.filter(duty => !dutySet.some(other => other !== duty && other.includes(duty)));
  const context = [input.evidence.aboutRole, extracted.aboutRole].filter(sourceBound).map(monitorText);
  const remitText = normalizeEvidence([...context, ...duties, work || description].join(" "));
  if (legalExecution.test(remitText)) return retain;
  const roleSentences = description.split(/(?<=[.!?])\s+/u)
    .filter(line => line.length <= 500 && namedHiringMandate.test(line));
  const remitExcerpt = [...context, ...duties, ...roleSentences].find(line => {
    const text = normalizeEvidence(line);
    return remit.test(text) && !regionNegation.test(text);
  });
  // Do not use a team or fund assignment to exclude when its own retained work
  // mentions an African place. A mention acts only as a veto to screening.
  if (remitExcerpt && duties.length >= 2) {
    const geography = africaRelevance({ id: "", company: "", sourceUrl: "", summary: "", aboutRole: "",
      responsibilities: [], requirements: [], locationDisplay: [input.location, ...context, ...duties, ...roleSentences, work].join(" ") });
    if (geography !== "evidenced") return { disposition: "screen-out", reason: "explicit-non-african-remit", excerpts: [remitExcerpt] };
  }
  if (possibleFinance.some(pattern => pattern.test(remitText))) return retain;

  for (const [reason, patterns] of Object.entries(families) as [PrimaryFunction, readonly RegExp[]][]) {
    const matched = duties.filter(duty => patterns.some(pattern => pattern.test(normalizeEvidence(duty))));
    const commercialLead = reason === "commercial-sales" && commercialRemit.test(remitText);
    // Require a majority, or repeated specific signals alongside general duties.
    // Any specialist-finance signal still takes precedence over either threshold.
    if (matched.length >= 2 && (commercialLead || matched.length * 2 > duties.length || matched.length >= 3 && matched.length * 3 >= duties.length)) {
      return { disposition: "screen-out", reason, excerpts: matched.slice(0, 3) };
    }
  }
  return retain;
}
