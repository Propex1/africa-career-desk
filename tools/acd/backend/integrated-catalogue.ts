import { JOBS, OPEN_APPLICATIONS, OPPORTUNITIES, PROGRAMMES } from "../../../src/data/opportunities.ts";
import redirects from "../../../src/data/job-slug-redirects.json" with { type: "json" };
import type { Opportunity } from "../../../src/types/index.ts";
import { getApprovedCareerClassification } from "../../../src/lib/career-classification.ts";
import { visibleOnBoard } from "../../../src/lib/job-freshness.ts";
import type { SourceSnapshot } from "./snapshot.ts";

// Preserve reviewed discovery IDs (including candidate bookmarks) and legacy detail routes.
export function integratedCatalogue(previous: readonly Opportunity[], sourceCommit: string, projectionDate: string): SourceSnapshot {
  const records = new Map(previous.map(j => [j.id,j]));
  const legacy = new Map(OPPORTUNITIES.map(j => [j.id,j]));
  const aliases: Record<string,string> = { ...redirects };
  const retained = new Map<string,Opportunity>();
  for (const old of previous) {
    const current = legacy.get(old.id);
    if (current) records.set(old.id,current);
    else if (old.id.startsWith("discovery:") && old.publicationStatus === "live" &&
      old.lifecycleStatus === "active" && visibleOnBoard(old,projectionDate) &&
      getApprovedCareerClassification(old.careerClassification)?.sourceUrl === old.sourceUrl && old.sourceUrl) {
      if (retained.has(old.sourceUrl)) throw Error("Duplicate discovery URL");
      retained.set(old.sourceUrl,old);
    } else if (old.publicationStatus === "live" && visibleOnBoard(old,projectionDate)) {
      throw Error("Resolve unmapped previous role " + old.id);
    }
  }
  const jobs = JOBS.map(job => {
    const same = retained.get(job.sourceUrl);
    if (!same) return job;
    if (same.company !== job.company || same.title !== job.title ||
        JOBS.filter(j => j.sourceUrl === same.sourceUrl).length !== 1) throw Error("Ambiguous employer source");
    aliases[job.slug] = same.slug;
    retained.delete(job.sourceUrl);
    return same;
  });
  jobs.push(...retained.values());
  for (const j of [...jobs,...PROGRAMMES,...OPEN_APPLICATIONS]) records.set(j.id,j);
  return {sourceCommit,projectionDate,records:[...records.values()],redirects:aliases,
    boards:{Jobs:jobs.map(j=>j.id),Programmes:PROGRAMMES.map(j=>j.id),"Open Applications":OPEN_APPLICATIONS.map(j=>j.id)}};
}
