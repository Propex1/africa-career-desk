import { employerLogo } from "./employer-logos.ts";
import { createHash } from "node:crypto";
import type { Opportunity, RoleType, OpportunityLocation } from "../types/index.ts";
import { CAREER_AREAS } from "../data/career-taxonomy.ts";
import { JOB_FUNCTIONS, type JobFunction } from "../data/job-functions.ts";
import { readBatch, type Draft } from "./research-review.ts";
import { isClassificationMetadata } from "./career-classification.ts";

const roleTypes: Record<string,RoleType> = {
  "private-markets":"Private Equity, VC & Private Credit",
  "development-finance":"Development Finance & Multilaterals",
  "investment-banking-advisory":"Investment Banking & Advisory",
  "asset-management-research":"Fund Management, Treasury & Investor Relations",
  "global-markets-structuring":"Fund Management, Treasury & Investor Relations",
  "corporate-finance-strategy":"Corporate Development, M&A & Strategy",
  "banking-structured-finance":"Investment Banking & Advisory",
};
type Details = {
  recheck?: boolean;
  experienceDisplay?: string;
  locations: OpportunityLocation[]; aboutRole?: string; region?: string; jobFunction: JobFunction;
  responsibilities: string[]; requirements: string[]; notes: string;
};
const nonempty = (v: unknown) => typeof v === "string" && v.trim().length > 0 && v.length <= 600;
function valid(d: Details) {
  return d && JOB_FUNCTIONS.includes(d.jobFunction) && nonempty(d.notes)
    && (d.experienceDisplay === undefined || nonempty(d.experienceDisplay))
    && (d.aboutRole === undefined || nonempty(d.aboutRole))
    && (!d.region || nonempty(d.region))
    && [d.responsibilities,d.requirements].every(a=>Array.isArray(a) && a.length>0 && a.every(nonempty))
    && Array.isArray(d.locations) && d.locations.every(l=>l && (l.scope==="city" || l.scope==="country")
      && nonempty(l.country) && (l.scope==="country" || nonempty(l.city)));
}

const key = (url:string) => url.replace(/\/$/,"");
const identity = (job: Pick<Opportunity,"company"|"title">, place:string) =>
  [job.company,job.title,place].map(v=>v.trim().toLowerCase().replace(/\s+/g," ")).join("|");

function project(d: Draft, day:string): Opportunity | undefined {
  const detail=(d as Draft & {board?:Details}).board;
  if (!detail || !valid(detail)) return;
  const area=CAREER_AREAS.find(a=>a.label===d.area);
  const sub=area?.subcategories.find(s=>s.label===d.sub);
  if (!area || !sub) return;
  const careerClassification = {
    areaId:area.id, subcategoryId:sub.id, jobFunction:detail.jobFunction,
    interestTags:[], rationale:d.summary, sourceUrl:d.url, proposedBy:"ACD2 research",
    proposedAt:day, method:"ai-assisted", status:"proposed",
  };
  if (!isClassificationMetadata(careerClassification)) return;
  const hash=createHash("sha256").update(key(d.url)).digest("hex").slice(0,24);
  const single=detail.locations.length===1 ? detail.locations[0] : undefined;
  const pdf=/\.pdf$/i.test(d.url);
  return {
    id:"review:"+hash,slug:"review-"+hash,boardSection:"Jobs",status:"Active",
    title:d.title,company:d.company,companyInitials:d.company.split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase(),
    logoUrl:employerLogo(d.company),experienceDisplay:detail.experienceDisplay,
    ...(detail.recheck === true && !d.applicationUnavailable ? {sourceRecheck:true} : {}),
    ...(d.applicationUnavailable || detail.recheck === true ? { lifecycleStatus:"needs_verification" as const } : {}),
    roleType:roleTypes[area.id],careerClassification,summary:d.summary,aboutRole:detail.aboutRole,
    responsibilities:detail.responsibilities,requirements:detail.requirements,applicationNotes:detail.notes,
    locationDisplay:d.location,locations:detail.locations,region:detail.region,
    country:single && "country" in single ? single.country : undefined,city:single?.scope==="city"?single.city:undefined,
    sourceUrl:d.url,applyUrl:d.url,applyButtonText:pdf?"View job description (PDF)":"View role and apply",
    sourceType:/applytojob\.com$|erecruit\.co$/.test(new URL(d.url).hostname)?"Official ATS":"Company website",
    deadlineDate:d.deadline||undefined,deadlineDisplay:d.deadline||undefined,lastChecked:day,
  };
}

// Read-only projection of reviewer or selected preview data. Never write drafts to a live snapshot.
export function reviewerBoard(base: Opportunity[], raw:string, day:string) {
  const batch=readBatch(raw);
  if (!batch || batch.day>day) return base;
  const known=new Set(base.flatMap(j=>[key(j.sourceUrl),key(j.applyUrl),identity(j,j.locationDisplay)]));
  const additions: Opportunity[]=[];
  for (const d of batch.drafts) {
    const id=identity(d,d.location);
    if ((d.deadline && d.deadline < day) || known.has(id)) continue;
    if (known.has(key(d.url))) {
      // A shared careers page can advertise distinct roles. Require an explicit
      // reviewer match to the sole existing listing and an email application.
      if (!d.sharedListingWith || d.method !== "instructions") continue;
      const matches = base.filter(j => key(j.sourceUrl) === key(d.url) || key(j.applyUrl) === key(d.url));
      if (matches.length !== 1 || matches[0].id !== d.sharedListingWith ||
          matches[0].company !== d.company || key(matches[0].sourceUrl) !== key(d.url) ||
          identity(matches[0], "") === identity(d, "")) continue;
    }
    const job=project(d,d.checkedDay ?? batch.day);
    if (!job) continue;
    known.add(key(d.url)); known.add(id);
    additions.push(job);
  }
  return [...additions,...base];
}
