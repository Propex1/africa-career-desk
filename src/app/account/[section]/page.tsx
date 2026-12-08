import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { candidateEntryMode, candidateSessionService } from "@/lib/candidate-session";
import type { Opportunity } from "@/types";
import type { Options, Settings, TrackedJob } from "../model";
import ProfileTabs, { PersonalInformation } from "../ProfileTabs";
import TrackedJobs from "../TrackedJobs";
import AccountSettings from "../AccountSettings";

export const metadata: Metadata = { title: "Candidate account", robots: { index: false, follow: false } };

const accountLinks = [
  { id: "my-jobs", label: "My Jobs", icon: "M6.5 4h11v16l-5.5-4-5.5 4z" },
  { id: "profile", label: "My Profile", icon: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" },
  { id: "settings", label: "Account Settings", icon: "M4 7h10m4 0h2M4 17h4m4 0h8M18 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM12 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z" },
];

export default async function CandidatePage({ params, searchParams }: { params: Promise<{ section: string }>; searchParams: Promise<{ tab?: string; onboarding?: string }> }) {
  const { section } = await params;
  const title = section === "for-you" ? "For You" : accountLinks.find(item => item.id === section)?.label;
  if (!title) notFound();
  const service = await candidateSessionService();
  if (!service) notFound();

  async function content() {
    if (!service) return null;
    try {
      if (section === "profile") {
        const [options, settings] = await Promise.all([service("candidate/options"), service("candidate/settings")]);
        if (!options.ok || (!settings.ok && settings.status !== 404)) throw new Error();
        const saved = settings.ok ? await settings.json() as Settings : null;
        const query = await searchParams;
        if (saved && (saved.onboardingAboutPending ?? query.onboarding === "about")) return <>
          <p className="mb-1 text-sm font-semibold text-acd-green">Step 3 of 3 · About you</p>
          <h2 className="mb-2 font-serif text-3xl">Tell us a little about yourself.</h2>
          <p className="mb-4 text-acd-muted">Optional. Answer any, all or none, and edit it later in My Profile.</p>
          <PersonalInformation profile={saved.profile} onboarding persistCompletion={saved.onboardingAboutPending === true} />
        </>;
        return <>
          {!saved && <div className="mb-4">
            <p className="text-sm font-semibold text-acd-green">Step 2 of 3 · Job preferences</p>
            <h2 className="font-serif text-3xl">What are you looking for?</h2>
          </div>}
          <ProfileTabs options={await options.json() as Options} settings={saved} initial={query.tab === "personal" ? "personal" : "preferences"} />
        </>;
      }
      if (section === "settings") {
        const entryMode = await candidateEntryMode();
        return <AccountSettings fixtureMode={entryMode === "fixture"}
          ownerEmailMode={entryMode === "owner-email" || entryMode === "multi-account"} />;
      }
      const jobs = await service("candidate/my-jobs");
      if (jobs.status === 404) return <Link className="font-semibold text-acd-green underline" href="/account/profile/">Set up your job preferences</Link>;
      if (!jobs.ok) throw new Error();
      const entries = await jobs.json() as TrackedJob[];
      if (section === "my-jobs") return <TrackedJobs entries={entries} />;
      const feed = await service("candidate/for-you");
      if (!feed.ok) throw new Error();
      return <TrackedJobs entries={entries} matches={(await feed.json() as { jobs: Opportunity[] }).jobs} />;
    } catch {
      return <p role="alert">The local candidate service is unavailable. Check your test session and try again.</p>;
    }
  }

  return <div className="mx-auto grid max-w-[1180px] items-start gap-5 px-4 pt-6 pb-12 sm:px-8 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8 md:pt-9 md:pb-20">
    <nav aria-label="Candidate account" className="flex flex-wrap gap-0.5 md:sticky md:top-[104px] md:flex-col">
      {accountLinks.map(item => <Link key={item.id} href={`/account/${item.id}/`} aria-current={item.id === section ? "page" : undefined}
        className={`flex min-h-11 items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-[14.5px] ${item.id === section
          ? "bg-acd-tag-green-bg font-semibold text-acd-green" : "font-medium text-acd-green-body hover:bg-acd-green-pale hover:text-acd-navy"}`}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-acd-green"><path d={item.icon} /></svg>
        {item.label}
      </Link>)}
    </nav>
    <section className="min-w-0">
      <h1 className="mb-[18px] font-serif text-[30px] leading-[1.1] font-medium tracking-[-.5px] md:text-[38px]">{title}</h1>
      {section === "my-jobs" && <p className="mb-5 text-acd-muted">Roles you’ve saved and applications you’ve marked yourself. ACD doesn’t receive or track applications made on employer sites.</p>}
      {section === "for-you" && <p className="mb-5 text-acd-muted">Matches use approved classifications. A disposable rehearsal may include a labelled synthetic vacancy.</p>}
      {await content()}
    </section>
  </div>;
}
