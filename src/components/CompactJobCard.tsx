"use client";
import Link from "next/link";
import { cardLocation } from "@/lib/card-location";
import LogoContainer from "./LogoContainer";
import type { Opportunity } from "@/types";
import { trackJobCardClicked } from "@/lib/analytics";
import { rememberJobBoardPosition } from "@/lib/job-board-state";
import { deadlinePresentation } from "@/lib/deadline-presentation";
import { addedLabel, publicationDay } from "@/lib/job-freshness";
import { getDiscoverableCareerClassification } from "@/lib/career-classification";
import { careerFilterLabel } from "@/data/career-taxonomy";

// Presentation-only aliases for the local mobile preview; source data stays intact.
const mobileEmployers: Record<string, string> = {
  "International Finance Corporation (IFC)": "IFC",
  "Development Bank of Southern Africa (DBSA)": "DBSA",
  "European Bank for Reconstruction and Development (EBRD)": "EBRD",
  "African Export-Import Bank (Afreximbank)": "Afreximbank",
  "Vodafone Egypt (Vodacom Group)": "Vodafone Egypt",
  "Standard Bank Corporate & Investment Banking": "Standard Bank CIB",
};
const mobileCategories: Record<string, string> = {
  "Infrastructure & Project Finance": "Infrastructure",
  "Development Finance & Multilaterals": "Development Finance",
  "Investment Banking & Advisory": "Investment Banking",
  "Corporate Development, M&A & Strategy": "Strategy & M&A",
  "Private Equity, VC & Private Credit": "PE, VC & Private Credit",
  "Fund Management, Treasury & Investor Relations": "Funds, Treasury & IR",
  "Climate & Impact Investing": "Climate & Impact",
  "Legal, Risk & Compliance": "Legal, Risk & Compliance",
};

export default function CompactJobCard({job, today, careerPreview = false, bookmark}: {
  job: Opportunity;
  today: string;
  careerPreview?: boolean;
  bookmark?: { saved: boolean; disabled: boolean; toggle: () => void };
}) {
  const classification = getDiscoverableCareerClassification(job.careerClassification, careerPreview);
  const category = classification ? careerFilterLabel(classification.subcategoryId) : job.roleType;
  const functionLabel = classification && classification.jobFunction !== "Investment" ? classification.jobFunction : undefined;
  const deadline = publicationDay(job.deadlineDate);
  const presentation = job.deadlineDisplay && job.deadlineDisplay !== "Not stated" ? deadlinePresentation(job.deadlineDisplay) : undefined;
  const closing = presentation ? `${presentation.label} ${presentation.value}` : deadline !== null ? `Closes ${new Date(deadline).toLocaleDateString("en-GB", {day:"numeric",month:"short",year:"numeric",timeZone:"UTC"})}` : job.deadlineDisplay && job.deadlineDisplay !== "Not stated" ? job.deadlineDisplay : "Deadline not stated";
  const currentDay = publicationDay(today);
  const approaching = deadline !== null && currentDay !== null && deadline >= currentDay && deadline - currentDay <= 14 * 86_400_000;
  const mobileClosing = deadline !== null && /^\d{4}-\d{2}-\d{2}$/.test(job.deadlineDisplay ?? "")
    ? "Closes " + new Date(deadline).toLocaleDateString("en-GB", {day:"numeric", month:"short", timeZone:"UTC"}) : closing;
  return <article id={`job-${job.slug}`} className="compact-job">
    <LogoContainer company={job.company} initials={job.companyInitials} logoUrl={job.logoUrl}/>
    <div className="compact-identity"><h2><Link href={`/jobs/${job.slug}`} onClick={()=>{rememberJobBoardPosition(job.slug);if (!job.id.startsWith("review:")) trackJobCardClicked(job)}} className="compact-role-link">{job.title}</Link></h2><div className="compact-meta"><p className="compact-company"><span className="card-desktop-copy">{job.company}</span><span className="card-mobile-copy">{mobileEmployers[job.company] ?? job.company}</span></p><p className="compact-location">{cardLocation(job)}</p></div></div>
    <div className="compact-footer"><div className="compact-tags"><span className="card-desktop-copy">{category}</span><span className="card-mobile-copy">{classification ? category : mobileCategories[job.roleType ?? ""] ?? job.roleType}</span>{job.experienceBucket && <span className="muted-tag">{job.experienceBucket}</span>}{functionLabel && <small className="compact-function">{functionLabel}</small>}</div>
    <div className="compact-dates"><span title={job.publishedAt ? `Added to ACD ${job.publishedAt}` : undefined}>{job.id.startsWith("review:") ? (job.sourceRecheck ? "Recheck pending" : job.lifecycleStatus === "needs_verification" ? "Apply link unavailable" : "Review draft") : addedLabel(job.publishedAt,today)}</span><span className="card-desktop-copy">{closing}</span>{approaching && <span className="card-mobile-copy">{mobileClosing}</span>}</div></div>
    {bookmark ? <div className="compact-bookmark-actions">
      <button type="button" className="compact-bookmark" aria-label={`${bookmark.saved ? "Unsave" : "Save"} ${job.title}`}
        aria-pressed={bookmark.saved} disabled={bookmark.disabled} onClick={bookmark.toggle}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill={bookmark.saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7">
          <path d="M6.5 4h11v16l-5.5-4-5.5 4z" />
        </svg>
      </button>
      <span className="compact-view" aria-hidden="true">View role →</span>
    </div> : <span className="compact-view" aria-hidden="true">View role →</span>}
  </article>;
}
