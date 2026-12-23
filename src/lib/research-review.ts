import { CAREER_AREAS } from "../data/career-taxonomy.ts";

export type Draft = {
  // Explicitly reconciled existing role on a multi-vacancy employer page.
  sharedListingWith?: string;
  company: string; title: string; location: string; summary: string; url: string;
  area: string; sub: string; deadline: string; method: "form" | "instructions" | "entry";
};
export type Batch = {
  day: string; total: number; existing: number; pending: number; held: number; drafts: Draft[];
};

function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(day).toISOString().startsWith(day);
}

// Reject the entire snapshot on a mismatch. No fallback to live or account data.
export function readBatch(raw?: string): Batch | null {
  // The private database includes structured details for the whole reviewer board.
  if (!raw || raw.length > 320_000 || Buffer.byteLength(raw, "utf8") > 320_000) return null;
  try {
    const b: Batch = JSON.parse(raw);
    if (!validDay(b.day) || !Array.isArray(b.drafts) ||
        ![b.total,b.existing,b.pending,b.held].every(n => Number.isSafeInteger(n) && n >= 0) ||
        b.total !== b.existing + b.pending + b.held + b.drafts.length) return null;
    const seen = new Set<string>();
    for (const d of b.drafts) {
      if (![d.company,d.title,d.location,d.summary,d.url].every(v => typeof v === "string" && v.trim()) ||
          !["form","instructions","entry"].includes(d.method) || typeof d.deadline !== "string" ||
          (d.deadline && (!validDay(d.deadline) || d.deadline < b.day))) return null;
      const area = CAREER_AREAS.find(a => a.label === d.area);
      if (!area?.subcategories.some(s => s.label === d.sub)) return null;
      const u = new URL(d.url);
      const key = u.origin + u.pathname.replace(/\/$/, "");
      if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash ||
          u.pathname === "/" || seen.has(key)) return null;
      seen.add(key);
    }
    return b;
  } catch { return null; }
}
