import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { previewReviewerRequest } from "@/lib/preview-candidate-session";
import { classifiedPreviewEnabled } from "@/lib/preview-job-visibility";
import Inventory from "./Inventory";
import { loadInventory } from "./server";

export const metadata={title:"Job inventory review",robots:{index:false,follow:false}};
export default async function Page(){
  await connection();
  if(!classifiedPreviewEnabled()) notFound();
  const result=await previewReviewerRequest("GET",loadInventory,true);
  if(result.state==="guest") return <main className="mx-auto max-w-xl p-10">
    <h1 className="mb-4 text-3xl">Job inventory review</h1>
    <Link href="/account/start/?next=editorial" className="underline">Sign in with your reviewer account</Link>
    <p className="mt-3">Then choose “Review all jobs and outstanding candidates” in the editorial workspace.</p>
  </main>;
  if(result.state!=="reviewer") notFound();
  return <Inventory initial={result.data}/>;
}
