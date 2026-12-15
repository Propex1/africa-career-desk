import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { recordDiscovery, type DiscoveryInput } from "./discovery.ts";
import { jsonHash } from "./revisions.ts";

const regions = new Intl.DisplayNames(["en"], { type: "region" });
const countryNames = Array.from({ length: 26 ** 2 }, (_, i) =>
  String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26))
  .flatMap(code => {
    const name = regions.of(code);
    return name && name !== code && !/^Unknown Region$/.test(name) ? [name] : [];
  }).concat(["The Gambia", "Ivory Coast", "DR Congo", "Congo", "Cape Verde", "Swaziland"])
  .sort((a, b) => b.length - a.length);
const countryList = countryNames.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const base = new RegExp(`\\b(?:this role is based in|this position is based in|the role is based in|the position is based in|candidates will join our team in)\\s+(${countryList})(?=\\s*[(.;]|$)`, "giu");

/** Derive only an explicit, unambiguous job base anchored in the official description. */
export function sourceJobBase(description: string | undefined) {
  if (!description) return undefined;
  const matches = [...description.matchAll(base)];
  const countries = new Set(matches.map(match => match[1].toLowerCase()));
  if (countries.size !== 1) return undefined;
  return { country: matches[0][1], excerpt: matches[0][0] };
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

interface RegressionGeographyRow {
  case_id: string;
  observed_revision: string;
  current_revision: string;
  previous_revision: string;
  source_id: string;
  source_key: string;
  original_location?: string;
  content_hash: string;
  receipt_source: string;
  receipt_apply: string;
  payload: Pick<DiscoveryInput, "country" | "locationDisplay" | "applyUrl" | "deadlineDate" | "availability" | "investmentLegalReview" | "provenance"> & {
    classificationInput: Pick<DiscoveryInput, "title" | "company" | "sourceUrl" | "evidence">;
  };
}

/** Append only deterministic geography revisions to the verified 13 December capture chain. */
export async function bindRegressionGeography(pool: Pool) {
  const { rows } = await pool.query<RegressionGeographyRow>(`
    SELECT i.case_id,i.revision_id AS observed_revision,r.id AS current_revision,r.previous_revision,d.source_id,d.source_key,
      original.payload->>'locationDisplay' AS original_location,i.source_review->>'contentHash' AS content_hash,
      i.source_review->>'sourceUrl' AS receipt_source,i.source_review->>'verifiedApplyUrl' AS receipt_apply,r.payload
    FROM acd.daily_shadow_items i JOIN acd.daily_shadow_runs run ON run.day=i.day AND run.cycle_id=i.cycle_id
    JOIN acd.editorial_discoveries d ON d.id=i.discovery_id
    JOIN acd.editorial_discovery_revisions r ON r.id=d.current_revision
    JOIN acd.editorial_discovery_revisions original ON original.id=i.revision_id
    WHERE i.day='2026-12-13' AND i.cycle_id='legacy' AND run.state='complete'
      AND i.source_review->>'identity'='confirmed' AND i.source_review->>'availability'='active'
      AND coalesce(r.payload->>'country','')='' AND coalesce(r.payload->>'locationDisplay','')=''
    ORDER BY i.case_id`);
  const repairs = rows.flatMap(row => {
    const { classificationInput, provenance, country, locationDisplay, applyUrl, deadlineDate, availability, investmentLegalReview } = row.payload;
    const { title, sourceUrl } = classificationInput;
    const geo = sourceJobBase(provenance?.description);
    if (!geo) return [];
    if (!provenance || !applyUrl?.startsWith("https://") || country || locationDisplay ||
        row.previous_revision !== row.observed_revision || sourceUrl !== row.receipt_source || applyUrl !== row.receipt_apply ||
        hash([title, row.original_location, provenance.description].filter(Boolean).join("\n\n")) !== row.content_hash) {
      throw new Error("The explicit job base does not bind to the verified official capture");
    }
    const location = { ...geo, contentHash: row.content_hash };
    const input: DiscoveryInput = { ...classificationInput, country: geo.country, locationDisplay: geo.country,
      sourceId: row.source_id, sourceKey: row.source_key, previousRevisionId: row.current_revision,
      captureKey: jsonHash(["hosted-geography/1", row.current_revision, location]), applyUrl, deadlineDate, availability,
      investmentLegalReview, provenance: { ...provenance, locationVerification: location } };
    return [input];
  });
  for (const input of repairs) await recordDiscovery(pool, input);
  return repairs.length;
}
