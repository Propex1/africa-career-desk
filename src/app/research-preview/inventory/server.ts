import "server-only";
import type { Pool } from "pg";
import { previewBaseInventory } from "@/lib/preview-candidate-session";
import { readBatch } from "@/lib/research-review";
import { reviewerBoard } from "@/lib/reviewer-board";
import { inventory, type State } from "./model";

export async function loadInventory(subject:string,pool:Pool) {
  const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Zurich"}).format(new Date());
  const [{base},{rows}]=await Promise.all([
    previewBaseInventory(day),
    pool.query<{state:State;batch:unknown}>(
      "SELECT acd.owner_review_list($1) AS state, acd.preview_research_batch($1) AS batch",[subject]),
  ]);
  const raw=JSON.stringify(rows[0]?.batch);
  if(!rows[0]?.state?.queue || !readBatch(raw)) throw Error("Review inventory unavailable");
  return inventory(reviewerBoard(base,raw,day),rows[0].state);
}
