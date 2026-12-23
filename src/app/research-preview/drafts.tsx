"use client";
import { useState } from "react";
import type { Draft } from "@/lib/research-review";

export default function Drafts({ rows, today }: {rows: Draft[]; today: string}) {
  const [query, search] = useState("");
  const [area, select] = useState("");
  const filtered = rows.filter(r => (!area || r.area === area) &&
    [r.company,r.title,r.location,r.area,r.sub].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="grid gap-3 sm:grid-cols-2">
      <input type="search" aria-label="Search drafts" placeholder="Search by role, employer or location"
        value={query} onChange={e=>search(e.target.value)} className="min-w-0 rounded-lg border p-3"/>
      <select aria-label="Filter drafts by career area" value={area} onChange={e=>select(e.target.value)} className="min-w-0 rounded-lg border p-3">
        <option value="">All career areas</option>
        {[...new Set(rows.map(r=>r.area))].sort().map(a=><option key={a}>{a}</option>)}
      </select>
    </div>
    <p aria-live="polite" className="my-4 text-sm">{filtered.length} of {rows.length} drafts</p>
    {filtered.map(r=><article key={r.url} className="mb-4 rounded-xl border border-[#d5e1df] bg-white p-5">
      <p className="text-sm">{r.company} · {r.location}</p>
      <h2 className="my-1 text-xl font-semibold">{r.title}</h2>
      <p className="text-sm text-[#22675d]">{r.area} / {r.sub}</p>
      <p className="my-4 max-w-prose">{r.summary}</p>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span>{r.method === "form" ? "Application form" : r.method === "entry" ? "Apply link or button · form unconfirmed" : "Application instructions"} · {r.deadline ?
          <strong>{r.deadline < today ? "Deadline passed" : "Deadline"} {r.deadline}</strong> : "Deadline unconfirmed"}</span>
        <a className="font-semibold underline underline-offset-4" target="_blank" rel="noopener noreferrer" href={r.url}>Official listing ↗</a>
      </div>
    </article>)}
  </>;
}
