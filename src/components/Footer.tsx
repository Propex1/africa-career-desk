import Link from "next/link";
import Image from "next/image";
import { OTHER_OPPORTUNITIES_PATH } from "@/lib/provider-paths";
import { NewsletterRehearsalForm } from "./NewsletterRehearsal";
import BeehiivNewsletterSection from "./BeehiivNewsletterSection";

const links = [
  { label: "Jobs", href: "/" },
  { label: "About", href: "/about/" },
  { label: "Other Opportunities", href: OTHER_OPPORTUNITIES_PATH },
  { label: "For Employers", href: "/for-employers/" },
];

export default function Footer({ newsletter, ownerEmailPreview }: { newsletter: boolean; ownerEmailPreview: boolean }) {
  return (
    <footer className="mt-5 border-t border-acd-border bg-acd-surface">
      <div className="mx-auto max-w-[1180px] px-4 pt-6 pb-5 sm:px-8 sm:pt-7 sm:pb-6">
        <div className="grid items-start gap-x-10 gap-y-6 sm:grid-cols-2 lg:grid-cols-[minmax(0,280px)_minmax(0,312px)_minmax(0,1fr)]">
          <div>
            <Link href="/" className="inline-flex rounded-md">
              <Image src="/brand/logo-arch-light.svg" alt="Africa Career Desk" width={198} height={32} />
            </Link>
            <p className="mt-3 max-w-[280px] text-[13px] leading-normal text-acd-muted">
              Curated Africa finance, investment and infrastructure opportunities.
            </p>
          </div>
          <nav aria-label="Footer navigation" className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13.5px] text-acd-muted sm:gap-x-8">
            {links.map(({ label, href }) => (
              <Link key={href} href={href} className="inline-flex min-h-8 items-center hover:text-acd-green hover:underline">{label}</Link>
            ))}
          </nav>
          {newsletter ? <div className="max-w-[420px] sm:col-span-2 lg:col-span-1">
            <p className="text-sm font-semibold">The ACD newsletter</p>
            <p className="mt-1 mb-2.5 text-[13px] leading-normal text-acd-muted">Selected jobs and career insights, weekly. No account needed.</p>
            <BeehiivNewsletterSection variant="footer" />
          </div> : ownerEmailPreview ? <div className="max-w-[420px] sm:col-span-2 lg:col-span-1">
            <p className="text-sm font-semibold">The ACD newsletter</p>
            <p className="mt-1 text-[13px] text-acd-muted">Newsletter subscriptions are unavailable in this preview.</p>
          </div> : <NewsletterRehearsalForm />}
        </div>

        <div data-nosnippet className="mt-[22px] flex flex-wrap justify-between gap-x-4 gap-y-2 border-t border-acd-border pt-4 text-[12.5px] text-acd-muted">
          <p>Curated, not scraped. Each role links to its employer or documented recruitment source.</p>
          <p>&copy; 2026 Africa Career Desk</p>
        </div>
        <p data-nosnippet className="mt-2.5 text-[11.5px] leading-relaxed text-acd-muted">
          Africa Career Desk is an independent curated job-discovery platform.
          Company names and logos are used only to identify listed opportunities.
          Applications are submitted through official employer or application pages.
        </p>
      </div>
    </footer>
  );
}
