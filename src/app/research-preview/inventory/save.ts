"use server";
import { previewReviewerRequest } from "@/lib/preview-candidate-session";
import { classifiedPreviewEnabled } from "@/lib/preview-job-visibility";
import { loadInventory } from "./server";
import type { Verdict } from "./model";

export async function saveReview(id:string,revision:string,version:number,decision:Verdict) {
  if(!classifiedPreviewEnabled() || !["Approved","Rejected","Expired","Later"].includes(decision)
    || typeof id!=="string" || id.length>200 || typeof revision!=="string"
    || !Number.isSafeInteger(version)) return "invalid";
  const result=await previewReviewerRequest("POST",async(subject,pool)=>{
    const items=await loadInventory(subject,pool);
    if(!items.some(i=>i.id===id && i.revision===revision && i.version===version)) return "conflict";
    const {rows}=await pool.query(
      "SELECT acd.owner_review_save($1,$2,$3,$4,$5) AS version",[subject,id,revision,version,decision]);
    return rows[0]?.version===version+1?"saved":"conflict";
  });
  return result.state==="reviewer"?result.data:"unauthorized";
}
