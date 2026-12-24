import { previewReviewerRequest } from "@/lib/preview-candidate-session";
import { isOwnerReviewDeployment } from "../../../tools/acd/backend/preview-postgres-config";
import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { hostedCatalogue } from "@/lib/catalogue-deployment";
import { readBatch } from "@/lib/research-review";
import Drafts from "./drafts";

export const metadata = {title: "Research review", robots: {index:false,follow:false}};

export default async function ResearchReview() {
  await connection();
  let batch;
  if (isOwnerReviewDeployment(process.env)) {
    const review = await previewReviewerRequest("GET", async (subject,pool) => {
      const { rows } = await pool.query("SELECT acd.preview_research_batch($1) AS batch",[subject]);
      return readBatch(JSON.stringify(rows[0]?.batch));
    },true);
    if (review.state === "guest") return <section className="mx-auto max-w-xl p-10">
      <h1 className="text-2xl font-semibold">Research review</h1>
      <Link className="underline" href="/account/start/?next=editorial">Log in to the editorial workspace</Link>
    </section>;
    if (review.state !== "reviewer") notFound();
    batch = review.data;
  } else {
    if (!hostedCatalogue(process.env) || process.env.NEXT_PUBLIC_ACD_CATALOGUE_ONLY !== "1") notFound();
    batch = readBatch(process.env.ACD_CATALOGUE_REVIEW_BATCH_V1);
  }
  if (!batch) notFound();
  const today = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Zurich"}).format(new Date());
  return <main className="mx-auto w-full max-w-5xl px-5 py-10 text-[#143b3a]">
    <Link href="/" className="text-sm underline underline-offset-4">← Back to catalogue</Link>
    <h1 className="mt-6 text-3xl font-semibold">Research review</h1>
    <p className="mt-2 text-sm">Review updated {batch.day} · {batch.total} candidates in this group. Drafts are excluded from public listings and alerts.</p>
    {isOwnerReviewDeployment(process.env) && <Link className="my-4 inline-flex rounded-xl bg-[#14532d] px-5 py-3 font-semibold text-white" href="/research-preview/inventory/">Review all jobs and outstanding candidates →</Link>}
    <div className="my-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {[[batch.drafts.length,"Editorial drafts"],[batch.existing,"Already listed"],[batch.pending,"Pending review"],[batch.held,"On hold"]].map(([n,label]) =>
        <div key={label} className="rounded-xl bg-[#edf5f2] p-4 text-sm"><strong className="block text-2xl">{n}</strong>{label}</div>)}
    </div>
    {batch.followUp && <section className="mb-5 rounded-xl border border-teal-900/15 px-4 py-3">
      <h2 className="font-semibold">What still needs review</h2>
      <p className="mt-1 text-sm">{batch.followUp.verification} need source or application checks · {batch.followUp.editorial} need editorial review · {batch.followUp.description} need job descriptions</p>
    </section>}
    <p className="mb-5 text-sm">Categories are proposals. Check the official listing for current availability and full requirements. Holds cover closures, deadlines, duplicates and identity or revision conflicts.</p>
    {isOwnerReviewDeployment(process.env) && <Link href="/?view=drafts" className="mb-5 inline-flex rounded-lg bg-teal-900 px-4 py-3 font-semibold text-white">View eligible drafts on the jobs board →</Link>}
    <Drafts rows={batch.drafts} today={today}/>
  </main>;
}
