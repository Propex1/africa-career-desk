"use client";
import Link from "next/link";
import { useState } from "react";
import LogoContainer from "@/components/LogoContainer";
import type { Row, Verdict } from "./model";
import { saveReview } from "./save";

const actions: [Verdict,string][]=[["Approved","Approve"],["Rejected","Reject"],["Expired","Expired"],["Later","Review later"]];
const filters=["All","Evidence queue","Fit proposed","Fit undecided","Preview draft","ACD1"];
const statuses=["Pending","Approved","Rejected","Expired","Later","Any"];
const inGroup=(j:Row,g:string)=> g==="All" || (g==="Evidence queue"?j.id.startsWith("stock:"):j.group===g);
const control="rounded-lg border border-[#cedbd5] bg-white px-3 py-2 text-sm";
function External({url,label}:{url?:string;label:string}){
  if(!url || !/^https?:\/\//i.test(url)) return null;
  return <a href={url} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#14532d] underline underline-offset-4">{label} ↗</a>;
}
function Description({job:j}:{job:Row}){
  return <div className="space-y-5 text-[15px] leading-7 text-[#334b50] [&_h3]:mb-1 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-[#102c40]">
    {j.summary && <section><h3>Summary</h3>{j.summary}</section>}
    {j.about && <section><h3>About the role</h3>{j.about}</section>}
    {([["Key responsibilities",j.responsibilities],["Key requirements",j.requirements],["Preferred",j.nice]] as const).map(([h,lines])=>
      lines?.length?<section key={h}><h3>{h}</h3><ul className="list-disc space-y-2 pl-5">{lines.map((s,i)=><li key={i}>{s}</li>)}</ul></section>:null)}
    {j.notes && <section><h3>Application notes</h3>{j.notes}</section>}
    {j.archive && <section><h3>Archived employer text</h3><p className="mb-3 text-sm">May be partial or out of date. Check the original before deciding.</p><p className="whitespace-pre-line">{j.archive}</p></section>}
    {!j.summary && !j.archive && <p>No reliable job description on file. Open the source to check the role or choose Review later.</p>}
  </div>;
}
export default function Inventory({initial}:{initial:Row[]}){
  const [rows,setRows]=useState(initial);
  const [group,setGroup]=useState("All");
  const [status,setStatus]=useState("Pending");
  const [query,setQuery]=useState("");
  const [id,select]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,report]=useState("");
  const subset=rows.filter(j=>inGroup(j,group)&&[j.company,j.title,j.location,j.area,j.sub,j.source].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const filtered=subset.filter(j=>status==="Any" || j.decision===status);
  const index=Math.max(0,filtered.findIndex(j=>j.id===id));
  const job=filtered[index];
  const done=rows.filter(j=>!["Pending","Later"].includes(j.decision)).length;
  function go(next:string){
    select(next);
    window.scrollTo(0,0);
  }
  async function decide(d:Verdict){
    if(busy || !job) return;
    setBusy(true);report("Saving…");
    try {
      const result=await saveReview(job.id,job.revision,job.version,d);
      if(result!=="saved"){
        report(result==="conflict"?"Record changed. Reload before deciding.":"Could not save. Sign in again and reload.");
        return;
      }
      setRows(list=>list.map(i=>i.id===job.id?{...i,version:i.version+1,decision:d,previous:undefined}:i));
      report("Saved · "+job.company+" · "+job.title+" · "+d);
      go(filtered[index+1]?.id || filtered[0]?.id || "");
    }catch{report("Save unconfirmed. Reload to check your decision.");}
    finally{setBusy(false);}
  }
  return <main className="mx-auto max-w-5xl px-4 py-6 text-[#102c40] md:py-10">
    <Link href="/research-preview/" className="text-sm underline">← Editorial workspace</Link>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-3xl font-semibold">Job inventory</h1>
      <span className="text-sm font-medium">{done} of {rows.length} decided · {rows.filter(i=>i.decision==="Later").length} for later</span>
    </div>
    <p className="my-2 text-sm">Private review only. Decisions save automatically. Nothing is published, removed or sent to subscribers.</p>
    <progress className="h-2 w-full accent-[#125534]" value={done} max={rows.length||1}/>
    <fieldset disabled={busy} className="my-4 grid min-w-0 gap-2 md:grid-cols-[1fr_1fr_1.5fr]">
      <select aria-label="Group" className={control} value={group} onChange={e=>{setGroup(e.target.value);select("");}}>
        {filters.map(g=><option key={g} value={g}>{g} ({rows.filter(j=>inGroup(j,g)).length})</option>)}
      </select>
      <select aria-label="Decision" className={control} value={status} onChange={e=>{setStatus(e.target.value);select("");}}>
        {statuses.map(s=><option key={s} value={s}>{s} ({subset.filter(i=>s==="Any"||i.decision===s).length})</option>)}
      </select>
      <input type="search" aria-label="Search jobs" className={control+" min-w-0"} placeholder="Search employer, role or location" value={query} onChange={e=>{setQuery(e.target.value);select("");}}/>
      {job && <div className="flex min-w-0 gap-2 md:col-span-3">
        <button className={control} disabled={index===0} onClick={()=>go(filtered[index-1].id)}>Previous</button>
        <select className={control+" min-w-0 flex-1 truncate"} aria-label="Vacancy" value={job.id} onChange={e=>go(e.target.value)}>
          {filtered.map((j,i)=><option key={j.id} value={j.id}>{i+1}/{filtered.length} · {j.company} · {j.title} · {j.location}</option>)}
        </select>
        <button className={control} disabled={index+1===filtered.length} onClick={()=>go(filtered[index+1].id)}>Next</button>
      </div>}
    </fieldset>
    <p role="status" className="my-2 text-sm font-semibold text-teal-900">{message}</p>
    {!job ? <p className="rounded-xl bg-white p-6">No jobs in this selection. Change the filters to review other decisions.</p> :
    <article className="rounded-2xl border border-[#dde4df] bg-white p-4 [overflow-wrap:anywhere] md:p-7">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <LogoContainer company={job.company} initials={job.company.split(/\s+/).slice(0,2).map(w=>w[0]).join("")} logoUrl={job.logo} size="sm"/>
        <div className="min-w-0 flex-1"><p className="text-xs font-semibold uppercase tracking-wide text-teal-800">{job.group} · {job.decision}</p>
          <h2 className="my-1 text-2xl font-semibold">{job.title}</h2><p>{job.company} · {job.location||"Location unknown"}</p></div>
      </div>
      <dl className="grid gap-3 border-y border-slate-200 py-4 text-sm sm:grid-cols-2 md:grid-cols-4">
        {[["Career area",job.area],["Subcategory",job.sub],["Deadline",job.deadline||"Not stated"],["Last checked",job.checked||"Unknown"]].map(([k,v])=>
          <div key={k}><dt className="mb-1 text-slate-500">{k}</dt><dd className="font-semibold">{v||"Unclassified"}</dd></div>)}
      </dl>
      {job.experience && <p className="mt-3 text-sm">Experience · {job.experience}</p>}
      <div className="my-4 space-y-1 rounded-xl bg-[#f7f5ea] p-4 text-sm leading-6">
        {job.previous && <strong>Changed since your last decision ({job.previous}). Review again.</strong>}
        <p>{job.reason}</p>{job.evidence && <p>{job.evidence}</p>}
        {!job.application && <p>Application link unconfirmed.</p>}
      </div>
      <div className="mb-6 flex flex-wrap gap-4 text-sm">
        <External url={job.source} label={job.source===job.application?"Source and application":"Original source"}/>
        {job.source!==job.application && <External url={job.application} label="Application"/>}
        <External url={job.extra} label="Additional evidence"/>
        {job.slug && <Link target="_blank" href={"/jobs/"+job.slug+"/"} className="underline">View job page ↗</Link>}
      </div>
      <Description job={job}/>
      <fieldset disabled={busy} className="sticky bottom-0 mt-6 grid grid-cols-2 gap-2 border-t border-slate-200 bg-white py-3 sm:grid-cols-4">
        {actions.map(([d,label])=><button key={d} disabled={job.decision===d} onClick={()=>decide(d)}
          className={control+" font-semibold hover:brightness-95 disabled:opacity-50 "+(d==="Approved"?"!bg-[#14532d] text-white":d==="Rejected"?"text-red-800":"")}>{label}</button>)}
      </fieldset>
    </article>}
  </main>;
}
