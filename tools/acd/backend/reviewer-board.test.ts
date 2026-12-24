import test from "node:test";
import assert from "node:assert/strict";
import { reviewerBoard } from "../../../src/lib/reviewer-board.ts";

const day = "2026-12-23";
const draft = {
  title: "Analyst", company: "Example", location: "Africa", summary: "Review investments.",
  area: "Private Markets", sub: "Private Equity & Growth", deadline: day,
  method: "form", url: "https://example.org/jobs/42",
  board: { locations: [], jobFunction: "Investment", responsibilities: ["Model returns."],
    requirements: ["Finance degree."], notes: "Apply online." },
};
function raw(d = draft) {
  return JSON.stringify({day, total: 1, existing: 0, pending: 0, held: 0, drafts: [d]});
}
test("review is additive and does not grant approval or invent a location", () => {
  const [job] = reviewerBoard([], raw(), day);
  assert.match(job.slug, /^review-/);
  assert.equal(job.careerClassification?.status, "proposed");
  assert.equal(job.applyUrl, draft.url);
  assert.equal(job.country, undefined);
  const base = [job];
  assert.deepEqual(reviewerBoard(base, raw({...draft, title: "Renamed"}), day), base);
  assert.deepEqual(reviewerBoard(base, raw({...draft, url: draft.url+"2"}), day), base);
  assert.equal(base.length, 1);
});
test("reject invalid, incomplete, expired and future review entries", () => {
  for (const input of ["{}", raw({...draft, sub: "Other"}), raw({...draft, url: "http://example.org/jobs/42"}),
    raw({...draft, board: {...draft.board, requirements: []}})]) {
    assert.deepEqual(reviewerBoard([], input, day), []);
  }
  for (const date of ["2026-12-22", "2026-12-24"]) assert.deepEqual(reviewerBoard([], raw(), date), []);
});

test("a shared employer page needs an explicit match to a different existing role", () => {
  const [sample] = reviewerBoard([], raw(), day);
  const base = [{ ...sample, id: "existing", slug: "existing" }];
  const second = { ...draft, method: "instructions", title: "Director", sharedListingWith: "existing" };
  const project = (changes: object) =>
    reviewerBoard(base, JSON.stringify({ ...JSON.parse(raw()), drafts: [{ ...second, ...changes }] }), day);
  assert.equal(project({}).length, 2);
  for (const changes of [{ sharedListingWith: "other" }, { company: "Other" }, { method: "entry" },
    { title: " ANALYST ", location: "Elsewhere" }]) {
    assert.deepEqual(project(changes), base);
  }
});

test("carrying a draft forward does not change its last verification day",()=>{
  const b=JSON.parse(raw());
  b.drafts[0].checkedDay="2026-12-22";
  assert.equal(reviewerBoard([],JSON.stringify(b),day)[0].lastChecked,"2026-12-22");
  b.drafts[0].checkedDay="2026-12-24";
  assert.equal(reviewerBoard([],JSON.stringify(b),day).length,0);
});

import {prepareReview} from "./research-handoff.ts";
test("a verified private review appends once and preserves prior evidence dates",()=>{
  const now=Date.parse(day+"T12:00:00Z");
  const parent={...JSON.parse(raw({...draft,url:draft.url+"0",title:"Associate"})),total:2,pending:1,day:"2026-12-22"};
  const item={id:"a".repeat(64),revision:"b".repeat(64),checked:now-1,due:now+1000,
    draft:{...draft,method:"entry" as const,checkedDay:day}};
  const packet={selected:1,waiting:{},ready:[item]};
  const p=prepareReview(parent,[],packet,now);
  assert.equal(p.batch.pending,0);
  assert.equal(p.batch.drafts[0].checkedDay,"2026-12-22");
  assert.equal(p.batch.drafts.length,2);
  assert.equal(prepareReview(p.batch,[],packet,now).added.length,0);
  assert.throws(()=>prepareReview(parent,[],packet,now+1000));
  assert.throws(()=>prepareReview(parent,[],{...packet,selected:2}));
  assert.throws(()=>prepareReview(parent,[],{...packet,ready:[{...item,draft:{...item.draft,title:"Associate"}}]},now));
});

test("held vacancies and the follow-up breakdown reconcile without an additional draft",()=>{
  const parent={...JSON.parse(raw()),total:5,pending:4};
  const packet={selected:4,ready:[],waiting:{["a".repeat(64)]:"held",["b".repeat(64)]:"editorial-review",
    ["c".repeat(64)]:"recover_description",["d".repeat(64)]:"HTTP 429"}};
  const b=prepareReview(parent,[],packet,Date.parse(day+"T12:00:00Z")).batch;
  assert.equal(b.held,1);
  assert.equal(b.pending,3);
  assert.deepEqual(b.followUp,{editorial:1,description:1,verification:1});
  assert.equal(prepareReview(b,[],packet,Date.parse(day+"T12:00:00Z")).batch,b);
});

test("fresh discoveries append once without consuming the existing follow-up queue",()=>{
  const parent={...JSON.parse(raw()),pending:4,total:5,followUp:{editorial:1,description:1,verification:2}};
  const now=Date.parse(day+"T12:00:00Z");
  const item={id:"c".repeat(64),revision:"b".repeat(64),checked:now-1,due:now+5000,
    draft:{...draft,title:"Associate",url:draft.url+"1",method:"entry" as const,checkedDay:day}};
  const packet={mode:"discovery" as const,selected:1,ready:[item],waiting:{}};
  const plan=prepareReview(parent,[],packet,now);
  assert.equal(plan.batch.total,6);
  assert.equal(plan.batch.pending,4);
  assert.deepEqual(plan.batch.followUp,parent.followUp);
  assert.equal(plan.batch.drafts.length,2);
  const again=prepareReview(plan.batch,[],packet,now);
  assert.deepEqual(again.known,[item.id]);
  assert.equal(again.batch,plan.batch);
  assert.throws(()=>prepareReview(parent,[],packet,now+6000));
  const conflict={...item,id:"d".repeat(64),draft:{...item.draft,title:"Director",url:draft.url}};
  const mixed=prepareReview(parent,[],{...packet,selected:2,ready:[conflict,item]},now);
  assert.deepEqual(mixed.deferred,[conflict.id]);assert.deepEqual(mixed.added,[item.id]);
});

test("preview cards reuse the employer logo and retain detailed copy without changing matching", () => {
  const board = { ...draft.board, experienceDisplay:"4–6 years", aboutRole:"Reports to the finance director." };
  const item = { ...draft, company:"CFG Bank / CFG Finance", board };
  const [job] = reviewerBoard([], raw(item), day);
  assert.equal(job.logoUrl, "/logos/cfg-bank.webp");
  assert.equal(job.experienceDisplay, board.experienceDisplay);
  assert.equal(job.experienceBucket, undefined);
  assert.equal(job.aboutRole, board.aboutRole);
  assert.deepEqual(job.requirements, board.requirements);
  assert.deepEqual(job.responsibilities, board.responsibilities);
  assert.equal(job.applicationNotes, board.notes);
  assert.equal(reviewerBoard([], raw({...item, company:"CFG Bank of Example"}), day)[0].logoUrl, undefined);
});

test("inactive sources stay identifiable for review without an active application", () => {
  const item = { ...draft, company:"CIC Insurance Group", applicationUnavailable:true };
  const [job] = reviewerBoard([], raw(item), day);
  assert.equal(job.lifecycleStatus, "needs_verification");
  assert.equal(job.sourceUrl, draft.url);
  assert.equal(job.logoUrl, "/logos/cic-group.webp");
  assert.equal(job.slug, reviewerBoard([], raw(), day)[0].slug);
  const invalid = {...item, applicationUnavailable:"true"};
  assert.deepEqual(reviewerBoard([],raw(invalid),day),[]);
});

test("a blocked recheck preserves the dated advert and link without claiming fresh verification", () => {
  const record = {...draft, checkedDay:"2026-12-22", board:{...draft.board, recheck:true}};
  const [job] = reviewerBoard([],raw(record),day);
  assert.equal(job.lifecycleStatus,"needs_verification");
  assert.equal(job.sourceRecheck,true);
  assert.equal(job.lastChecked,"2026-12-22");
  assert.equal(job.applyUrl,draft.url);
  const unavailable = {...record, applicationUnavailable:true};
  const [offline] = reviewerBoard([],raw(unavailable),day);
  assert.equal(offline.sourceRecheck,undefined);
});
