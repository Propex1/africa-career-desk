// Project only employer facts and reviewed summaries out of a private rehearsal.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readBatch, type Batch } from "../../../src/lib/research-review.ts";
import { CAREER_AREAS } from "../../../src/data/career-taxonomy.ts";

const [input, notes, output] = process.argv.slice(2);
if (!output) throw Error("Expected rehearsal.json summaries-by-detail-url.json private-output.json");
const root = realpathSync(fileURLToPath(new URL("../../../", import.meta.url))) + sep;
if ((realpathSync(dirname(resolve(output))) + sep).startsWith(root)) throw Error("Use private storage");
const { day, queue } = JSON.parse(readFileSync(input,"utf8"));
const summaries = JSON.parse(readFileSync(notes,"utf8"));
const batch: Batch = { day, total: queue.length, existing: 0, pending: 0, held: 0, drafts: [] };
for (const row of queue) {
  switch (row.route) {
    case "retain-existing": batch.existing++; continue;
    case "verify-source": batch.pending++; continue;
    case "hold-duplicate": case "reconcile-identity": case "hold-deadline": case "recheck-revision":
      batch.held++; continue;
    case "prepare-draft": break;
    default: throw Error("Unrecognised route");
  }
  const area = CAREER_AREAS.find(a => a.id === row.classification?.areaId);
  const sub = area?.subcategories.find(s => s.id === row.classification?.subcategoryId);
  if (row.Prueftag !== day || row.publishable !== false || row.sendAlerts !== false ||
      row.ACD1 || row.ACD2 || row.Doppelung || row.Freigabe !== "Nein" ||
      row.classification.status !== "proposed" || area?.label !== row.Bereich || sub?.label !== row.Unterbereich ||
      !["Formular","Anleitung"].includes(row.Status)) throw Error("Recheck draft evidence " + row.Nr);
  const deadline = row.Frist.replace(/^(\w+) (\d+)(?:st|nd|rd|th), (\d{4})$/, (_: string,m: string,d: string,y: string) =>
    new Date(m+" "+d+", "+y+" UTC").toISOString().slice(0,10));
  batch.drafts.push({ company: row.Firma, title: row.Titel, url: row.Detail, deadline,
    location: row.Ort === "Afrika · Land im Arbeitsort nicht belegt" ? "Africa · Country unconfirmed" : row.Ort,
    summary: summaries[row.Detail], area: row.Bereich, sub: row.Unterbereich,
    method: row.Status === "Formular" ? "form" : "instructions" });
}
const data = JSON.stringify(batch);
if (!readBatch(data) || Buffer.byteLength(data) > 40000) throw Error("Invalid or oversized batch");
writeFileSync(output,data,{flag:"wx",mode:0o600});
