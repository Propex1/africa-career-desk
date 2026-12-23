"use client";

import { useEffect, useRef, useState } from "react";
import { setupDestination } from "./onboarding/paths";
import Link from "next/link";
import { clearBookmark, pendingBookmark, rememberBookmark } from "./bookmark-intent";
import type { Opportunity } from "@/types";
import { emptyJobState, type JobState, type TrackedJob } from "./model";

async function changeJob(opportunityId: string, state: JobState, requestKey: string) {
  const response = await fetch("/account/action/my-jobs/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ opportunityId, state, requestKey }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error();
  const result = await response.json() as JobState;
  window.dispatchEvent(new Event("acd:tracked-jobs-updated"));
  return result;
}

const action = "inline-flex min-h-11 items-center rounded-lg border border-acd-border-green px-3 text-sm font-semibold text-acd-green disabled:opacity-50";
const tabs = ["Saved", "Applied", "Archived"] as const;
const category = (job: JobState) => job.archived ? "Archived" : job.applied ? "Applied" : "Saved";

export function SaveOpportunity({ id, slug, title }: { id: string; slug: string; title: string }) {
  const [state, setState] = useState<JobState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const attempt = useRef("");
  const dialog = useRef<HTMLDialogElement>(null);
  const [access, setAccess] = useState<"guest" | "setup" | null>(null);
  const [setupNext, setSetupNext] = useState<string>();
  const [returnFailed, setReturnFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    async function load() {
      const session = await fetch("/account/session/", { signal, cache: "no-store" });
      if (!session.ok) return;
      const { state: sessionState, next } = await session.json();
      if (sessionState === "guest" || sessionState === "setup") {
        if (!signal.aborted) {
          setAccess(sessionState);
          if (sessionState === "setup") setSetupNext(setupDestination(next));
        }
        return;
      }
      if (sessionState !== "candidate") return;
      const response = await fetch(`/account/action/my-jobs/?id=${encodeURIComponent(id)}`, { signal, cache: "no-store" });
      if (!response.ok || signal.aborted) return;
      const current = await response.json() as JobState;
      if (signal.aborted) return;
      setState(current);
      const intent = pendingBookmark();
      if (intent?.id !== id || intent.slug !== slug) return;
      if (current.saved || current.archived) {
        clearBookmark(intent);
        return;
      }
      setBusy(true);
      try {
        const updated = await changeJob(id, { ...current, saved: true }, intent.requestKey);
        clearBookmark(intent);
        if (!signal.aborted) setState(updated);
      } catch {
        if (!signal.aborted) setError(true);
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    }
    void load().catch(() => {});

    return () => controller.abort();
  }, [id, slug]);
  function prepareBookmark() {
    const stored = rememberBookmark({ id, slug, title });
    setReturnFailed(!stored);
    return stored;
  }
  function withBookmark(event: { preventDefault(): void }) {
    if (!prepareBookmark()) event.preventDefault();
  }
  if (access) return <div className="mt-3">
    <button type="button" className={action} onClick={() => {
      setReturnFailed(false);
      dialog.current?.showModal();
    }}>Save role</button>
    <dialog ref={dialog} aria-labelledby="save-role-title"
      className="m-auto w-[min(440px,calc(100%-32px))] rounded-2xl border border-acd-border bg-white p-6 text-acd-navy backdrop:bg-acd-navy/50">
      <div className="flex items-start justify-between gap-2">
        <h2 id="save-role-title" className="font-serif text-3xl">Save this role for later</h2>
        <button type="button" className={action} aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
      </div>
      <p className="my-4">{access === "setup"
        ? "Finish setting up your account to save this role to My Jobs."
        : "Create a free account or log in to save this role to My Jobs."}</p>
      <div className="flex flex-wrap gap-2">
        {access === "guest" ? <>
        <Link href="/account/start/?mode=signup" className={action} onNavigate={withBookmark}>Create a free account</Link>
        <Link href="/account/start/?mode=login" className={action} onNavigate={withBookmark}>Log in</Link>
        </> : <button type="button" className={action} onClick={() => {
          if (setupNext && prepareBookmark()) window.location.assign(setupNext);
        }}>Continue setup</button>}
      </div>
      {returnFailed && <p role="alert">This browser couldn’t keep the bookmark. You can still save the role after setting up your account.</p>}
    </dialog>
  </div>;
  if (!state) return null;
  return <div className="mt-3 flex flex-wrap items-center gap-2">
    <button type="button" className={action} disabled={busy || state.archived} aria-pressed={state.saved} onClick={async () => {
      setBusy(true);
      setError(false);
      const pending = pendingBookmark();
      const intent = pending?.id === id && pending.slug === slug && !state.saved ? pending : null;
      const requestKey = intent?.requestKey ?? (attempt.current ||= crypto.randomUUID());
      try {
        setState(await changeJob(id, { ...state, saved: !state.saved }, requestKey));
        if (intent) clearBookmark(intent);
        attempt.current = "";
      } catch { setError(true); }
      finally { setBusy(false); }
    }}>{state.archived ? "Archived" : state.saved ? "Unsave role" : "Save role"}</button>
    <Link href="/account/my-jobs/" className={action}>My Jobs</Link>
    {error && <p role="alert" className="text-acd-caution">The change wasn’t confirmed. Retry.</p>}
  </div>;
}

export default function TrackedJobs({ entries, matches }: { entries: TrackedJob[]; matches?: Opportunity[] }) {
  const [rows, setRows] = useState(entries);
  const [tab, setTab] = useState<(typeof tabs)[number]>("Saved");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [undo, setUndo] = useState<{ id: string; state: JobState; opportunity: Opportunity | null } | null>(null);
  const pending = useRef<{ signature: string; key: string } | null>(null);
  async function update(id: string, state: JobState, opportunity: Opportunity | null, prior?: JobState) {
    setBusy(true);
    setNotice("");
    const signature = JSON.stringify({ id, state });
    if (pending.current?.signature !== signature) pending.current = { signature, key: crypto.randomUUID() };
    try {
      const result = await changeJob(id, state, pending.current.key);
      setRows(previous => [
        ...previous.filter(item => item.opportunityId !== id),
        ...(result.saved || result.applied ? [{ ...result, opportunityId: id, opportunity }] : []),
      ]);
      setUndo(prior ? { id, state: prior, opportunity } : null);
      pending.current = null;
      setNotice(prior ? "My Jobs updated." : "Change undone.");
    } catch {
      setNotice("The change wasn’t confirmed. Retry the same action.");
    } finally {
      setBusy(false);
    }
  }
  const visible = matches ?? rows.filter(row => category(row) === tab);
  return <>
    {!matches && <div aria-label="My Jobs views" className="mb-5 flex flex-wrap gap-2 border-b border-acd-border pb-3">
      {tabs.map(item => <button key={item} type="button" aria-pressed={tab === item} onClick={() => setTab(item)}
        className={`${action} ${tab === item ? "bg-acd-green-pale" : ""}`}>{item} ({rows.filter(row => category(row) === item).length})</button>)}
    </div>}
    {visible.length === 0 && <div className="rounded-[18px] border border-acd-border bg-white p-5">
      <p>{matches ? "No live roles match your preferences yet." : `No ${tab.toLowerCase()} roles yet.`}</p>
      <Link className={`${action} mt-3`} href={matches ? "/account/profile/" : "/"}>{matches ? "Manage preferences" : "Browse jobs"}</Link>
    </div>}
    <ul className="space-y-3">
      {visible.map(item => {
        const id = "opportunityId" in item ? item.opportunityId : item.id;
        const opportunity = "opportunityId" in item ? item.opportunity : item;
        const state = rows.find(row => row.opportunityId === id) ?? emptyJobState;
        const button = (label: string, next: JobState) => <button type="button" className={action} disabled={busy} onClick={() => void update(id, {
          saved: next.saved, applied: next.applied, archived: next.archived,
        }, opportunity, { saved: state.saved, applied: state.applied, archived: state.archived })}>{label}</button>;
        return <li key={id} className="flex flex-wrap items-start justify-between gap-3 rounded-[18px] border border-acd-border bg-white p-4">
          <div className="min-w-0">
            {opportunity ? <>
              <Link href={`/jobs/${opportunity.slug}/`} className="font-serif text-xl font-semibold text-acd-green">{opportunity.title}</Link>
              <p className="text-sm text-acd-muted">{opportunity.company}{opportunity.locationDisplay ? ` · ${opportunity.locationDisplay}` : ""}</p>
              {opportunity.deadlineDate && <p className="text-sm">Closes <time dateTime={opportunity.deadlineDate}>{opportunity.deadlineDate}</time></p>}
            </> : <p className="font-semibold">Role unavailable</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {matches ? (state.archived ? <Link href="/account/my-jobs/" className={action}>Archived in My Jobs</Link> : button(state.saved ? "Unsave" : "Save role", { ...state, saved: !state.saved })) : state.archived ? <>
              {button("Restore", { ...state, archived: false })}
              {button("Remove", emptyJobState)}
            </> : <>
              {opportunity && !state.applied && <a href={opportunity.applyUrl} target="_blank" rel="noreferrer" className={action}>Apply</a>}
              {opportunity && !state.applied && button("Mark as applied", { ...state, applied: true })}
              {state.applied && button("Undo applied", { ...state, applied: false })}
              {button("Archive", { ...state, archived: true })}
              {state.saved && !state.applied && button("Unsave", emptyJobState)}
            </>}
          </div>
        </li>;
      })}
    </ul>
    {notice && <div role="status" className="mt-4 flex items-center gap-3 rounded-xl bg-acd-navy p-3 text-white">
      {notice}{undo && <button className="min-h-11 px-2 font-semibold underline" disabled={busy} onClick={() => void update(undo.id, undo.state, undo.opportunity)}>Undo</button>}
    </div>}
  </>;
}
