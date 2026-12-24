import { createHash } from "node:crypto";
import type { Opportunity } from "../../../types/index.ts";
import { CAREER_AREAS } from "../../../data/career-taxonomy.ts";

export type Verdict = "Approved" | "Rejected" | "Expired" | "Later";
export type Item = {
  id:string; company:string; title:string; location:string; area:string; sub:string;
  group:"Fit proposed"|"Fit undecided"|"Preview draft"|"ACD1";
  checked:string; deadline:string; reason:string; source:string;
  evidence?:string; extra?:string; archive?:string; application?:string;
  summary?:string; about?:string; responsibilities?:string[]; requirements?:string[];
  nice?:string[]; notes?:string; experience?:string; logo?:string; slug?:string;
};
type Entry = {revision:string; version:number; decision:Verdict; saved:string};
export type State = {queue:Item[];history:Record<string,Entry>};
export type Row = Item & {revision:string;version:number;decision:Verdict|"Pending";previous?:Verdict;saved?:string};

export function inventory(jobs:Opportunity[], state:State):Row[] {
  const board = jobs.map((j):Item=>{
    const classification=j.careerClassification;
    const area=CAREER_AREAS.find(a=>a.id===classification?.areaId);
    const sub=area?.subcategories.find(s=>s.id===classification?.subcategoryId);
    const uncertain=j.sourceRecheck || j.lifecycleStatus==="needs_verification";
    return {
      id:"board:"+j.id, company:j.company,title:j.title,location:j.locationDisplay,
      group:j.id.startsWith("review:")?"Preview draft":"ACD1",
      area:area?.label || j.roleType,sub:sub?.label || "", checked:j.lastChecked,
      deadline:j.deadlineDate || j.deadlineDisplay || "", source:j.sourceUrl,
      application:uncertain?undefined:j.applyUrl, logo:j.logoUrl,slug:j.slug,
      reason:uncertain?"Application availability needs a fresh check.":"Listed in preview. Confirm that applications are still open.",
      summary:j.summary,about:j.aboutRole,responsibilities:j.responsibilities,
      requirements:j.requirements,nice:j.niceToHave,notes:j.applicationNotes,
      experience:j.experienceDisplay || j.experienceBucket,
    };
  });
  const items=[...state.queue,...board];
  if(new Set(items.map(i=>i.id)).size!==items.length) throw Error("Duplicate inventory keys");
  return items.map(item=>{
    // Routine polling and logo changes must not invalidate an editorial decision.
    const revision=createHash("sha256").update(JSON.stringify({...item,checked:null,logo:null},Object.keys(item).sort())).digest("hex");
    const prior=state.history[item.id];
    const same=prior?.revision===revision;
    return {...item,revision,version:prior?.version??0,decision:same?prior.decision:"Pending",
      previous:same?undefined:prior?.decision,saved:same?prior.saved:undefined};
  });
}
