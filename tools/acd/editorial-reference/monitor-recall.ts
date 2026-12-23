import { normalizeEvidence } from "./framework-v11.ts";

const targetedRules = new Set([
  "explicit_support_function", "explicit_retail_function", "non_investment_function_in_finance_context",
]);
const responsibilityHeading = /\b(?:key responsibilities|responsibilities)\s*(?::|\*\*|\n)/i;
const endOfResponsibilities = /\b(?:(?:other responsibilities|requirements|qualifications)\s*(?::|\*\*|\n)|(?:type of qualification|required experience|experience required|FAIS aligned degree|bachelor of commerce, advanced diploma|behavioural competencies)\b)/i;
const fundingAnalysis = /\b(?:analy[sz]\w*|analysis|assess\w*|forecast\w*)\b.{0,75}\b(?:liquidity|funding)\s+(?:requirements?|needs?|positions?|gaps?|forecasts?)\b/;
const clientAnalysis = /\b(?:analy[sz]\w*|assess\w*)\b.{0,32}\bclients?'?\s+financial\s+(?:behaviou?rs?|circumstances|needs)\b|\bconduct\w*\b.{0,30}\bfinancial analyses\b/;
const creditReview = /\b(?:prepar\w*|assess\w*|conduct\w*|support\w*)\b.{0,45}\bcredit applications?\b.{0,35}\b(?:credit reviews?|repayment capacity|borrower cash flows?)\b/;
const tailoredAdvice = /\b(?:advis\w*|recommend\w*)\b.{0,50}\b(?:lending|investment)\s+(?:products?|solutions?)\b|\brecommend\w*\b.{0,40}\b(?:lending|wealth)\b|\btailored financial solutions\b/;

/** Offline monitor analysis. Inputs come from the retained report and its source geography. */
export function inspectMonitorExclusion(input: {
  label: string;
  ruleIds: readonly string[];
  geography: "evidenced" | "unknown" | "explicitly-non-africa";
  description?: string;
}) {
  if (input.label !== "OUT OF SCOPE" || !input.ruleIds.some(rule => targetedRules.has(rule))) {
    return { outcome: "outside-analysis" } as const;
  }
  if (input.geography !== "evidenced") return { outcome: "geography-unconfirmed" } as const;

  const description = input.description ?? "";
  const heading = responsibilityHeading.exec(description);
  if (!heading) return { outcome: "duties-unavailable" } as const;
  const dutySection = description.slice(heading.index + heading[0].length).split(endOfResponsibilities, 1)[0];
  const duties = dutySection.split(/\s+-\s+|\s+·\s+|\r?\n+|(?<=[.!?])\s+/).map(duty => duty.trim()).filter(Boolean);
  if (!duties.length) return { outcome: "duties-unavailable" } as const;

  const funding = duties.find(duty => fundingAnalysis.test(normalizeEvidence(duty)));
  if (funding) return { outcome: "review-evidence", reason: "liquidity-or-funding-analysis", citations: [funding] } as const;

  const analysis = duties.find(duty => clientAnalysis.test(normalizeEvidence(duty)) || creditReview.test(normalizeEvidence(duty)));
  const advice = duties.find(duty => tailoredAdvice.test(normalizeEvidence(duty)));
  if (analysis && advice) {
    return { outcome: "review-evidence", reason: "financial-analysis-and-tailored-advice",
      citations: analysis === advice ? [analysis] : [analysis, advice] } as const;
  }
  return { outcome: "no-guard-signal" } as const;
}
