import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { classifiedPreviewEnabled, resolvePreviewJob, jobForDiscovery, jobsForDiscovery } from "@/lib/preview-job-visibility";
import Link from "next/link";
import { connection } from "next/server";
import { cache } from "react";
import { previewJobsBoard } from "@/lib/preview-candidate-session";
import LogoContainer from "@/components/LogoContainer";
import BackButton from "@/components/BackButton";
import RelatedJobs from "@/components/RelatedJobs";
import { SaveOpportunity } from "@/app/account/TrackedJobs";
import { candidateInterfaceEnabled } from "@/lib/candidate-session";
import ApplyLink from "@/components/analytics/ApplyLink";
import JobDetailTracker from "@/components/analytics/JobDetailTracker";
import JobPostingJsonLd from "@/components/seo/JobPostingJsonLd";
import { getEnabledJobCategoriesForJob } from "@/lib/job-categories";
import { getEnabledJobCountriesForJob } from "@/lib/job-countries";
import { getRelatedJobs } from "@/lib/related-jobs";
import { jobPageMetadata, NO_INDEX_ROBOTS } from "@/lib/seo";

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateStaticParams() {
  return jobsForDiscovery().map((j) => ({ slug: j.slug }));
}

const selectedJobs = cache(async () => {
  if (!classifiedPreviewEnabled()) return jobsForDiscovery();
  await connection();
  return previewJobsBoard(new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich" }).format(new Date()));
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const job = classifiedPreviewEnabled() ? resolvePreviewJob(await selectedJobs(), slug) : jobForDiscovery(slug);
  if (!job) return { title: "Role not found | Africa Career Desk", robots: NO_INDEX_ROBOTS };
  if (classifiedPreviewEnabled() && (job.id.startsWith("discovery:") || job.id.startsWith("review:"))) {
    return { title: `${job.title} at ${job.company} | Africa Career Desk`, robots: NO_INDEX_ROBOTS };
  }
  return jobPageMetadata(job);
}

export default async function JobDetailPage({ params }: Props) {
  const { slug } = await params;
  const jobs = await selectedJobs();
  const job = classifiedPreviewEnabled() ? resolvePreviewJob(jobs, slug) : jobForDiscovery(slug);
  if (!job) notFound();
  const draft = job.id.startsWith("review:");
  const categoryPages = getEnabledJobCategoriesForJob(job);
  const countryPages = getEnabledJobCountriesForJob(job);
  const relatedJobs = getRelatedJobs(job, jobs.filter(j => !j.id.startsWith("review:")), 4);
  const needsVerification = job.lifecycleStatus === "needs_verification";

  const experience = job.experienceDisplay ?? job.experienceBucket;
  const metaItems = [
    { label: "Role type", value: job.roleType },
    experience ? { label: "Experience", value: experience } : null,
    job.language ? { label: "Language", value: job.language } : null,
    job.deadlineDisplay ? { label: "Deadline", value: job.deadlineDisplay } : null,
  ].filter(Boolean) as { label: string; value: string }[];

  return (
    <section className="max-w-[1180px] mx-auto px-5 md:px-8 py-9 pb-[72px]">
      {draft ? <aside className="mb-5 flex flex-wrap justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-950">
        <strong>ACD2 preview · Unpublished draft</strong>
        <Link className="underline" href="/?view=drafts">All research drafts</Link>
      </aside> : <JobDetailTracker job={job} />}
      {!draft && !(classifiedPreviewEnabled() && job.id.startsWith("discovery:")) && <JobPostingJsonLd job={job} />}

      <BackButton jobSlug={job.slug} />

      <div className="flex gap-10 items-start flex-wrap">
        <div className="flex-1 min-w-[320px]">
          <div className="flex items-start gap-[22px] flex-wrap">
            <LogoContainer
              company={job.company}
              initials={job.companyInitials}
              logoUrl={job.logoUrl}
              size="lg"
            />
            <div className="flex-1 min-w-[240px]">
              <h1 className="m-0 font-serif font-medium text-[38px] leading-[1.1] tracking-[-0.5px] text-acd-navy">
                {job.title}
              </h1>
              <p className="m-0 mt-2 text-[17px] font-semibold text-acd-green">
                {job.company}
              </p>
              <p className="m-0 mt-[6px] text-[15px] text-acd-dim flex items-center gap-[7px]">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#9AA6AB"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 21s-6-5.2-6-10a6 6 0 1112 0c0 4.8-6 10-6 10z" />
                  <circle cx="12" cy="11" r="2.2" />
                </svg>
                {job.locationDisplay}{job.region ? ` · ${job.region}` : ""}
              </p>
            </div>
          </div>

          <div className="mt-7 border border-acd-border rounded-[16px] px-[26px] py-0 bg-white grid grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
            {metaItems.map(({ label, value }) => (
              <div key={label} className="py-[18px]">
                <p className="m-0 text-[12px] tracking-[0.5px] uppercase text-acd-dimest font-semibold">
                  {label}
                </p>
                <p className="m-0 mt-[6px] text-[15px] text-acd-navy font-semibold">
                  {value}
                </p>
              </div>
            ))}
          </div>

          {categoryPages.map((categoryPage) => (
            <p key={categoryPage.slug} className="m-0 mt-3 text-[13px] text-acd-muted">
              <Link href={`/jobs/category/${categoryPage.slug}/`} className="font-semibold text-acd-green no-underline hover:underline">
                {categoryPage.detailLinkLabel}
              </Link>
            </p>
          ))}

          {countryPages.map((country) => (
            <p key={country.slug} className="m-0 mt-3 text-[13px] text-acd-muted">
              <Link href={`/jobs/country/${country.slug}/`} className="font-semibold text-acd-green no-underline hover:underline">
                More investment &amp; finance jobs in {country.country}
              </Link>
            </p>
          ))}

          <h2 className="mt-[38px] m-0 font-serif font-semibold text-[23px] text-acd-navy">
            Summary
          </h2>
          <p className="mt-[14px] text-[16px] leading-[1.7] text-acd-green-body">
            {job.summary}
          </p>

          {job.aboutRole && (
            <>
              <h2 className="mt-9 m-0 font-serif font-semibold text-[23px] text-acd-navy">
                About the role
              </h2>
              <p className="mt-[14px] text-[16px] leading-[1.7] text-acd-green-body">
                {job.aboutRole}
              </p>
            </>
          )}

          {job.responsibilities && job.responsibilities.length > 0 && (
            <>
              <h2 className="mt-9 m-0 font-serif font-semibold text-[23px] text-acd-navy">
                Key responsibilities
              </h2>
              <div className="mt-[14px] flex flex-col gap-3">
                {job.responsibilities.map((item, i) => (
                  <div key={i} className="flex gap-[13px] items-start">
                    <span className="mt-[10px] w-[6px] h-[6px] rounded-full bg-acd-green shrink-0" />
                    <p className="m-0 text-[16px] leading-[1.6] text-acd-green-body">
                      {item}
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}

          {job.requirements && job.requirements.length > 0 && (
            <>
              <h2 className="mt-9 m-0 font-serif font-semibold text-[23px] text-acd-navy">
                Key requirements
              </h2>
              <div className="mt-[14px] flex flex-col gap-3">
                {job.requirements.map((item, i) => (
                  <div key={i} className="flex gap-[13px] items-start">
                    <svg
                      className="mt-[3px] shrink-0"
                      width="17"
                      height="17"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#16522A"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M20 6L9 17l-5-5" />
                    </svg>
                    <p className="m-0 text-[16px] leading-[1.6] text-acd-green-body">
                      {item}
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}

          {job.niceToHave && job.niceToHave.length > 0 && (
            <>
              <h2 className="mt-9 m-0 font-serif font-semibold text-[23px] text-acd-navy">
                Nice to have
              </h2>
              <div className="mt-[14px] flex flex-col gap-3">
                {job.niceToHave.map((item, i) => (
                  <div key={i} className="flex gap-[13px] items-start">
                    <span className="mt-[10px] w-[6px] h-[6px] rounded-full bg-[#CBDDD0] shrink-0" />
                    <p className="m-0 text-[16px] leading-[1.6] text-acd-green-body">
                      {item}
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}

          {job.applicationNotes && (
            <div className="mt-9 bg-acd-green-pale border border-acd-green-pale-border rounded-[14px] px-[22px] py-[18px] flex gap-[14px] items-start">
              <svg
                className="mt-[2px] shrink-0 text-acd-green"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <path d="M12 8v4M12 16h.01" />
              </svg>
              <p className="m-0 text-[15px] leading-[1.65] text-acd-green-body">
                {job.applicationNotes}
              </p>
            </div>
          )}
        </div>

        <aside className="w-full md:w-[330px] shrink-0 md:sticky md:top-[104px]">
          <div className="bg-white border border-acd-border rounded-[18px] p-[26px] shadow-[0_10px_36px_-22px_rgba(20,43,63,0.3)]">
            <span className="inline-flex items-center gap-2 bg-acd-verified-bg text-acd-green-mid text-[12.5px] font-semibold px-[13px] py-[7px] rounded-full">
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />
                <path d="M9 12l2 2 4-4" />
              </svg>
              {needsVerification ? "Verification pending" : "Source verified"}
            </span>

            <div className="mt-5 flex flex-col gap-5">
              <div>
                <p className="m-0 text-[12px] tracking-[0.5px] uppercase text-acd-dimest font-semibold">
                  Source
                </p>
                <p className="m-0 mt-1 text-[15px] text-acd-navy font-semibold">
                  {job.sourceType}
                </p>
              </div>
              <div>
                <p className="m-0 text-[12px] tracking-[0.5px] uppercase text-acd-dimest font-semibold">
                  Last checked
                </p>
                <p className="m-0 mt-1 text-[15px] text-acd-navy font-semibold">
                  {job.lastChecked}
                </p>
              </div>
              <div>
                <p className="m-0 text-[12px] tracking-[0.5px] uppercase text-acd-dimest font-semibold">
                  Status
                </p>
                <p className="m-0 mt-1 text-[15px] text-acd-green font-semibold flex items-center gap-[7px]">
                  <span className="w-[7px] h-[7px] rounded-full bg-acd-green" />
                  {needsVerification ? "Application status needs verification" : "Active"}
                </p>
              </div>
            </div>

            {draft && needsVerification && !job.sourceRecheck ? (
              <p className="mt-5 text-sm text-acd-navy">Application link unavailable. Check the employer’s careers page for updates.</p>
            ) : <>
            <ApplyLink
              job={job}
              href={job.applyUrl}
              className="mt-[22px] w-full inline-flex items-center justify-center gap-[9px] bg-acd-green hover:bg-acd-green-dark text-white border-0 rounded-[12px] py-4 text-[15.5px] font-semibold cursor-pointer font-sans transition-colors duration-150 no-underline"
            >
              {job.sourceRecheck ? "Check role on employer site" : job.applyButtonText}
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M7 17L17 7M9 7h8v8" />
              </svg>
            </ApplyLink>
            {!draft && candidateInterfaceEnabled() && <SaveOpportunity key={job.id} id={job.id} slug={job.slug} title={job.title} />}

            <p className="mt-[15px] text-[12.5px] text-acd-dimest text-center leading-snug">
              {job.applyUrl.startsWith("mailto:")
                ? "Opens your email client to contact the employer."
                : "Opens the linked application page in a new tab."}
            </p>
            </>}
          </div>
        </aside>
      </div>

      <RelatedJobs sourceJob={job} jobs={relatedJobs} />
    </section>
  );
}
