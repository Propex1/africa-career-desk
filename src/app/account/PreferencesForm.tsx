"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CAREER_AREAS } from "@/data/career-taxonomy";
import type { Options, Preferences } from "./model";

const groups = [
  { key: "careerInterests", title: "Career interests", all: "All career areas" },
  { key: "countries", title: "Preferred countries", all: "All African markets" },
  { key: "experience", title: "Experience level", all: "All levels" },
] as const;

const primary = "min-h-11 rounded-[10px] bg-acd-green px-4 font-semibold text-white disabled:opacity-50";

export default function PreferencesForm({ options, saved }: { options: Options; saved: Preferences | null }) {
  const initial: Options & { alerts: Preferences["alerts"] | "" } = saved ?? { careerInterests: [], countries: [], experience: [], alerts: "" };
  const [draft, setDraft] = useState(initial);
  const [search, setSearch] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const intent = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    if (!draft.alerts || groups.some(({ key }) => !draft[key].length)) {
      setFeedback("Choose at least one option in each group and set an alert preference.");
      return;
    }
    setBusy(true);
    setFeedback("");
    try {
      const response = await fetch(`/account/action/${intent === "count" ? "match-count" : "preferences"}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error();
      if (intent === "count") {
        const { count } = await response.json();
        setFeedback(`${count} live roles match these choices.`);
      } else {
        setFeedback("Preferences saved.");
        router.push(saved ? "/account/for-you/" : "/account/profile/?tab=personal&onboarding=about");
        router.refresh();
      }
    } catch {
      setFeedback("The local service could not complete this request. Your choices are still here.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {groups.map(({ key, title, all }) => (
        <fieldset key={key} disabled={busy} className="rounded-[18px] border border-acd-border bg-white p-4">
          <legend className="px-1 font-serif text-2xl">{title}</legend>
          <button type="button" className="mb-3 min-h-11 rounded-lg border border-acd-border-green px-3 font-semibold text-acd-green" aria-pressed={options[key].length > 0 && options[key].every(value => draft[key].includes(value))}
            onClick={() => { setDraft(previous => ({ ...previous, [key]: options[key].every(value => previous[key].includes(value)) ? [] : [...options[key]] })); setFeedback(""); }}>{all}</button>
          {key === "countries" && <label className="mb-3 block text-sm font-semibold">Search countries
            <input type="search" value={search} onChange={event => setSearch(event.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-acd-control px-3" />
          </label>}
          <div className={`grid gap-2 sm:grid-cols-2 ${key === "countries" ? "max-h-72 overflow-auto" : ""}`}>
            {options[key].filter(value => key !== "countries" || value.toLowerCase().includes(search.trim().toLowerCase())).map(value => {
              const area = key === "careerInterests" ? CAREER_AREAS.find(item => item.id === value) : undefined;
              return <label key={value} className="flex min-h-11 items-center gap-3 rounded-xl border border-acd-border p-3 has-checked:border-acd-border-green has-checked:bg-acd-green-pale">
                <input type="checkbox" checked={draft[key].includes(value)} onChange={event => {
                  const checked = event.target.checked;
                  setDraft(previous => ({ ...previous, [key]: checked ? [...previous[key], value] : previous[key].filter(item => item !== value) }));
                  setFeedback("");
                }} />
                <span>{area?.label ?? value}</span>
              </label>;
            })}
          </div>
        </fieldset>
      ))}
      <fieldset disabled={busy} className="rounded-[18px] border border-acd-border bg-white p-4">
        <legend className="px-1 font-serif text-2xl">Email alerts</legend>
        <p className="mb-2 text-sm text-acd-muted">Delivery is simulated in this local session.</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {([["daily", "Daily"], ["weekly", "Weekly"], ["off", "No email alerts"]] as const).map(([value, label]) =>
            <label key={value} className="flex min-h-11 items-center gap-2 rounded-xl border border-acd-border p-3 has-checked:bg-acd-green-pale">
              <input type="radio" name="alerts" checked={draft.alerts === value} onChange={() => { setDraft(previous => ({ ...previous, alerts: value })); setFeedback(""); }} /> {label}
            </label>
          )}
        </div>
      </fieldset>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t border-acd-border bg-acd-surface p-3">
        <p role="status" className="mr-auto text-sm text-acd-muted">{feedback}</p>
        <button type="button" disabled={busy} className="min-h-11 px-2 font-semibold text-acd-green" onClick={() => { setDraft(initial); setFeedback(""); }}>Discard</button>
        <button type="submit" value="count" disabled={busy} className="min-h-11 rounded-lg border border-acd-control px-3">Check matches</button>
        <button type="submit" value="save" disabled={busy} className={primary}>{busy ? "Working…" : "Save preferences"}</button>
      </div>
    </form>
  );
}
