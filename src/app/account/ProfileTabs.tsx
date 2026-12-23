"use client";

import Link from "next/link";
import { consumeNewsletterRegistration } from "@/lib/newsletter-prompt";
import { trackNewsletterRegistrationCompleted } from "@/lib/analytics";
import { candidateDestination } from "./bookmark-intent";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import type { Options, Profile, Settings } from "./model";
import PreferencesForm from "./PreferencesForm";

const fields = [
  { title: "Work", fields: [["currentEmployer", "Current employer"], ["position", "Current position"]] },
  { title: "Education", fields: [["university", "University or business school"], ["highestQualification", "Highest qualification"], ["field", "Field of study"]] },
] as const;

const inputClass = "mt-1 block min-h-11 w-full rounded-lg border border-acd-control bg-white px-3";
const primary = "min-h-11 rounded-[10px] bg-acd-green px-4 font-semibold text-white disabled:opacity-50";

function PersonalInformation({ profile, onboarding = false, persistCompletion = false, onBack }: {
  profile: Profile; onboarding?: boolean; persistCompletion?: boolean; onBack?: (profile: Profile) => void;
}) {
  const [draft, setDraft] = useState<Profile>(profile);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const year = new Date().getFullYear();
  const router = useRouter();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await update(false);
  }

  async function update(skip: boolean) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(persistCompletion ? "/account/action/onboarding-complete/" : "/account/action/profile/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(persistCompletion ? skip ? {} : { profile: draft } : draft),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error();
      const updated = await response.json() as Settings;
      if (persistCompletion && consumeNewsletterRegistration()) trackNewsletterRegistrationCompleted();
      setDraft(updated.profile);
      setMessage("Personal information saved.");
      if (onBack) window.location.replace(candidateDestination());
      else if (onboarding) router.push(candidateDestination());
    } catch {
      setMessage("Personal information couldn’t be saved. Your edits are still here.");
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={save} className="rounded-[18px] border border-acd-border bg-white p-4 sm:p-6">
    {fields.map(group => <fieldset key={group.title} disabled={busy} className="mb-5">
      <legend className="mb-2 font-serif text-2xl">{group.title} <span className="ml-1 font-sans text-xs text-acd-muted">Optional</span></legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {group.fields.map(([key, label]) => (
          <label key={key} className="text-sm font-semibold">{label}
            <input className={inputClass} maxLength={160} value={draft[key] ?? ""} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
          </label>
        ))}
        {group.title === "Education" && <label className="text-sm font-semibold">Graduation year
          <input type="number" className={inputClass} min={1900} max={year + 10} value={draft.graduationYear ?? ""}
            onChange={event => setDraft({ ...draft, graduationYear: event.target.value === "" ? undefined : event.target.valueAsNumber })} />
        </label>}
      </div>
    </fieldset>)}
    <p className="text-sm text-acd-muted">Your professional details are private and never shown to employers.</p>
    <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-acd-border pt-3">
      {onBack && <button type="button" disabled={busy} className="min-h-11 px-3 font-semibold text-acd-green"
        onClick={() => onBack(draft)}>Back to preferences</button>}
      {onboarding ? persistCompletion
        ? <button type="button" disabled={busy} className="min-h-11 px-3 font-semibold text-acd-green"
            onClick={() => void update(true)}>Skip for now</button>
        : <Link className="inline-flex min-h-11 items-center px-3 font-semibold text-acd-green" href="/" onNavigate={event => {
        const destination = candidateDestination();
        if (destination !== "/") {
          event.preventDefault();
          router.push(destination);
        }
      }}>Skip for now</Link>
        : <button type="button" disabled={busy} className="min-h-11 px-3 font-semibold text-acd-green" onClick={() => { setDraft({}); setMessage(""); }}>Clear optional details</button>}
      <button type="submit" disabled={busy} className={primary}>{busy ? "Saving…" : onBack ? "Finish setup" : onboarding ? "Save and continue" : "Save personal information"}</button>
    </div>
    <p role="status" className="mt-2 text-sm text-acd-muted">{message}</p>
  </form>;
}

const tabs = [{ id: "personal", label: "Personal information" }, { id: "preferences", label: "Job preferences" }] as const;
type Tab = (typeof tabs)[number]["id"];

export { PersonalInformation };

export default function ProfileTabs({ options, settings, initial }: { options: Options; settings: Settings | null; initial: Tab }) {
  const [tab, setTab] = useState<Tab>(settings ? initial : "preferences");
  const buttons = useRef<Partial<Record<Tab, HTMLButtonElement>>>({});
  function select(next: Tab, focus = false) {
    if (!settings && next === "personal") return;
    setTab(next);
    if (focus) buttons.current[next]?.focus();
  }
  return <>
    <div role="tablist" aria-label="My profile" className="mb-5 flex flex-wrap gap-x-4 border-b border-acd-border">
      {tabs.map(item => <button key={item.id} type="button" role="tab" id={`tab-${item.id}`} aria-selected={tab === item.id}
        aria-controls={`panel-${item.id}`} disabled={!settings && item.id === "personal"} tabIndex={tab === item.id ? 0 : -1}
        ref={element => { if (element) buttons.current[item.id] = element; }}
        onClick={() => select(item.id)} onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          select(event.key === "Home" ? "personal" : event.key === "End" ? "preferences" : item.id === "personal" ? "preferences" : "personal", true);
        }}
        className={`min-h-11 border-b-2 px-2 text-sm font-semibold disabled:opacity-50 ${tab === item.id ? "border-acd-green text-acd-green" : "border-transparent"}`}>
        {item.label}
      </button>)}
    </div>
    <div role="tabpanel" id="panel-personal" aria-labelledby="tab-personal" hidden={tab !== "personal"}>
      {settings && <PersonalInformation profile={settings.profile} />}
    </div>
    <div role="tabpanel" id="panel-preferences" aria-labelledby="tab-preferences" hidden={tab !== "preferences"}>
      <PreferencesForm options={options} saved={settings?.preferences ?? null} />
    </div>
  </>;
}
