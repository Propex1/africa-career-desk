import Link from "next/link";
import LogoContainer from "./LogoContainer";
import ApplyLink from "./analytics/ApplyLink";
import type { Opportunity } from "@/types";

export default function ProviderOpportunityDetail({ opportunity }: { opportunity: Opportunity }) {
  const programme = opportunity.boardSection === "Programmes";
  const board = programme ? "Programmes" : "Open Applications";
  const available = opportunity.status === "Active" && opportunity.lifecycleStatus !== "closed";
  const content = [
    [programme ? "Programme experience" : "Areas of work", opportunity.responsibilities],
    [programme ? "Eligibility" : "Requirements", opportunity.requirements],
    ["Nice to have", opportunity.niceToHave],
  ] as const;
  return <article className="mx-auto max-w-[1180px] px-4 py-8 sm:px-8">
    <Link className="inline-flex min-h-11 items-center font-semibold text-acd-green" href={programme ? "/programmes/" : "/open-applications/"}>← Back to {board}</Link>
    <header className="mt-3 flex flex-wrap items-start gap-4">
      <LogoContainer company={opportunity.company} initials={opportunity.companyInitials} logoUrl={opportunity.logoUrl} size="sm" />
      <div className="min-w-0 flex-1 basis-56">
        <h1 className="font-serif text-[34px] leading-tight font-medium md:text-[44px]">{opportunity.title}</h1>
        <p className="mt-2 font-semibold text-acd-green">{opportunity.company}</p>
        <p className="text-acd-muted">{opportunity.locationDisplay}</p>
      </div>
    </header>
    <div className="mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_330px]">
      <section className="space-y-5 rounded-[18px] border border-acd-border bg-white p-5 sm:p-7">
        <div><h2 className="font-serif text-2xl">{programme ? "About the programme" : "About this opportunity"}</h2>
          <p className="mt-2">{opportunity.summary}</p>
          {opportunity.aboutRole && <p className="mt-3">{opportunity.aboutRole}</p>}
        </div>
        {content.map(([label, items]) => items?.length ? <section key={label}>
          <h2 className="font-serif text-2xl">{label}</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </section> : null)}
        {opportunity.applicationNotes && <section>
          <h2 className="font-serif text-2xl">Application notes</h2>
          <p className="mt-2">{opportunity.applicationNotes}</p>
        </section>}
      </section>
      <aside className="rounded-[18px] border border-acd-border bg-white p-5 lg:sticky lg:top-24">
        <h2 className="font-serif text-2xl">{programme ? "How to apply" : "Official application channel"}</h2>
        {opportunity.deadlineDisplay && <p className="mt-2 text-sm">Applications close {opportunity.deadlineDisplay}</p>}
        {opportunity.lifecycleStatus === "needs_verification" && <p className="mt-3 rounded-lg bg-acd-caution-bg p-3 text-sm text-acd-caution">Current application intake needs confirmation.</p>}
        {available ? <ApplyLink job={opportunity} href={opportunity.applyUrl}
          className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-[10px] bg-acd-green px-4 text-center font-semibold text-white">
          {opportunity.applyButtonText}
        </ApplyLink> : <p className="mt-3 text-acd-muted">This opportunity is unavailable.</p>}
        {available && <p className="mt-3 text-sm text-acd-muted">Applications go directly to the provider.</p>}
      </aside>
    </div>
  </article>;
}
