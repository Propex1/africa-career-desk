import { readFileSync } from "node:fs";
import type { Opportunity } from "../../../src/types/index.ts";
import { canonicalJson } from "./revisions.ts";
import { BOARD_SECTIONS, prepareSnapshot, type SourceSnapshot } from "./snapshot.ts";

const fields = ["slug", "employerId", "company", "title", "sourceUrl", "applyUrl", "publishedAt", "deadlineDate",
  "lifecycleStatus", "lifecycleReason", "publicationStatus", "summary", "aboutRole", "responsibilities", "requirements",
  "sourceDescription", "careerClassification", "roleType", "locations"] as const satisfies readonly (keyof Opportunity)[];

/** A read-only review of two pinned catalogue exports. The returned IDs require a source and history check before staging. */
function compareCatalogues(live: SourceSnapshot, preview: SourceSnapshot) {
  for (const source of [live, preview]) {
    if (!/^[a-f\d]{40}$/.test(source.sourceCommit)) throw new Error("Supply a full source commit for each catalogue");
    prepareSnapshot(source);
    for (const section of BOARD_SECTIONS) {
      if (new Set(source.boards[section]).size !== source.boards[section].length) {
        throw new Error(`Repeated opportunity on the ${section} board`);
      }
    }
  }
  const liveRecords = new Map(live.records.map(job => [job.id, job]));
  const previewRecords = new Map(preview.records.map(job => [job.id, job]));
  const boards = Object.fromEntries(BOARD_SECTIONS.map(section => {
    const liveIds = new Set(live.boards[section]);
    const previewIds = new Set(preview.boards[section]);
    const shared = [...liveIds].filter(id => previewIds.has(id));
    const previewOrder = [...previewIds].filter(id => liveIds.has(id));
    return [section, {
      live: liveIds.size, preview: previewIds.size, shared: shared.length,
      liveOnly: [...liveIds].filter(id => !previewIds.has(id)),
      previewOnly: [...previewIds].filter(id => !liveIds.has(id)),
      sharedOrderMatches: shared.every((id, index) => id === previewOrder[index]),
      changes: shared.flatMap(id => {
        const before = liveRecords.get(id)!;
        const after = previewRecords.get(id)!;
        const changed = fields.filter(field => canonicalJson(before[field]) !== canonicalJson(after[field]));
        return changed.length ? [{ id, fields: changed }] : [];
      }),
    }];
  }));
  const aliases = [...new Set([...Object.keys(live.redirects), ...Object.keys(preview.redirects)])].sort();
  return {
    live: { commit: live.sourceCommit, date: live.projectionDate },
    preview: { commit: preview.sourceCommit, date: preview.projectionDate },
    boards,
    redirects: aliases.filter(slug => live.redirects[slug] !== preview.redirects[slug]).map(slug => ({
      from: slug, live: live.redirects[slug] ?? null, preview: preview.redirects[slug] ?? null,
    })),
  };
}

function main() {
  const [livePath, previewPath, ...extra] = process.argv.slice(2);
  if (!livePath || !previewPath || extra.length) {
    throw new Error("Usage: node --import tsx tools/acd/backend/catalogue-review.ts LIVE_EXPORT PREVIEW_EXPORT");
  }
  const [live, preview] = [livePath, previewPath].map(path => JSON.parse(readFileSync(path, "utf8")) as SourceSnapshot);
  console.log(JSON.stringify(compareCatalogues(live, preview), null, 2));
}

main();
