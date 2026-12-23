import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { hostedCatalogue } from "@/lib/catalogue-deployment";
import { readBatch } from "@/lib/research-review";
import Drafts from "./drafts";

export const metadata = {title: "Research review", robots: {index:false,follow:false}};

export default async function ResearchReview() {
  await connection();
  if (!hostedCatalogue(process.env) || process.env.NEXT_PUBLIC_ACD_CATALOGUE_ONLY !== "1") notFound();
  const batch = readBatch(process.env.ACD_CATALOGUE_REVIEW_BATCH_V1);
  if (!batch) notFound();
  const today = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Zurich"}).format(new Date());
  return <main className="mx-auto w-full max-w-5xl px-5 py-10 text-[#143b3a]">
    <Link href="/" className="text-sm underline underline-offset-4">← Back to catalogue</Link>
    <h1 className="mt-6 text-3xl font-semibold">Research review</h1>
    <p className="mt-2 text-sm">{batch.total} candidates checked on {batch.day}. Drafts are excluded from the board and alerts.</p>
    <div className="my-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {[[batch.drafts.length,"Editorial drafts"],[batch.existing,"Already listed"],[batch.pending,"Verify source"],[batch.held,"On hold"]].map(([n,label]) =>
        <div key={label} className="rounded-xl bg-[#edf5f2] p-4 text-sm"><strong className="block text-2xl">{n}</strong>{label}</div>)}
    </div>
    <p className="mb-5 text-sm">Categories are proposals. Check the official listing for current availability and full requirements. Holds cover deadlines, duplicates and identity or revision conflicts.</p>
    <Drafts rows={batch.drafts} today={today}/>
  </main>;
}
