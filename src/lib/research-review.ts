import { CAREER_AREAS } from "../data/career-taxonomy.ts";

export type Draft = {
  // Explicitly reconciled existing role on a multi-vacancy employer page.
  sharedListingWith?: string;
  checkedDay?: string;
  applicationUnavailable?: boolean;
  company: string; title: string; location: string; summary: string; url: string;
  area: string; sub: string; deadline: string; method: "form" | "instructions" | "entry";
};
export type Batch = {
  followUp?: { verification: number; editorial: number; description: number };
  day: string; total: number; existing: number; pending: number; held: number; drafts: Draft[];
};

function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(day).toISOString().startsWith(day);
}

// Candidate-facing URLs only. Reject arbitrary tracking, login and redirect parameters.
export function approvedListing(u: URL) {
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash || u.pathname === "/") return false;
  if (!u.search) return true;
  if (u.origin === "https://equitybank.taleo.net" && u.pathname === "/careersection/ext_new/jobdetail.ftl")
    return /^\?job=[A-Z0-9]{8}&lang=en$/.test(u.search);
  if (u.origin === "https://career2.successfactors.eu" && u.pathname === "/career")
    return /^\?career_job_req_id=[1-9]\d{0,11}&career_ns=job_listing&company=africafina$/.test(u.search);
  // The public PSG vacancy index embeds a single fixed-size report selector.
  if (u.origin === "https://myfocus.psg.co.za" && u.pathname === "/CareerFocus/Vacancy/HRF_VACANCY_REPORT.aspx")
    return /^\?qs=(?:[A-Za-z0-9]|%2B|%2F){64}$/.test(u.search);
  if (u.origin === "https://worldbankgroup.csod.com" && /^\/ux\/ats\/careersite\/1\/home\/requisition\/[1-9]\d{0,10}$/.test(u.pathname))
    return u.search === "?c=worldbankgroup";
  if (u.origin === "https://externalcareers.ninetyone.com" && u.pathname === "/experienced-hires/details.html")
    return /^\?jobId=[1-9]\d{0,9}(&jobTitle=(?:[A-Za-z0-9+._()-]|%20|%2C|%26){1,160})?$/.test(u.search);
  if (u.origin === "https://candidate.hr-manager.net" && u.pathname === "/ApplicationInit.aspx") {
    const p = u.searchParams;
    return p.size === 4 && p.get("cid") === "3045" && /^\?(?:[A-Za-z]+=[0-9]+&){3}[A-Za-z]+=[0-9]+$/.test(u.search)
      && ["DepartmentId","MediaId","ProjectId"].every(k => /^[1-9]\d{0,10}$/.test(p.get(k) ?? ""));
  }
  return false;
}
// Reject the entire snapshot on a mismatch. No fallback to live or account data.
export function readBatch(raw?: string): Batch | null {
  // Allow room for full descriptions while retaining the existing envelope limit.
  if (!raw || raw.length > 600_000) return null;
  const bytes = Buffer.byteLength(raw, "utf8");
  if (bytes > 600_000) return null;
  try {
    const b: Batch = JSON.parse(raw);
    if (!validDay(b.day) || !Array.isArray(b.drafts) ||
        ![b.total,b.existing,b.pending,b.held].every(n => Number.isSafeInteger(n) && n >= 0) ||
        b.total !== b.existing + b.pending + b.held + b.drafts.length) return null;
    if (bytes > 320_000) {
      const drafts = b.drafts.map(d => ({ ...d, board: undefined }));
      if (Buffer.byteLength(JSON.stringify({ ...b, drafts }), "utf8") > 320_000) return null;
    }
    if (b.followUp !== undefined) {
      const { verification, editorial, description } = b.followUp;
      if (![verification,editorial,description].every(n => Number.isSafeInteger(n) && n >= 0) ||
          verification + editorial + description !== b.pending) return null;
    }
    const seen = new Set<string>();
    for (const d of b.drafts) {
      if (![d.company,d.title,d.location,d.summary,d.url].every(v => typeof v === "string" && v.trim()) ||
          !["form","instructions","entry"].includes(d.method) || typeof d.deadline !== "string" ||
          (d.deadline && (!validDay(d.deadline) || d.deadline < b.day))) return null;
      const area = CAREER_AREAS.find(a => a.label === d.area);
      if (!area?.subcategories.some(s => s.label === d.sub)) return null;
      if (d.applicationUnavailable !== undefined && typeof d.applicationUnavailable !== "boolean") return null;
      if (d.checkedDay !== undefined && (typeof d.checkedDay !== "string" ||
          !validDay(d.checkedDay) || d.checkedDay > b.day)) return null;
      const u = new URL(d.url);
      const key = u.origin + u.pathname.replace(/\/$/, "") + u.search;
      if (u.protocol !== "https:" || u.username || u.password || !approvedListing(u) || u.hash ||
          u.pathname === "/" || seen.has(key)) return null;
      seen.add(key);
    }
    return b;
  } catch { return null; }
}
