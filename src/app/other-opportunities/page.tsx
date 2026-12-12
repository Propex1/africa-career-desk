import type { Metadata } from "next";
import ProviderOpportunityCard from "@/components/ProviderOpportunityCard";
import SectionViewTracker from "@/components/analytics/SectionViewTracker";
import { OPEN_APPLICATIONS, PROGRAMMES } from "@/data/opportunities";
import { OPEN_APPLICATIONS_SECTION, PROGRAMMES_SECTION } from "@/lib/provider-paths";
import { canonicalPath } from "@/lib/seo";

const title = "Other Opportunities | Africa Career Desk";
const description = "Explore Africa-focused graduate programmes, fellowships and official open application channels across finance and investment.";
const expandedProgrammes = new Set(["ACD-0295", "ACD-0308", "ACD-0329", "ACD-0338", "ACD-0339"]);
const jumpStyle = "inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-acd-border-green px-3 py-2 text-sm font-semibold text-acd-green hover:bg-acd-green-pale focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-acd-green";
const sectionTitle = "scroll-mt-28 font-serif text-[clamp(26px,4vw,36px)] font-medium leading-tight text-acd-navy";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: canonicalPath("/other-opportunities/") },
  openGraph: { siteName: "Africa Career Desk", type: "website", title, description },
  twitter: { card: "summary", title, description },
};

export default function OtherOpportunitiesPage() {
  return (
    <div className="mx-auto max-w-[1180px] px-4 pb-14 pt-9 sm:px-8 md:pt-[54px]">
      <header className="max-w-[720px]">
        <h1 className="font-serif text-[clamp(34px,5.5vw,54px)] font-medium leading-[1.05] tracking-[-1px] text-acd-navy">
          Other Opportunities
        </h1>
        <nav aria-label="Jump to a section" className="mt-5 flex flex-wrap gap-2.5">
          <a href={`#${PROGRAMMES_SECTION}`} className={jumpStyle}>Graduate programmes &amp; fellowships <span aria-hidden="true">↓</span></a>
          <a href={`#${OPEN_APPLICATIONS_SECTION}`} className={jumpStyle}>Open applications <span aria-hidden="true">↓</span></a>
        </nav>
      </header>

      <section aria-labelledby={PROGRAMMES_SECTION} className="mt-8 border-t border-acd-border pt-7 sm:mt-9 sm:pt-8">
        <SectionViewTracker section="Programmes" headingId={PROGRAMMES_SECTION} />
        <h2 id={PROGRAMMES_SECTION} tabIndex={-1} className={sectionTitle}>Graduate programmes &amp; fellowships</h2>
        <p className="mt-2 max-w-[680px] text-acd-muted">
          Explore Africa-focused graduate programmes, fellowships, internships and early-career pathways in finance and investment.
        </p>
        <div className="mt-5 grid gap-3.5">
          {PROGRAMMES.map(opportunity => <ProviderOpportunityCard key={opportunity.id} opportunity={opportunity}
            showDetails={opportunity.id.startsWith("DRAFT-") || expandedProgrammes.has(opportunity.id)} />)}
        </div>
      </section>

      <section aria-labelledby={OPEN_APPLICATIONS_SECTION} className="mt-11 border-t border-acd-border pt-8 sm:mt-14">
        <SectionViewTracker section="Open Applications" headingId={OPEN_APPLICATIONS_SECTION} />
        <h2 id={OPEN_APPLICATIONS_SECTION} tabIndex={-1} className={sectionTitle}>Open applications</h2>
        <p className="mt-2 max-w-[680px] text-acd-muted">
          These firms accept expressions of interest, even when they have no specific vacancy advertised.
        </p>
        <div className="mt-5 grid gap-3.5">
          {OPEN_APPLICATIONS.map(opportunity => <ProviderOpportunityCard key={opportunity.id} opportunity={opportunity} />)}
        </div>
      </section>
    </div>
  );
}
