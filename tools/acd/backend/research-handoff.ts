// Trusted worker only. No request handler, production write or alert path.
import {vacancyKey} from "../../../src/lib/vacancy-key.ts";
import type {Pool} from "pg";
import {readBatch,type Draft,type Batch} from "../../../src/lib/research-review.ts";
import {reviewerBoard} from "../../../src/lib/reviewer-board.ts";
import type {Opportunity} from "../../../src/types/index.ts";
import {transaction} from "./postgres-transaction.ts";

type Item={id:string;revision:string;checked:number;due:number;draft:Draft};
type Packet={mode?:"discovery";selected:number;ready:Item[];waiting:Record<string,string>};
const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Zurich"});
export function prepareReview(parent:Batch,base:Opportunity[],packet:Packet,now=Date.now()){
  const today=day.format(now),keys=[...Object.keys(packet.waiting),...packet.ready.map(x=>x.id)];
  if(!readBatch(JSON.stringify(parent)) || parent.day>today || !keys.length ||
     keys.length!==packet.selected || new Set(keys).size!==keys.length ||
     keys.some(k=>!/^[a-f0-9]{64}$/.test(k)))throw Error("Invalid parent or selection");
  if(packet.mode!==undefined && packet.mode!=="discovery")throw Error("Unknown handoff mode");
  const discovery=packet.mode==="discovery";
  if(discovery && Object.keys(packet.waiting).length)throw Error("Keep discovery gaps in private stock");
  const prior=reviewerBoard(base,JSON.stringify(parent),today);
  const drafts=parent.drafts.map(d=>({...d,checkedDay:d.checkedDay??parent.day}));
  const added:string[]=[];
  const deferred:string[]=[],known:string[]=[];
  const identity=(company:string,title:string,location:string)=>[company,title,location].map(v=>v.trim().toLowerCase().replace(/\s+/g," ")).join("|");
  const existing=new Set(prior.map(j=>identity(j.company,j.title,j.locationDisplay)));
  const urls=new Set(prior.flatMap(j=>[j.sourceUrl,j.applyUrl].filter(Boolean).map(url=>vacancyKey(url))));
  for(const {id,revision,checked,due,draft} of packet.ready){
    if(!/^[a-f0-9]{64}$/.test(revision)||!Number.isSafeInteger(checked)||!Number.isSafeInteger(due)||
       checked>now || due<=now || day.format(checked)!==draft.checkedDay || draft.sharedListingWith)
      throw Error("Missing or stale verification");
    const previous=drafts.find(d=>d.url===draft.url);
    if(discovery){
      if(previous){
        if(previous.company===draft.company && previous.title===draft.title && previous.location===draft.location &&
            previous.area===draft.area && previous.sub===draft.sub && previous.summary===draft.summary &&
            previous.deadline===draft.deadline)known.push(id);
        else deferred.push(id);
        continue;
      }
      if(urls.has(vacancyKey(draft.url)) || existing.has(identity(draft.company,draft.title,draft.location))){
        deferred.push(id);continue;
      }
    }
    if(previous){
      if(previous.company!==draft.company || previous.title!==draft.title || previous.location!==draft.location)
        throw Error("Conflicting existing draft");
      continue;
    }
    if(!reviewerBoard([],JSON.stringify({day:today,existing:0,held:0,total:1,pending:0,drafts:[draft]}),today).length)
      {if(discovery){deferred.push(id);continue}throw Error("Invalid draft or classification")}
    existing.add(identity(draft.company,draft.title,draft.location));
    urls.add(vacancyKey(draft.url));
    drafts.push({...draft,checkedDay:draft.checkedDay!});
    added.push(id);
  }
  if(discovery){
    // An independent discovery must never consume a slot in a previous review.
    if(!added.length)return {added,known,deferred,batch:parent};
    const current=drafts.filter(d=>!d.deadline||d.deadline>=today);
    const batch={...parent,day:today,total:parent.total+added.length,
      held:parent.held+drafts.length-current.length,drafts:current};
    const raw=JSON.stringify(batch);
    if(!readBatch(raw)||reviewerBoard(base,raw,today).length!==prior.length+added.length)
      throw Error("Discovery batch or projection mismatch");
    return {added,known,deferred,batch};
  }
  const reasons=Object.values(packet.waiting);
  const holds=reasons.filter(r=>r==="held").length;
  if(!added.length && (!holds || packet.selected!==parent.pending))return {added,batch:parent};
  if(packet.selected!==parent.pending)throw Error("Refresh pending selection before appending");
  // Retain prior records and their original check date. Expired drafts leave the
  // visible projection and move to the held count. Their prior batch is immutable.
  const current=drafts.filter(d=>!d.deadline||d.deadline>=today);
  const editorial=reasons.filter(r=>r==="editorial-review").length;
  const description=reasons.filter(r=>r==="recover_description").length;
  const pending=parent.pending-added.length-holds;
  const batch={...parent,day:today,drafts:current,held:parent.held+drafts.length-current.length+holds,
    pending,followUp:{editorial,description,verification:pending-editorial-description}};
  const raw=JSON.stringify(batch);
  if(!readBatch(raw)||reviewerBoard(base,raw,today).length!==prior.length+added.length)
    throw Error("Batch, duplicate or projection mismatch");
  return {added,batch};
}

export async function appendReview(pool:Pool,expectedParent:string,packet:Packet){
  return transaction(pool,async client=>{
    await client.query("SELECT pg_advisory_xact_lock(1120302)");
    const {rows:[row]}=await client.query(`SELECT id::text,payload FROM acd.preview_research_batches
      WHERE current_database()='acd_preview' AND current_user='acd_preview_migrator'
      ORDER BY reviewed_on DESC,id DESC LIMIT 1 FOR UPDATE`);
    if(!row || (row.id!==expectedParent && !(expectedParent==="latest" && packet.mode==="discovery")))throw Error("Wrong database or stale research parent");
    const {rows}=await client.query(`SELECT payload FROM acd.opportunity_revisions
      WHERE snapshot_id=(SELECT snapshot_id FROM acd.active_snapshot FOR SHARE)
      AND payload->>'boardSection'='Jobs'`);
    if(!rows.length)throw Error("Missing protected catalogue");
    const plan=prepareReview(row.payload,rows.map(r=>r.payload),packet);
    const outcome={added:plan.added.length,known:plan.known??[],deferred:plan.deferred??[]};
    if(plan.batch===row.payload)return {id:row.id,...outcome};
    const result=await client.query("INSERT INTO acd.preview_research_batches(reviewed_on,payload) VALUES ($1,$2::jsonb) RETURNING id",
      [plan.batch.day,JSON.stringify(plan.batch)]);
    return {id:result.rows[0].id,...outcome};
  });
}
