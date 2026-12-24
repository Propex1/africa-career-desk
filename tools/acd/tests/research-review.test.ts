import assert from "node:assert/strict";
import { test } from "node:test";
import { readBatch } from "../../../src/lib/research-review.ts";

const draft = { company:"Asset manager", title:"Analyst", location:"Africa", summary:"Assess funds",
  url:"https://example.org/job/1", area:"Private Markets", sub:"Private Equity & Growth", method:"form", deadline:"" };
const batch = { day:"2026-12-23", existing:1, pending:2, held:1, total:5, drafts:[draft] };
test("review accounts for all candidates and permits an unknown deadline", () => {
  assert.deepEqual(readBatch(JSON.stringify(batch)),batch);
  assert.equal(readBatch(JSON.stringify({...batch,total:6})),null);
  assert.equal(readBatch(),null);
});
test("review rejects conflicting or unsafe evidence", () => {
  for (const change of [{sub:"Unknown"}, {deadline:"2026-12-22"}, {deadline:"2026-02-30"},
    {url:"javascript:alert(1)"}, {url:"https://example.org/job?token=test"}, {summary:""}]) {
    assert.equal(readBatch(JSON.stringify({...batch,drafts:[{...draft,...change}]})),null);
  }
  assert.equal(readBatch(JSON.stringify({...batch,total:6,drafts:[draft,{...draft,url:draft.url+"/"}]})),null);
});

test("full reviewer batches accept application entry points and keep size and URL checks", () => {
  const drafts = Array.from({length: 142}, (_, i) => ({
    ...draft, url: "https://example.org/job/" + i, method: "entry", summary: "Market research. ".repeat(15),
  }));
  const full = {...batch, total: 146, drafts};
  const data = JSON.stringify(full);
  assert.ok(data.length > 40000);
  assert.equal(readBatch(data)?.drafts.length, 142);
  assert.equal(readBatch(JSON.stringify({...full, extra: "é".repeat(150000)})), null);
  drafts[141].url += "?token=private";
  assert.equal(readBatch(JSON.stringify(full)), null);
});

test("public requisition URLs retain distinct identities without permitting other queries",()=>{
  const taleo="https://equitybank.taleo.net/careersection/ext_new/jobdetail.ftl?job=26000195&lang=en";
  const afc="https://career2.successfactors.eu/career?career_job_req_id=446&career_ns=job_listing&company=africafina";
  const read=(...urls:string[])=>readBatch(JSON.stringify({...batch,total:4+urls.length,drafts:urls.map(url=>({...draft,url}))}));
  assert.ok(read(taleo,taleo.replace("195","19C"),afc));
  assert.equal(read(taleo,taleo),null);
  for(const u of [afc+"&token=x",taleo+"&job=26000195",taleo+"#x",taleo.replace(".net/",".net.example.org/"),
    afc.replace("africafina","other"),taleo.replace("lang=en","lang=de")])assert.equal(read(u),null);
});

test("full editorial copy fits without relaxing the cap on unrelated payloads", () => {
  const drafts = Array.from({length:104}, (_,i) => ({
    ...draft, url:"https://example.org/job/"+i,
    board:{
      aboutRole:"Employer context. ".repeat(27),
      responsibilities:Array.from({length:7}, (_,j)=>j+" Review the investment. ".repeat(10)),
      requirements:Array.from({length:5}, (_,j)=>j+" Relevant experience. ".repeat(10)),
    },
  }));
  const body={...batch,total:108,drafts};
  const raw=JSON.stringify(body);
  assert.ok(Buffer.byteLength(raw)>320_000);
  assert.equal(readBatch(raw)?.drafts.length,104);
  assert.equal(readBatch(JSON.stringify({...body, extra:"é".repeat(140000)})),null);
  drafts[0].board.aboutRole="é".repeat(300000);
  assert.equal(readBatch(JSON.stringify(body)),null);
});
