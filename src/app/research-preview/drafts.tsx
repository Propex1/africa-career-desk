"use client";
import { draftContentCheck } from "@/lib/draft-content-check";
import { useMemo, useState } from "react";
import type { Draft } from "@/lib/research-review";

export default function Drafts({ rows, today }: {rows: Draft[]; today: string}) {
  const [query, search] = useState("");
  const [area, select] = useState("");
  const [check, setCheck] = useState("");
  const audited = useMemo(() => rows.map(r => ({r, audit: draftContentCheck(r)})), [rows]);
  const passed = audited.filter(row => row.audit.clear).length;
  const filtered = audited.filter(({r,audit}) => (!area || r.area === area) &&
    (!check || (check === "clear" ? audit.clear : !audit.clear)) &&
    [r.company,r.title,r.location,r.area,r.sub].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <section className="mb-5 rounded-xl border border-[#d5e1df] bg-white p-5">
      <h2 className="font-semibold">ACD1 description checks</h2>
      <p className="mt-1 text-sm">{passed} passed · {rows.length - passed} need a closer look</p>
      <p className="mt-2 text-sm text-slate-600">Short adverts may need an exception. Check the employer’s requirements and application route before approval.</p>
    </section>
    <div className="grid gap-3 sm:grid-cols-3">
      <input type="search" aria-label="Search drafts" placeholder="Search by role, employer or location"
        value={query} onChange={e=>search(e.target.value)} className="min-w-0 rounded-lg border p-3"/>
      <select aria-label="Filter drafts by career area" value={area} onChange={e=>select(e.target.value)} className="min-w-0 rounded-lg border p-3">
        <option value="">All career areas</option>
        {[...new Set(rows.map(r=>r.area))].sort().map(a=><option key={a}>{a}</option>)}
      </select>
      <select aria-label="Filter by description check" value={check} onChange={e=>setCheck(e.target.value)} className="min-w-0 rounded-lg border p-3">
        <option value="">All descriptions</option>
        <option value="review">Needs review ({rows.length - passed})</option>
        <option value="clear">Passed checks ({passed})</option>
      </select>
    </div>
    <p aria-live="polite" className="my-4 text-sm">{filtered.length} of {rows.length} drafts</p>
    {filtered.map(({r,audit})=><article key={r.url} className="mb-4 rounded-xl border border-[#d5e1df] bg-white p-5">
      <p className="text-sm">{r.company} · {r.location}</p>
      <h2 className="my-1 text-xl font-semibold">{r.title}</h2>
      <p className="text-sm text-[#22675d]">{r.area} / {r.sub}</p>
      <p className="my-4 max-w-prose">{r.summary}</p>
      <details className="mb-4 rounded-lg bg-slate-50 p-3 text-sm">
        <summary className="cursor-pointer font-semibold">{audit.clear ? "Description checks passed" : "Description needs review"} · View details</summary>
        {!audit.clear && <ul className="mt-3 list-disc space-y-1 pl-5 text-amber-900">
          {[...audit.errors,...audit.warnings].map(issue=><li key={issue}>{issue}</li>)}
        </ul>}
        {audit.content.aboutRole && <><h3 className="mt-4 font-semibold">About the role</h3><p>{audit.content.aboutRole}</p></>}
        {(["responsibilities","requirements"] as const).map(field => audit.content[field].length > 0 &&
          <section key={field} className="mt-4"><h3 className="font-semibold">Key {field}</h3>
            <ul className="list-disc space-y-1 pl-5">{audit.content[field].map((line,i)=><li key={i}>{line}</li>)}</ul>
          </section>)}
      </details>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span>{r.applicationUnavailable ? "Application link unavailable" : r.method === "form" ? "Application form" : r.method === "entry" ? "Apply link or button · form unconfirmed" : "Application instructions"} · {r.deadline ?
          <strong>{r.deadline < today ? "Deadline passed" : "Deadline"} {r.deadline}</strong> : "Deadline unconfirmed"}</span>
        <a className="font-semibold underline underline-offset-4" target="_blank" rel="noopener noreferrer" href={r.url}>{r.applicationUnavailable ? "Recheck source" : "Official listing"} ↗</a>
      </div>
    </article>)}
  </>;
}
