import { integrationReviewEnabled, reviewBaseline } from "@/lib/integration-review";
import type { Metadata } from "next";
import { connection } from "next/server";
import JobsBoard from "@/components/JobsBoard";
import ExploreOpportunities from "@/components/ExploreOpportunities";
import SectionViewTracker from "@/components/analytics/SectionViewTracker";
import { classifiedPreviewEnabled, jobsForDiscovery } from "@/lib/preview-job-visibility";
import { previewJobsBoard } from "@/lib/preview-candidate-session";
import { localCalendarDay } from "@/lib/job-freshness";
import { canonicalPath } from "@/lib/seo";
import {
  JOB_REGIONS,
  JOB_COUNTRIES,
  JOB_ROLE_TYPES,
  JOB_EXPERIENCE_BUCKETS,
  JOB_LANGUAGES,
} from "@/data/opportunities";

const HOME_DESCRIPTION =
  "Find curated Africa-focused roles in finance, investment, private equity, infrastructure, DFI, climate, VC and strategy. Explore jobs, programmes and open application channels across leading Africa-focused employers.";

export const metadata: Metadata = {
  title: "Africa Career Desk | Curated Africa-Focused Career Opportunities",
  description: HOME_DESCRIPTION,
  alternates: { canonical: canonicalPath("/") },
  openGraph: {
    siteName: "Africa Career Desk",
    type: "website",
    title: "Africa Career Desk | Curated Africa-Focused Career Opportunities",
    description: HOME_DESCRIPTION,
  },
  twitter: {
    card: "summary",
    title: "Africa Career Desk | Curated Africa-Focused Career Opportunities",
    description: HOME_DESCRIPTION,
  },
};

export default async function JobsPage() {
  const local = integrationReviewEnabled(process.env);
  const baseline = local || process.env.NEXT_PUBLIC_ACD_CATALOGUE_ONLY === "1";
  const careerPreview = classifiedPreviewEnabled();
  if (careerPreview || baseline) await connection();
  const today = careerPreview ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich" }).format(new Date()) : localCalendarDay();
  const jobs = careerPreview ? await previewJobsBoard(today).catch(() => null) : jobsForDiscovery();

  if (!jobs) {
    return <p role="status" className="mx-auto max-w-3xl px-6 py-12">
      Jobs are temporarily unavailable. Please try again shortly.
    </p>;
  }

  return (
    <>
      {local && <p role="status" className="mx-auto p-3 text-center">Local catalogue review · ACD1 listings with proposed ACD2 classifications · No publishing</p>}
      <SectionViewTracker section="Jobs" />
      <JobsBoard
        explore={<ExploreOpportunities />}
        initialToday={today}
        jobs={baseline ? reviewBaseline(jobs, today) : jobs}
        careerPreview={careerPreview || baseline}
        regions={JOB_REGIONS}
        countries={careerPreview ? [...new Set([...JOB_COUNTRIES, ...jobs.flatMap(j => j.country ? [j.country] : [])])].sort() : JOB_COUNTRIES}
        roleTypes={JOB_ROLE_TYPES}
        experienceBuckets={JOB_EXPERIENCE_BUCKETS}
        languages={JOB_LANGUAGES}
      />
    </>
  );
}
