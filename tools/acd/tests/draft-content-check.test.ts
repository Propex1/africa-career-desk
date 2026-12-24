import test from "node:test";
import assert from "node:assert/strict";
import {draftContentCheck} from "../../../src/lib/draft-content-check.ts";
import {jobDescriptionQuality} from "../../../src/lib/job-description-quality.ts";
const draft={title:"Analyst",company:"Example",location:"Dakar",area:"Private Markets",sub:"Infrastructure & Real Assets",
  method:"form" as const,deadline:"",url:"https://example.org/jobs/1",summary:"Analyse infrastructure investments. ".repeat(13)};
test("draft checks use the catalogue rules verbatim, independent of application method",()=>{
  const board={aboutRole:"The team reviews projects in West Africa. ".repeat(8),
    responsibilities:["a","b","c","d","e"],requirements:["a","b","c","d"]};
  const item={...draft,board};
  const result=draftContentCheck(item);
  assert.equal(result.clear,true);
  board.responsibilities.pop();
  const short=draftContentCheck(item);
  assert.equal(short.clear,false);
  assert.deepEqual(short.warnings,jobDescriptionQuality({...draft,...board}).warnings);
});
test("a summary-only draft cannot pass, including malformed legacy bullets",()=>{
  assert.equal(draftContentCheck(draft).clear,false);
  const item={...draft,board:{responsibilities:[null,1," "],requirements:42}};
  assert.deepEqual(draftContentCheck(item).content.responsibilities,[]);
});
