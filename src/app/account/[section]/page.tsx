import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { localReleaseService } from "@/lib/local-release-session";
import type { Opportunity } from "@/types";
import type { Options, Settings, TrackedJob } from "../model";
import ProfileTabs, { PersonalInformation } from "../ProfileTabs";
import TrackedJobs from "../TrackedJobs";

export const metadata: Metadata = { title: "Candidate account", robots: { index: false, follow: false } };

const sections = [
  { id: "for-you", label: "For You" },
  { id: "my-jobs", label: "My Jobs" },
  { id: "profile", label: "My Profile" },
  { id: "settings", label: "Account Settings" },
];

export default async function CandidatePage({ params, searchParams }: { params: Promise<{ section: string }>; searchParams: Promise<{ tab?: string; onboarding?: string }> }) {
  const { section } = await params;
  const selected = sections.find(item => item.id === section);
  if (!selected) notFound();
  const service = await localReleaseService("candidate");
  if (!service) notFound();

  async function content() {
    if (!service) return null;
    try {
      if (section === "profile") {
        const [options, settings] = await Promise.all([service("candidate/options"), service("candidate/settings")]);
        if (!options.ok || (!settings.ok && settings.status !== 404)) throw new Error();
        const saved = settings.ok ? await settings.json() as Settings : null;
        const query = await searchParams;
        if (saved && query.onboarding === "about") return <>
          <p className="mb-1 text-sm font-semibold text-acd-green">Account ✓ · Preferences ✓ · About you</p>
          <h2 className="mb-2 font-serif text-3xl">Tell us a little about yourself.</h2>
          <p className="mb-4 text-acd-muted">Optional. Answer any, all or none, and edit it later in My Profile.</p>
          <PersonalInformation profile={saved.profile} onboarding />
        </>;
        return <>
          {!saved && <div className="mb-4">
            <p className="text-sm font-semibold text-acd-green">Account ✓ · Preferences · About you</p>
            <h2 className="font-serif text-3xl">What are you looking for?</h2>
          </div>}
          <ProfileTabs options={await options.json() as Options} settings={saved} initial={query.tab === "personal" ? "personal" : "preferences"} />
        </>;
      }
      if (section === "settings") {
        return <div className="space-y-4">
          <section className="rounded-[18px] border border-acd-border bg-white p-5">
            <h2 className="font-serif text-2xl">Privacy</h2>
            <p>Your profile is private and never shown to employers.</p>
            <Link href="/account/profile/?tab=personal" className="text-acd-green underline">Manage personal information</Link>
          </section>
          <form method="post" action="/account/action/sign-out/" className="rounded-[18px] border border-acd-border bg-white p-5">
            <p className="mb-3">This browser uses a disposable test identity.</p>
            <button type="submit" className="min-h-11 rounded-lg border border-acd-control px-3 font-semibold text-acd-green">Log out</button>
          </form>
        </div>;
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

  return <div className="mx-auto grid max-w-[1180px] items-start gap-5 px-4 py-8 sm:px-8 lg:grid-cols-[210px_minmax(0,1fr)]">
    <nav aria-label="Candidate account" className="flex flex-wrap gap-2 lg:flex-col">
      {sections.map(item => <Link key={item.id} href={`/account/${item.id}/`} aria-current={item.id === section ? "page" : undefined}
        className={`rounded-xl border border-acd-border px-3 py-3 font-semibold ${item.id === section ? "bg-acd-green-pale text-acd-green" : "bg-white"}`}>{item.label}</Link>)}
    </nav>
    <section className="min-w-0">
      <h1 className="font-serif text-[34px] font-medium md:text-[44px]">{selected.label}</h1>
      <p className="mb-5 text-acd-muted">{section === "my-jobs" ? "Roles you’ve saved and applications you’ve marked yourself. ACD doesn’t receive or track applications made on employer sites." : section === "for-you" ? "Matches use approved classifications. A disposable rehearsal may include a labelled synthetic vacancy." : "Disposable candidate session"}</p>
      {await content()}
    </section>
  </div>;
}
