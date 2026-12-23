"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import CareerAreaFilter from "./CareerAreaFilter";
import FilterOption from "./JobFilterOption";
import { CAREER_AREAS, CAREER_FILTER_OPTIONS, careerFilterLabel, toggleCareerSelection } from "@/data/career-taxonomy";
import { addedWithin, localCalendarDay, newestJobs, publicationDay, visibleOnBoard } from "@/lib/job-freshness";
import { CANDIDATE_COUNTRIES, candidateCountryMatchKey } from "../../tools/acd/backend/candidate-locations";
import type { Opportunity } from "@/types";
import BeehiivNewsletterSection from "./BeehiivNewsletterSection";
import CompactJobCard from "./CompactJobCard";
import { BoardBookmarkPrompt, useBoardBookmarks } from "@/app/account/BoardBookmarks";
import { trackFilterUsed, trackSearchUsed } from "@/lib/analytics";
import {
  filterJobsForBoard,
  getJobBoardRecoverySuggestions,
  getJobFilterCounts,
  type JobBoardFilterKey,
  type JobBoardFilters as Filters,
  type JobFilterCounts,
} from "@/lib/job-filters";
import {
  consumeJobBoardScrollPosition,
  EMPTY_JOB_BOARD_FILTERS,
  parseJobBoardState,
  serializeJobBoardState,
  type JobBoardSort,
} from "@/lib/job-board-state";

interface FilterDropdownProps {
  label: string;
  icon: React.ReactNode;
  options: string[];
  allLabel: string;
  selected: string[];
  counts: JobFilterCounts;
  onToggle: (value: string) => void;
  onClear: () => void;
  className?: string;
}

function FilterDropdown({
  label,
  icon,
  options,
  allLabel,
  selected,
  counts,
  onToggle,
  onClear,
  className,
}: FilterDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!isOpen) return;
    function handleClick(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    const handleEscape = (event: KeyboardEvent) => {if(event.key === "Escape"){setIsOpen(false);ref.current?.querySelector("button")?.focus()}};
    document.addEventListener("keydown", handleEscape);
    document.addEventListener("mousedown", handleClick);
    return () => {document.removeEventListener("mousedown", handleClick);document.removeEventListener("keydown",handleEscape)};
  }, [isOpen]);

  const hasSelection = selected.length > 0;
  const displayLabel =
    selected.length === 0
      ? label
      : selected.length === 1
        ? selected[0]
        : `${label} · ${selected.length}`;

  return (
    <div
      ref={ref}
      className={`relative w-full sm:min-w-0 lg:flex-1 lg:min-w-[160px] ${className ?? ""}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOpen(false);
      }}
    >
      <button
        type="button"
        aria-controls={menuId}
        aria-expanded={isOpen}
        aria-label={`${label}: ${selected.length ? selected.join(", ") : allLabel}`}
        onClick={() => setIsOpen((value) => !value)}
        className={`jobs-filter-trigger w-full flex items-center justify-between gap-[10px] bg-white border-[1.5px] ${
          hasSelection
            ? "border-acd-border-hover text-acd-green"
            : "border-acd-border-light text-acd-navy"
        } rounded-[12px] px-[15px] py-[13px] text-[14px] font-medium cursor-pointer font-sans hover:border-acd-border-hover transition-colors`}
      >
        <span className="flex items-center gap-[10px] min-w-0">
          {icon}
          <span className="whitespace-normal text-left leading-5 sm:truncate">
            {displayLabel}
          </span>
        </span>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#9AA6AB"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`shrink-0 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {isOpen && (
        <div
          id={menuId}
          role="group"
          aria-label={`${label} filters`}
          className="jobs-filter-menu absolute top-[calc(100%+8px)] left-0 right-0 bg-white border border-acd-border-dropdown rounded-[14px] shadow-[0_14px_34px_-16px_rgba(20,43,63,0.22)] p-[7px] z-50 max-h-[300px] overflow-auto"
          style={{ minWidth: "100%" }}
        >
          <FilterOption
            label={allLabel}
            count={counts.all}
            selected={selected.length === 0}
            onToggle={onClear}
          />
          {options.map((option) => (
            <FilterOption
              key={option}
              label={option}
              count={counts.options[option] ?? 0}
              selected={selected.includes(option)}
              onToggle={() => onToggle(option)}
              disabled={(counts.options[option] ?? 0) === 0 && !selected.includes(option)}
            />
          ))}
        </div>
      )}
    </div>
  );
}


function ActiveChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-[7px] bg-acd-chip-bg text-acd-chip-text text-[13px] font-semibold pl-[13px] pr-2 py-[6px] rounded-full">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label}`}
        className="jobs-chip-remove w-8 h-8 flex items-center justify-center border-0 bg-acd-chip-remove rounded-full cursor-pointer text-acd-chip-text p-0 hover:bg-acd-border-hover transition-colors"
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        >
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </button>
    </span>
  );
}

const RegionIcon = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#16522A" strokeWidth="1.6">
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18" />
    <path d="M12 3c2.6 2.8 2.6 15.2 0 18M12 3c-2.6 2.8-2.6 15.2 0 18" />
  </svg>
);

const CountryIcon = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#16522A" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 21s-6-5.2-6-10a6 6 0 1112 0c0 4.8-6 10-6 10z" />
    <circle cx="12" cy="11" r="2.2" />
  </svg>
);

const ExpIcon = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#16522A" strokeWidth="2" strokeLinecap="round">
    <path d="M5 20V11M12 20V4M19 20v-6" />
  </svg>
);

const LangIcon = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#16522A" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 6h8M8 4v2c0 4-1.8 6.6-4 8M5 9c.7 2 2.4 3.4 4.5 4.2" />
    <path d="M13 20l4-9 4 9M14.6 16.4h4.8" />
  </svg>
);

const FILTER_LABELS: Record<JobBoardFilterKey, string> = {
  region: "region",
  country: "country",
  roleType: "role type",
  career: "career area",
  experience: "experience",
  language: "language",
};

interface JobsBoardProps {
  careerPreview?: boolean;
  explore: React.ReactNode;
  jobs: Opportunity[];
  regions: string[];
  countries: string[];
  roleTypes: string[];
  experienceBuckets: string[];
  languages: string[];
  initialToday: string;
}

function sortJobs(jobs: Opportunity[], sort: JobBoardSort) {
  if (sort === "recent") return newestJobs(jobs);
  if (sort === "deadline") {
    return [...jobs].sort((left, right) =>
      (publicationDay(left.deadlineDate) ?? Infinity) - (publicationDay(right.deadlineDate) ?? Infinity));
  }
  return jobs;
}

function JobsSearch({ search, onChange, personal = false }: {
  search: string;
  onChange: (value: string) => void;
  personal?: boolean;
}) {
  return <div className="jobs-search relative">
    <span aria-hidden="true" className="absolute left-6 top-1/2 -translate-y-1/2 text-acd-green flex">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="11" cy="11" r="7" />
        <path d="M21 21l-4.3-4.3" />
      </svg>
    </span>
    <input
      type="search"
      value={search}
      aria-label={personal ? "Search within your matches" : "Search jobs, companies or keywords"}
      onChange={event => onChange(event.target.value)}
      placeholder={personal ? "Search within your matches" : "Search job title, company or keyword"}
      className="w-full border-[1.5px] border-acd-border-light bg-white rounded-[16px] py-[21px] pl-[60px] pr-6 text-[17px] text-acd-navy font-sans outline-none shadow-[0_1px_2px_rgba(20,43,63,0.04)] focus:border-acd-border-hover transition-colors"
    />
  </div>;
}

function JobsSort({ sort, onChange }: { sort: JobBoardSort; onChange: (sort: JobBoardSort) => void }) {
  return <label className="flex items-center gap-2 text-sm text-acd-muted">
    Sort by
    <select
      className="min-h-11 rounded-[10px] border border-acd-control bg-white px-3 text-acd-navy"
      value={sort}
      onChange={event => onChange(event.target.value as JobBoardSort)}
    >
      <option value="curated">Curated</option>
      <option value="recent">Most recent</option>
      <option value="deadline">Deadline</option>
    </select>
  </label>;
}

function ForYouResults({ feed, today, bookmark, showAll, careerPreview, experienceBuckets }: {
  feed: NonNullable<ReturnType<typeof useBoardBookmarks>["matches"]>;
  today: string;
  bookmark: (job: Opportunity) => React.ComponentProps<typeof CompactJobCard>["bookmark"];
  showAll: () => void;
  careerPreview: boolean;
  experienceBuckets: readonly string[];
}) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<JobBoardSort>("curated");
  const [limit, setLimit] = useState(25);
  const { careerInterests, countries, experience } = feed.preferences;
  const areas = CAREER_AREAS.filter(area => careerInterests.includes(area.id) ||
    area.subcategories.some(type => careerInterests.includes(type.id)));
  const countryKeys = new Set(countries.map(candidateCountryMatchKey));
  const summary = [
    CAREER_AREAS.every(area => careerInterests.includes(area.id)) ? "All career areas"
      : `${areas.length} career ${areas.length === 1 ? "area" : "areas"}`,
    CANDIDATE_COUNTRIES.every(country => countryKeys.has(candidateCountryMatchKey(country))) ? "All African markets"
      : `${countryKeys.size} ${countryKeys.size === 1 ? "country" : "countries"}`,
    experienceBuckets.every(level => experience.includes(level)) ? "All experience levels"
      : experience.length <= 3 ? experience.join(" · ") : `${experience.length} experience levels`,
  ].filter(Boolean);
  const edit = "/account/profile/?tab=preferences";
  const matches = sortJobs(filterJobsForBoard(feed.jobs, EMPTY_JOB_BOARD_FILTERS, search, careerPreview), sort);
  const searching = Boolean(search.trim());

  return <>
    <JobsSearch search={search} onChange={value => { setSearch(value); setLimit(25); }} personal />
    <div className="jobs-match-summary">
      <div>
        <h2>Your preferences</h2>
        <ul aria-label="Selected preferences">
          {summary.map(value => <li key={value}>{value}</li>)}
        </ul>
      </div>
      <Link href={edit} className="jobs-match-action">Edit preferences</Link>
    </div>
    <div className="jobs-resultsbar">
      <p role="status" className="font-semibold">
        {matches.length} {matches.length === 1 ? "role matches" : "roles match"} {searching ? "your search" : "your preferences"}
      </p>
      <JobsSort sort={sort} onChange={value => { setSort(value); setLimit(25); }} />
    </div>
    {matches.length ? <>
      <div className="jobs-list">
        {matches.slice(0, limit).map(job => <CompactJobCard key={job.id} job={job} today={today} careerPreview={careerPreview} bookmark={bookmark(job)} />)}
      </div>
      <div className="jobs-pagination">
        <p aria-live="polite">Showing {Math.min(limit, matches.length)} of {matches.length} roles</p>
        {limit < matches.length && <button type="button" onClick={() => setLimit(current => current + 25)}>Show more jobs</button>}
      </div>
    </> : <div className="jobs-match-empty">
      <h2>{searching ? "No roles match this search" : "No new opportunities match your preferences right now"}</h2>
      <p>{searching ? "Try a different search within your matches." : "Broaden your preferences or explore every live role without changing them."}</p>
      <div>
        {searching ? <button type="button" className="jobs-match-action primary" onClick={() => setSearch("")}>Clear search</button>
          : <Link href={edit} className="jobs-match-action primary">Edit preferences</Link>}
        <button type="button" className="jobs-match-action" onClick={showAll}>Explore all jobs</button>
      </div>
    </div>}
  </>;
}

export default function JobsBoard({
  careerPreview = false,
  explore,
  jobs,
  regions,
  countries,
  roleTypes,
  experienceBuckets,
  languages,
  initialToday,
}: JobsBoardProps) {
  const bookmarks = useBoardBookmarks();
  const reviewCount = jobs.filter(j => j.id.startsWith("review:")).length;
  const [draftsOnly, setDraftsOnly] = useState(false);
  const [allSelected, setAllSelected] = useState(reviewCount > 0);
  const forYouTab = useRef<HTMLButtonElement>(null);
  const allJobsTab = useRef<HTMLButtonElement>(null);
  const personalViews = bookmarks.access === "candidate";
  const showingMatches = personalViews && !allSelected;
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(EMPTY_JOB_BOARD_FILTERS);
  const [today, setToday] = useState(initialToday);
  const [addedDays, setAddedDays] = useState(0);
  const [sort, setSort] = useState<JobBoardSort>("curated");
  const [limit, setLimit] = useState(25);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [urlStateReady, setUrlStateReady] = useState(false);
  const restoredScrollRef = useRef(false);

  const activeJobs = useMemo(
    () => jobs.filter((job) => visibleOnBoard(job, today) && (!draftsOnly || job.id.startsWith("review:"))),
    [jobs, today, draftsOnly]
  );

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const parsed = parseJobBoardState(new URLSearchParams(window.location.search), {
        regions,
        countries,
        roleTypes,
        experienceBuckets,
        languages,
      });
      setSearch(parsed.search);
      setFilters(parsed.filters);
      setSort(parsed.sort);
      const params = new URLSearchParams(window.location.search);
      if (reviewCount && params.get("view") === "drafts") setDraftsOnly(true);
      if (params.getAll("career").includes("unclassified") && !parsed.filters.career?.length) setAllSelected(true);
      setAddedDays([7,14].includes(Number(params.get("added"))) ? Number(params.get("added")) : 0);
      setLimit(Math.min(jobs.length || 25, Math.max(25, Number(params.get("shown")) || 25)));
      if (!careerPreview) setToday(localCalendarDay());
      setUrlStateReady(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [careerPreview, countries, experienceBuckets, languages, regions, roleTypes, jobs.length, reviewCount]);

  useEffect(() => {
    if (!urlStateReady) return;
    const params = serializeJobBoardState({ search, filters, sort });
    if (draftsOnly) params.set("view", "drafts");
    if (addedDays) params.set("added", String(addedDays));
    if (limit > 25) params.set("shown", String(limit));
    const queryString = params.toString();
    const nextUrl = `${window.location.pathname}${queryString ? `?${queryString}` : ""}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, "", nextUrl);
    }
  }, [filters, search, sort, addedDays, limit, urlStateReady, draftsOnly]);

  const toggle = useCallback(
    (key: JobBoardFilterKey, value: string) => {
      setLimit(25);
      setFilters((previous) => {
        const selected = previous[key] ?? [];
        return {
          ...previous,
          [key]: key === "career" ? toggleCareerSelection(selected, value) : selected.includes(value)
            ? selected.filter((item) => item !== value)
            : [...selected, value],
          ...(key === "career" ? { roleType: [] } : {}),
        };
      });
      trackFilterUsed(key, value, "Jobs");
    },
    []
  );

  const clearFilter = useCallback((key: JobBoardFilterKey) => {
    setLimit(25);
    setFilters((previous) => ({ ...previous, [key]: [] }));
  }, []);

  const clearAll = useCallback(() => {
    setLimit(25);
    setAddedDays(0);
    setFilters(EMPTY_JOB_BOARD_FILTERS);
    setSearch("");
  }, []);

  const removeChip = useCallback((key: JobBoardFilterKey, value: string) => {
    setLimit(25);
    setFilters((previous) => ({
      ...previous,
      [key]: (previous[key] ?? []).filter((item) => item !== value),
    }));
  }, []);

  const dateJobs = useMemo(() => activeJobs.filter(job => addedWithin(job, addedDays, today)), [activeJobs, addedDays, today]);
  const filtered = useMemo(() => filterJobsForBoard(dateJobs, filters, search, careerPreview), [dateJobs, filters, search, careerPreview]);

  const sorted = useMemo(() => sortJobs(filtered, sort), [filtered, sort]);

  useEffect(() => {
    if (!urlStateReady || restoredScrollRef.current) return;
    const currentPathAndSearch = `${window.location.pathname}${window.location.search}`;
    const scrollY = consumeJobBoardScrollPosition(currentPathAndSearch);
    if (scrollY === null) return;

    restoredScrollRef.current = true;
    const timer = window.setTimeout(() => {
      window.scrollTo({ top: scrollY, behavior: "auto" });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [filtered.length, urlStateReady]);

  const resultCountRef = useRef(0);
  useEffect(() => {
    resultCountRef.current = filtered.length;
  });

  useEffect(() => {
    const searchQuery = search.trim();
    if (!searchQuery) return;
    const timer = window.setTimeout(() => {
      trackSearchUsed(searchQuery.length, "Jobs", resultCountRef.current);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [search]);

  const filterCounts = useMemo(
    () => ({
      region: getJobFilterCounts(dateJobs, filters, search, "region", regions, careerPreview),
      country: getJobFilterCounts(
        dateJobs,
        filters,
        search,
        "country",
        countries,
        careerPreview
      ),
      career: getJobFilterCounts(dateJobs, filters, search, "career", CAREER_FILTER_OPTIONS.filter(id => id !== "unclassified"), careerPreview),
      experience: getJobFilterCounts(
        dateJobs,
        filters,
        search,
        "experience",
        experienceBuckets,
        careerPreview
      ),
      language: getJobFilterCounts(
        dateJobs,
        filters,
        search,
        "language",
        languages,
        careerPreview
      ),
    }),
    [
      dateJobs,
      careerPreview,
      countries,
      experienceBuckets,
      filters,
      languages,
      regions,
      search,
    ]
  );

  const recoverySuggestions = useMemo(
    () => getJobBoardRecoverySuggestions(dateJobs, filters, search, careerPreview),
    [dateJobs, filters, search, careerPreview]
  );

  const query = search.trim().toLowerCase();
  const anyFilter =
    Object.values(filters).some((values) => (values?.length ?? 0) > 0) || query.length > 0 || addedDays > 0;
  const chips: { key: JobBoardFilterKey; value: string }[] = [];
  (Object.keys(filters) as JobBoardFilterKey[]).forEach((key) => {
    (filters[key] ?? []).forEach((value) => chips.push({ key, value }));
  });

  const applyRecoverySuggestion = (key: JobBoardFilterKey | "search") => {
    if (key === "search") {
      setLimit(25);
      setSearch("");
      return;
    }
    clearFilter(key);
  };

  const bookmarkFor = (job: Opportunity) => bookmarks.access && !job.id.startsWith("review:") ? {
    saved: bookmarks.states?.[job.id]?.saved ?? false,
    disabled: (personalViews && !bookmarks.states) || bookmarks.waiting !== null || Boolean(bookmarks.states?.[job.id]?.archived),
    toggle: () => { void bookmarks.toggle(job); },
  } : undefined;

  function selectView(all: boolean) {
    if (!all) setDraftsOnly(false);
    setAllSelected(all);
    (all ? allJobsTab : forYouTab).current?.focus();
  }

  return (
    <section className="jobs-page">
      <div className="jobs-hero">
        <p className="jobs-eyebrow">Africa Finance &amp; Investment Careers</p>
        <h1>Curated Africa finance &amp; investment opportunities</h1>
        <p className="jobs-description">Private equity, investment banking, infrastructure, development finance, corporate strategy &amp; more.</p>
      </div>

      {reviewCount > 0 && !showingMatches && <aside className="my-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-950">
        <span><strong>Reviewer preview</strong> · {reviewCount} unpublished drafts · Excluded from alerts</span>
        <div className="flex items-center gap-4">
          <button type="button" aria-pressed={draftsOnly} className="cursor-pointer font-semibold underline underline-offset-4"
            onClick={() => { clearAll(); setDraftsOnly(!draftsOnly); }}>
            {draftsOnly ? "Show full board" : "Show drafts only"}
          </button>
          <Link href="/research-preview/" className="underline underline-offset-4">Research review</Link>
        </div>
      </aside>}
      {personalViews && <div className="jobs-view-tabs" role="tablist" aria-label="Jobs views" onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        selectView(event.key === "End" || (event.key !== "Home" && showingMatches));
      }}>
        <button type="button" role="tab" ref={forYouTab} id="jobs-for-you-tab" aria-controls="jobs-for-you"
          aria-selected={showingMatches} tabIndex={showingMatches ? 0 : -1} onClick={() => selectView(false)}>
          For You {bookmarks.matches && <span>{bookmarks.matches.jobs.length}</span>}
        </button>
        <button type="button" role="tab" ref={allJobsTab} id="jobs-all-tab" aria-controls="jobs-all"
          aria-selected={!showingMatches} tabIndex={showingMatches ? -1 : 0} onClick={() => selectView(true)}>
          {draftsOnly ? "Research drafts" : "All Jobs"} <span>{activeJobs.length}</span>
        </button>
      </div>}

      {bookmarks.selected && <BoardBookmarkPrompt role={bookmarks.selected}
        setupNext={bookmarks.setupNext} onClose={bookmarks.dismiss} />}
      <p role="status" className={bookmarks.notice ? "mb-3 text-sm font-medium text-acd-green" : "sr-only"}>{bookmarks.notice}</p>

      {personalViews && <div role="tabpanel" id="jobs-for-you" aria-labelledby="jobs-for-you-tab" hidden={!showingMatches}>
        {showingMatches && (bookmarks.matches ? <ForYouResults feed={bookmarks.matches} today={today} experienceBuckets={experienceBuckets}
          bookmark={bookmarkFor} careerPreview={careerPreview} showAll={() => selectView(true)} />
          : bookmarks.matches === null ? <p role="alert" className="jobs-match-empty">Your matches are temporarily unavailable. <button type="button" className="jobs-match-action" onClick={() => selectView(true)}>Explore all jobs</button></p>
            : <p role="status">Loading your matches…</p>)}
      </div>}

      <div id={personalViews ? "jobs-all" : undefined} role={personalViews ? "tabpanel" : undefined}
        aria-labelledby={personalViews ? "jobs-all-tab" : undefined} hidden={showingMatches}>
      {!showingMatches && <>
      <JobsSearch search={search} onChange={value => { setLimit(25); setSearch(value); }} />

      <button type="button" className="jobs-filter-toggle" aria-expanded={filtersOpen} aria-controls="jobs-filters" onClick={()=>setFiltersOpen(!filtersOpen)}>Filters {chips.length + (addedDays ? 1 : 0) > 0 && <span>({chips.length + (addedDays ? 1 : 0)})</span>}</button>
      <div id="jobs-filters" className={`jobs-filters ${filtersOpen ? "is-open" : ""}`}>
        <FilterDropdown
          label="Region"
          icon={RegionIcon}
          options={regions}
          allLabel="All regions"
          selected={filters.region}
          counts={filterCounts.region}
          onToggle={(value) => toggle("region", value)}
          onClear={() => clearFilter("region")}
        />
        <FilterDropdown
          label="Country"
          icon={CountryIcon}
          options={countries}
          allLabel="All countries"
          selected={filters.country}
          counts={filterCounts.country}
          onToggle={(value) => toggle("country", value)}
          onClear={() => clearFilter("country")}
        />
        <CareerAreaFilter
          selected={filters.career ?? []}
          counts={filterCounts.career}
          onToggle={(value) => toggle("career", value)}
          onClear={() => { clearFilter("career"); clearFilter("roleType"); }}
        />
        <FilterDropdown
          label="Experience"
          icon={ExpIcon}
          options={experienceBuckets}
          allLabel="All experience levels"
          selected={filters.experience}
          counts={filterCounts.experience}
          onToggle={(value) => toggle("experience", value)}
          onClear={() => clearFilter("experience")}
        />
        <FilterDropdown
          label="Language"
          icon={LangIcon}
          options={languages}
          allLabel="All languages"
          selected={filters.language}
          counts={filterCounts.language}
          onToggle={(value) => toggle("language", value)}
          onClear={() => clearFilter("language")}
        />
        <select className="jobs-added" aria-label="Date added" value={addedDays} onChange={e=>{setLimit(25);setAddedDays(Number(e.target.value))}}><option value={0}>Any time</option><option value={7}>Last 7 days</option><option value={14}>Last 14 days</option></select>
      </div>


      {chips.length > 0 && (
        <div className="mt-[14px] flex flex-wrap gap-2 items-center">
          {chips.map(({ key, value }) => (
            <ActiveChip
              key={`${key}:${value}`}
              label={key === "career" ? careerFilterLabel(value) : value}
              onRemove={() => removeChip(key, value)}
            />
          ))}
        </div>
      )}

      <div className="jobs-resultsbar">
        <div className="flex items-center gap-[14px]">
          <p role="status" aria-live="polite" aria-atomic="true" className="m-0 text-[16px] font-semibold text-acd-navy flex items-center gap-[9px]">
            {anyFilter
              ? `${filtered.length} matching ${filtered.length === 1 ? "role" : "roles"}`
              : reviewCount && !showingMatches
                ? `${activeJobs.length} ${draftsOnly ? "unpublished drafts" : "roles including drafts"}`
                : `${activeJobs.length} live roles`}
            <span className="w-[7px] h-[7px] rounded-full bg-acd-green inline-block" />
          </p>
          {anyFilter && (
            <button
              type="button"
              onClick={clearAll}
              className="jobs-clear bg-transparent border-0 cursor-pointer font-sans text-[14px] text-acd-dim underline underline-offset-[3px] p-0 hover:text-acd-green transition-colors"
            >
              Clear all
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {addedDays > 0 && <ActiveChip label={`Last ${addedDays} days`} onRemove={() => { setLimit(25); setAddedDays(0); }} />}
          <JobsSort sort={sort} onChange={value => { setSort(value); setLimit(25); }} />
        </div>
      </div>

      <div className="jobs-list">
        {filtered.length > 0 ? (
          sorted.slice(0,limit).map((job, index) => (
            <Fragment key={job.id}>
              <CompactJobCard job={job} today={today} careerPreview={careerPreview} bookmark={bookmarkFor(job)} />
              {index === 7 && <BeehiivNewsletterSection />}
            </Fragment>
          ))
        ) : (
          <div className="rounded-[18px] border border-acd-border-card bg-white px-5 py-12 text-center text-acd-dimmer">
            <p className="m-0 font-serif text-[24px] text-acd-navy-mid">
              No roles match these filters
            </p>
            <p className="m-0 mt-2 text-[15px]">
              One search or filter may be too restrictive. Try a quick adjustment:
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              {recoverySuggestions.map((suggestion) => (
                <button
                  type="button"
                  key={suggestion.key}
                  onClick={() => applyRecoverySuggestion(suggestion.key)}
                  className="rounded-[10px] border border-acd-border-green bg-white px-4 py-2.5 text-[13.5px] font-semibold text-acd-green transition-colors hover:bg-acd-green hover:text-white"
                >
                  {suggestion.key === "search"
                    ? "Clear search"
                    : `Remove ${FILTER_LABELS[suggestion.key]} filter`}
                  {` · ${suggestion.count} roles`}
                </button>
              ))}
              <button
                type="button"
                onClick={clearAll}
                className="rounded-[10px] bg-acd-green px-4 py-2.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-acd-green-dark"
              >
                Clear filters
              </button>
            </div>
          </div>
        )}
      </div>

      {filtered.length > 0 && <div className="jobs-pagination"><p aria-live="polite">Showing {Math.min(limit,filtered.length)} of {filtered.length} roles</p>{limit < filtered.length && <button onClick={()=>setLimit(current=>current+25)}>Show more jobs</button>}</div>}
      </>}
      </div>
      <div className="jobs-explore">{explore}</div>

      <p className="mt-[30px] text-center text-[14px] text-acd-dimmer flex items-center justify-center gap-[9px]">
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#16522A"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
        Each role links to its employer or documented recruitment source.
      </p>
    </section>
  );
}
