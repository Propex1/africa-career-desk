"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CAREER_AREAS } from "@/data/career-taxonomy";
import type { Options, Preferences, Settings } from "./model";
import AlertPreview from "./AlertPreview";

const groups = [
  { key: "careerInterests", title: "Career interests", all: "All career areas" },
  { key: "countries", title: "Preferred countries", all: "All African markets" },
  { key: "experience", title: "Experience level", all: "All levels" },
] as const;

// The approved handoff groups these countries for selection. The API still receives country labels.
const countryRegions: Record<string, string[]> = {
  "North Africa": ["Algeria", "Egypt", "Libya", "Mauritania", "Morocco", "Tunisia"],
  "West Africa": ["Benin", "Burkina Faso", "Cabo Verde", "Côte d'Ivoire", "Gambia", "Ghana", "Guinea", "Guinea-Bissau", "Liberia", "Mali", "Niger", "Nigeria", "Senegal", "Sierra Leone", "Togo"],
  "Central Africa": ["Burundi", "Cameroon", "Central African Republic", "Chad", "Republic of the Congo", "DR Congo", "Equatorial Guinea", "Gabon", "São Tomé and Príncipe"],
  "East Africa": ["Comoros", "Djibouti", "Eritrea", "Ethiopia", "Kenya", "Madagascar", "Mauritius", "Rwanda", "Seychelles", "Somalia", "South Sudan", "Sudan", "Tanzania", "Uganda"],
  "Southern Africa": ["Angola", "Botswana", "Eswatini", "Lesotho", "Malawi", "Mozambique", "Namibia", "South Africa", "Zambia", "Zimbabwe"],
};
const countryKey = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[‘’]/g, "'");

const primary = "min-h-11 rounded-[10px] bg-acd-green px-4 font-semibold text-white disabled:opacity-50";

export default function PreferencesForm({ options, saved, onContinue }: {
  options: Options; saved: Preferences | null; onContinue?: (preferences: Preferences) => void;
}) {
  const [initial, setInitial] = useState<Options & { alerts: Preferences["alerts"] | "" }>(saved ?? { careerInterests: [], countries: [], experience: [], alerts: "" });
  const [draft, setDraft] = useState(initial);
  const [search, setSearch] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const valid = Boolean(draft.alerts) && groups.every(({ key }) => draft[key].length > 0);

  const selectedAreas = CAREER_AREAS.filter(area =>
    draft.careerInterests.includes(area.id) || area.subcategories.some(type => draft.careerInterests.includes(type.id)),
  );

  function replaceArea(area: (typeof CAREER_AREAS)[number], selection: string[]) {
    setDraft(previous => ({
      ...previous,
      careerInterests: [
        ...previous.careerInterests.filter(id => id !== area.id && !area.subcategories.some(type => type.id === id)),
        ...selection,
      ],
    }));
    setFeedback("");
  }

  const countrySearch = countryKey(search.trim());
  const visibleCountries = options.countries.filter(country => countryKey(country).includes(countrySearch));
  const visibleRegions = Object.entries(countryRegions).flatMap(([region, members]) => {
    const countries = options.countries.filter(country => members.some(member => countryKey(member) === countryKey(country)));
    return countries.length && countryKey(region).includes(countrySearch) ? [{ region, countries }] : [];
  });

  function toggleCountries(countries: string[], checked: boolean) {
    setDraft(previous => ({
      ...previous,
      countries: checked ? [...new Set([...previous.countries, ...countries])] : previous.countries.filter(value => !countries.includes(value)),
    }));
    setFeedback("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const intent = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    if (!valid || busy) {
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
        const { preferences } = await response.json() as Settings;
        setInitial(preferences);
        setDraft(preferences);
        setFeedback("Preferences saved.");
        if (onContinue) {
          onContinue(preferences);
          return;
        }
        router.push(saved ? "/" : "/account/profile/?tab=personal&onboarding=about");
        router.refresh();
      }
    } catch {
      setFeedback("The local service could not complete this request. Your choices are still here.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    {!onContinue && saved && initial.alerts && <AlertPreview frequency={initial.alerts} disabled={busy} onOptOut={() => {
      setInitial(previous => ({ ...previous, alerts: "off" }));
      setDraft(previous => ({ ...previous, alerts: "off" }));
    }} />}
    <form onSubmit={submit} className="space-y-4">
      {groups.map(({ key, title, all }) => (
        <fieldset key={key} disabled={busy} className="rounded-[18px] border border-acd-border bg-white p-4">
          <legend className="px-1 font-serif text-2xl">{title}</legend>
          <button type="button" className="mb-3 min-h-11 rounded-lg border border-acd-border-green px-3 font-semibold text-acd-green" aria-pressed={options[key].length > 0 && options[key].every(value => draft[key].includes(value))}
            onClick={event => {
              const clear = event.currentTarget.getAttribute("aria-pressed") === "true";
              setDraft(previous => ({ ...previous, [key]: clear ? [] : [...options[key]] }));
              setFeedback("");
            }}>{all}</button>
          {key === "countries" && <details className="rounded-xl border border-acd-border">
            <summary className="min-h-11 cursor-pointer px-3 py-3 font-medium">
              {draft.countries.length ? `${draft.countries.length} selected` : "Choose countries"}
            </summary>
            <div className="px-3 pb-3">
              <label className="block text-sm font-semibold">Search countries
                <input type="search" value={search} onChange={event => setSearch(event.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-acd-control px-3" />
              </label>
              <div className="mt-2 max-h-72 overflow-auto">
                {visibleRegions.length > 0 && <div role="group" aria-label="Regions">
                  <p className="pt-2 text-xs font-semibold text-acd-muted">Regions</p>
                  {visibleRegions.map(({ region, countries }) => {
                    const selected = countries.filter(country => draft.countries.includes(country)).length;
                    return <label key={region} className="flex min-h-11 items-center gap-2 rounded-lg px-2 hover:bg-acd-green-pale">
                      <input type="checkbox" checked={selected === countries.length}
                        ref={element => { if (element) element.indeterminate = selected > 0 && selected < countries.length; }}
                        onChange={event => toggleCountries(countries, event.target.checked)} />
                      <span>{region}<small className="ml-2 text-acd-muted">{selected ? `${selected} of ` : ""}{countries.length} countries</small></span>
                    </label>;
                  })}
                </div>}
                {visibleCountries.length > 0 && <div role="group" aria-label="Countries">
                  <p className="pt-2 text-xs font-semibold text-acd-muted">Countries</p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {visibleCountries.map(value =>
                      <label key={value} className="flex min-h-11 items-center gap-2 rounded-lg px-2 hover:bg-acd-green-pale">
                        <input type="checkbox" checked={draft.countries.includes(value)}
                          onChange={event => toggleCountries([value], event.target.checked)} />
                        {value}
                      </label>
                    )}
                  </div>
                </div>}
                {!visibleCountries.length && !visibleRegions.length && <p className="py-3 text-sm text-acd-muted">No countries or regions match this search.</p>}
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 border-t border-acd-border pt-2">
                <span className="text-sm text-acd-muted">{draft.countries.length ? `${draft.countries.length} selected` : "None selected yet"}</span>
                <button type="button" className="min-h-11 rounded-lg border border-acd-control px-3 text-sm font-semibold text-acd-green"
                  onClick={event => {
                    const disclosure = event.currentTarget.closest("details");
                    if (disclosure) {
                      disclosure.open = false;
                      disclosure.querySelector("summary")?.focus();
                    }
                  }}>Done</button>
              </div>
            </div>
          </details>}
          {key !== "countries" && <div className="grid gap-2 sm:grid-cols-2">
            {options[key].map(value => {
              const area = key === "careerInterests" ? CAREER_AREAS.find(item => item.id === value) : undefined;
              return <label key={value} className="flex min-h-11 items-center gap-3 rounded-xl border border-acd-border p-3 has-checked:border-acd-border-green has-checked:bg-acd-green-pale">
                <input type="checkbox" checked={area ? selectedAreas.includes(area) : draft[key].includes(value)} onChange={event => {
                  const checked = event.target.checked;
                  if (area) {
                    replaceArea(area, checked ? [area.id] : []);
                    return;
                  }
                  setDraft(previous => ({ ...previous, [key]: checked ? [...previous[key], value] : previous[key].filter(item => item !== value) }));
                  setFeedback("");
                }} />
                <span>{area?.label ?? value}</span>
              </label>;
            })}
          </div>}
          {key === "careerInterests" && selectedAreas.length > 0 && <div className="mt-5 space-y-3">
            <p className="font-semibold">Narrow within your areas <span className="font-normal text-acd-muted">(optional)</span></p>
            {selectedAreas.map(area => {
              const children = area.subcategories.filter(type => draft.careerInterests.includes(type.id)).map(type => type.id);
              return <details key={area.id} className="rounded-xl border border-acd-border">
                <summary className="cursor-pointer px-3 py-3 font-medium">
                  {area.label} · {children.length ? `${children.length} selected` : "All role types"}
                </summary>
                <div className="grid gap-1 px-3 pb-3 sm:grid-cols-2">
                  {area.subcategories.map(type => <label key={type.id} className="flex min-h-11 items-center gap-2">
                    <input type="checkbox" checked={children.includes(type.id)} onChange={event => {
                      const next = event.target.checked ? [...children, type.id] : children.filter(id => id !== type.id);
                      replaceArea(area, next.length ? next : [area.id]);
                    }} />
                    {type.label}
                  </label>)}
                </div>
              </details>;
            })}
          </div>}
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
      <div className={`${onContinue ? "" : "sticky bottom-0 "}flex flex-wrap items-center justify-end gap-3 border-t border-acd-border bg-acd-surface p-3`}>
        <p role="status" className="mr-auto text-sm text-acd-muted">{feedback}</p>
        {!onContinue && <button type="button" disabled={busy} className="min-h-11 px-2 font-semibold text-acd-green" onClick={() => { setDraft(initial); setFeedback(""); }}>Discard</button>}
        <button type="submit" value="count" disabled={busy || Boolean(onContinue && !valid)} className="min-h-11 rounded-lg border border-acd-control px-3">Check matches</button>
        <button type="submit" value="save" disabled={busy || Boolean(onContinue && !valid)} className={primary}>{busy ? "Working…" : onContinue ? "Continue" : "Save preferences"}</button>
      </div>
    </form>
    </>
  );
}
