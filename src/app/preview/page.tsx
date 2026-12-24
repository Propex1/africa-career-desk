import { connection } from "next/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { isOwnerReviewDeployment } from "../../../tools/acd/backend/preview-postgres-config";
import { classifiedPreviewEnabled } from "@/lib/preview-job-visibility";
import { previewJobsBoard } from "@/lib/preview-candidate-session";
import { visibleOnBoard } from "@/lib/job-freshness";

export const metadata = { title: "ACD2 preview", robots: { index: false, follow: false } };

const sections = [
  ["Create an account", "/account/start/?mode=signup", "Register with an email address and set up your career preferences."],
  ["Candidate login", "/account/start/", "Open your profile, saved roles and personalised job feed."],
  ["For employers", "/for-employers/", "See how employers submit a vacancy for review."],
  ["Other opportunities", "/other-opportunities/", "Explore programmes and open applications separately from jobs."],
];

export default async function PreviewPage() {
  await connection();
  if (!isOwnerReviewDeployment(process.env) || !classifiedPreviewEnabled()) notFound();
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich" }).format(new Date());
  // The same server-side permission check and date rules as the catalogue.
  const jobs = await previewJobsBoard(today).then(rows => rows.filter(j => visibleOnBoard(j,today))).catch(() => null);
  const drafts = jobs?.filter(j => j.id.startsWith("review:")).length ?? 0;
  return <section className="mx-auto max-w-5xl px-5 py-8 sm:py-12 text-acd-navy">
    <div className="rounded-2xl bg-[#103d39] px-6 py-8 text-white sm:p-10">
      <p className="text-xs font-semibold uppercase tracking-[.17em] text-[#bce3cb]">Africa Career Desk · 2.0</p>
      <h1 className="mt-4 font-serif text-4xl sm:text-5xl">{jobs ? jobs.length+" jobs in your preview" : "Catalogue temporarily unavailable"}</h1>
      {jobs ? <p className="mt-4 max-w-xl text-base leading-7">
        {drafts ? <>{jobs.length-drafts} candidate listings and {drafts} unpublished drafts. Only reviewers can see the drafts. They are excluded from alerts.</> :
        <>You’re viewing the candidate catalogue. Use your existing reviewer account to include unpublished drafts.</>}
      </p> : <p className="mt-4">Reload this page to check the job count again.</p>}
      <nav aria-label="Job views" className="mt-7 flex flex-wrap items-center gap-4 text-sm font-semibold">
        <Link prefetch={false} href="/" className="rounded-lg bg-white px-5 py-3 text-[#103d39]">Browse all jobs →</Link>
        {drafts ? <>
          <Link prefetch={false} href="/?view=drafts" className="underline underline-offset-4">Drafts only</Link>
          <Link prefetch={false} href="/research-preview/" className="underline underline-offset-4">Research results</Link>
          <Link prefetch={false} href="/editorial/" className="underline underline-offset-4">Editorial workspace</Link>
        </> : <Link prefetch={false} href="/account/start/?next=preview" className="underline underline-offset-4">Reviewer login →</Link>}
      </nav>
    </div>
    <h2 className="mt-9 mb-4 font-serif text-2xl">Explore the platform</h2>
    <div className="grid gap-4 sm:grid-cols-2">
      {sections.map(([title,path,description]) => <Link key={path} href={path} prefetch={false}
        className="rounded-xl border border-acd-border bg-white p-5 transition hover:border-acd-green">
        <span className="flex justify-between font-semibold">{title}<span aria-hidden="true">↗</span></span>
        <p className="mt-2 text-sm leading-6 text-slate-600">{description}</p>
      </Link>)}
    </div>
    <p className="mt-5 text-sm text-slate-600">To test registration while keeping your reviewer session open, use a separate browser profile.</p>
  </section>;
}
