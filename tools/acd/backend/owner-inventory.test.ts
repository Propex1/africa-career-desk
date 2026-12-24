import assert from "node:assert/strict";
import { test } from "node:test";
import { JOBS } from "../../../src/data/opportunities.ts";
import { inventory, type Item } from "../../../src/app/research-preview/inventory/model.ts";

const item:Item={id:"stock:"+"a".repeat(64),company:"Example",title:"Analyst",
  group:"Fit undecided",source:"https://example.invalid/vacancy",location:"Africa",
  area:"",sub:"",reason:"Availability unknown",checked:"2026-12-24",deadline:""};

test("private candidates stay distinct from board jobs and have no inferred application link",()=>{
  const jobs=JOBS.slice(0,1);
  const result=inventory(jobs,{queue:[item],history:{}});
  assert.equal(result.length,2);
  assert.equal(jobs.length,1);
  assert.equal(result[0].application,undefined);
  assert.equal(result[0].decision,"Pending");
  assert.equal(result[1].id,"board:"+jobs[0].id);
  assert.throws(()=>inventory(jobs,{queue:[item,item],history:{}}),/Duplicate/);
});

test("decisions survive polling but a changed role returns to review with prior version preserved",()=>{
  const [row]=inventory([],{queue:[item],history:{}});
  const history={[item.id]:{decision:"Approved" as const,version:2,revision:row.revision,saved:"2026-12-24"}};
  const [same]=inventory([],{queue:[{...item,checked:"2026-12-25"}],history});
  assert.equal(same.decision,"Approved");
  for(const change of [{source:item.source+"/2"},{title:"Partner"},{archive:"New evidence"}]){
    const [updated]=inventory([],{queue:[{...item,...change}],history});
    assert.equal(updated.decision,"Pending");
    assert.equal(updated.previous,"Approved");
    assert.equal(updated.version,2);
  }
});
