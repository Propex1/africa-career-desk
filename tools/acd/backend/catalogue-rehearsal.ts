// Private, read-only join. Does not import, select a snapshot, or send alerts.
import { DatabaseSync } from "node:sqlite";
import { realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { JOBS } from "../../../src/data/opportunities.ts";
import { CAREER_AREAS } from "../../../src/data/career-taxonomy.ts";
import { reviewBaseline } from "../../../src/lib/integration-review.ts";
import { classifiedPreviewJobs } from "../../../src/lib/preview-job-visibility.ts";

const [stockFile, auditFile, destination, day] = process.argv.slice(2);
if (!stockFile || !auditFile || !destination || !/^\d{4}-\d{2}-\d{2}$/.test(day ?? "")) {
  throw Error("Expected private stock.sqlite audit.sqlite result.json YYYY-MM-DD");
}
const root = realpathSync(fileURLToPath(new URL("../../../", import.meta.url))) + sep;
if ((realpathSync(dirname(resolve(destination))) + sep).startsWith(root)) throw Error("Keep the output outside the repository");
const stock = new DatabaseSync(stockFile, { readOnly: true });
const audit = new DatabaseSync(auditFile, { readOnly: true });
try {
  const board = reviewBaseline(JOBS, day);
  const hosted = new Set(classifiedPreviewJobs(JOBS, day).map(j => j.id));
  const current = new Map(board.map(job => [job.id, job]));
  const lookup = stock.prepare(`
    SELECT s.url, s.title, r.area, r.sub, r.reason, r.quote
    FROM stock s JOIN comparison_base b USING(id, revision)
    JOIN stock_reviews r USING(id, revision, policy)
    LEFT JOIN publication_holds h ON h.id=s.id
    WHERE s.id=? AND s.revision=? AND s.region='africa' AND r.verdict='yes'
      AND b.verdict='yes' AND h.id IS NULL`);
  const rows = audit.prepare('SELECT * FROM Pruefung258 ORDER BY CAST(Nr AS INTEGER)').all() as Record<string, string>[];
  const seen = new Set<string>();
  const linked = new Set<string>();
  const queue = rows.map(row => {
    const id = String(row.Job_ID);
    if (!row.Job_ID || !row.Revision || seen.has(id)) throw Error("Duplicate or missing research key");
    seen.add(id);
    const evidence = lookup.get(id, row.Revision) as Record<string, string> | undefined;
    const area = CAREER_AREAS.find(a => a.id === evidence?.area);
    const sub = area?.subcategories.find(s => s.id === evidence?.sub);
    const exact = evidence && row.Prueftag === day && evidence.url === row.Original && evidence.title === row.Originaltitel
      && area && sub && row.Bereich === area.label && row.Unterbereich === sub.label;
    const existing = current.get(String(row.ACD1));
    if (existing && exact) linked.add(existing.id);
    // A link or ID from a previous audit is a lead, never permission to replace content.
    const route = !exact ? "recheck-revision" :
      existing ? "retain-existing" :
      row.ACD1 || row.ACD2 ? "reconcile-identity" :
      row.Status === "Duplikat" || row.Status === "Doppelprüfung" ? "hold-duplicate" :
      row.Status === "Frist" ? "hold-deadline" :
      row.Status === "Formular" || row.Status === "Anleitung" ? "prepare-draft" :
      "verify-source";
    return { ...row, route, publishable: false, sendAlerts: false,
      existingSlug: existing?.slug, existingApplyUrl: existing?.applyUrl,
      classification: exact ? { areaId: area.id, subcategoryId: sub.id, status: "proposed",
        reason: evidence.reason, quote: evidence.quote } : null };
  });
  const baseline = board.map(job => ({ ...job, matched: linked.has(job.id), passesPreviewFilter: hosted.has(job.id) }));
  writeFileSync(destination, JSON.stringify({ day, baseline, queue }), { flag: "wx", mode: 0o600 });
  console.log({ baseline: baseline.length, matched: linked.size, eligible: hosted.size,
    routes: Object.fromEntries([...new Set(queue.map(x => x.route))].map(r => [r,queue.filter(x=>x.route===r).length])) });
} finally {
  audit.close();
  stock.close();
}
