import type { Opportunity } from "@/types";
import LogoContainer from "./LogoContainer";
import NewOpportunityBadge from "./NewOpportunityBadge";
import Link from "next/link";
import { openApplicationType } from "@/lib/open-application-detail";

export default function ProviderOpportunityCard({ opportunity, showDetails = false }: {
  opportunity: Opportunity;
  showDetails?: boolean;
}) {
  const programme = opportunity.boardSection === "Programmes";
  const title = programme ? opportunity.title : opportunity.company;
  const titleId = `opportunity-title-${opportunity.id}`;
  const secondary = programme ? opportunity.company : openApplicationType(opportunity);

  return (
    <article id={programme ? `programme-${opportunity.slug}` : undefined} aria-labelledby={titleId}
      className="relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-3 rounded-[18px] border border-acd-border bg-white px-4 py-4 transition-[border-color,box-shadow] duration-[180ms] hover:border-acd-border-hover hover:shadow-[0_8px_28px_-16px_rgba(20,43,63,0.22)] sm:grid-cols-[auto_minmax(0,1fr)_11rem] sm:gap-x-6 sm:px-7 sm:py-5">
      <LogoContainer company={opportunity.company} initials={opportunity.companyInitials} logoUrl={opportunity.logoUrl} size="sm" />
      <div className="min-w-0 lg:flex lg:items-center lg:justify-between lg:gap-5">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="m-0 text-[12px] font-semibold uppercase tracking-[0.4px] text-acd-green">{opportunity.roleType}</p>
            <NewOpportunityBadge publishedAt={opportunity.publishedAt} />
          </div>
          <h3 id={titleId} className="m-0 break-words font-serif text-[20px] font-semibold leading-tight tracking-[-0.2px] text-acd-navy sm:text-[21px]">{title}</h3>
          {secondary && <p className="m-0 mt-1 text-[14px] font-semibold text-acd-green-body">{secondary}</p>}
          <p className="m-0 mt-1 text-[14px] text-acd-dim">{opportunity.locationDisplay}</p>
          {opportunity.lifecycleStatus === "needs_verification" && (
            <p className="mt-2 text-sm text-acd-caution">Current application intake needs confirmation.</p>
          )}
        </div>
        {programme && opportunity.deadlineDisplay && (
          <div className="mt-2 lg:mt-0 lg:min-w-[118px]">
            <p className="m-0 text-[12px] font-medium text-acd-dimest">Applications close</p>
            <p className="m-0 mt-0.5 text-[14.5px] font-semibold text-acd-navy-mid">{opportunity.deadlineDisplay}</p>
          </div>
        )}
      </div>
      <Link
        href={`/${programme ? "programmes" : "open-applications"}/${opportunity.slug}/`}
        className="col-start-2 inline-flex min-h-11 w-fit items-center gap-2 rounded-[11px] border-[1.5px] border-acd-border-hover bg-white px-3.5 py-2 text-[14px] font-semibold text-acd-green no-underline transition-colors hover:border-acd-green hover:bg-acd-green hover:text-white focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-acd-green sm:col-start-3 sm:w-full sm:justify-center sm:px-4 sm:text-[14.5px]"
      >
        {programme ? "View programme" : "View details"}
        <svg aria-hidden="true" className="shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </Link>
      {programme && showDetails && (
        <details className="col-span-full border-t border-acd-border pt-4 text-acd-green-body">
          <summary className="cursor-pointer text-[15px] font-semibold text-acd-green">
            Programme details and eligibility
          </summary>
          <div className="mt-5 max-w-[780px] text-[16px] leading-[1.7]">
            <h2 className="font-serif font-semibold text-[23px] text-acd-navy">Summary</h2>
            <p className="mt-3">{opportunity.summary}</p>
            {opportunity.aboutRole && (
              <section className="mt-7">
                <h3 className="font-serif font-semibold text-[21px] text-acd-navy">About the programme</h3>
                <p className="mt-3">{opportunity.aboutRole}</p>
              </section>
            )}
            {([
              ["Programme experience", opportunity.responsibilities],
              ["Key requirements", opportunity.requirements],
              ["Nice to have", opportunity.niceToHave],
            ] as const).map(([heading, items]) => items && items.length > 0 && (
              <section key={heading} className="mt-7">
                <h3 className="font-serif font-semibold text-[21px] text-acd-navy">{heading}</h3>
                <ul className="mt-3 list-disc pl-5 space-y-3">
                  {items.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </section>
            ))}
            {opportunity.applicationNotes && (
              <p className="mt-7 bg-acd-green-pale border border-acd-green-pale-border rounded-[14px] px-[22px] py-[18px] text-[15px]">
                {opportunity.applicationNotes}
              </p>
            )}
          </div>
        </details>
      )}
    </article>
  );
}
