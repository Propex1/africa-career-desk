"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { Preferences } from "./model";

export default function AlertPreview({ frequency, disabled, onOptOut }: { frequency: Preferences["alerts"]; disabled: boolean; onOptOut: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const off = frequency === "off";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function optOut() {
    if (busy || disabled || off) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/account/action/opt-out/", { method: "POST", signal: AbortSignal.timeout(10_000) });
      if (!response.ok || (await response.json()).alerts !== "off") throw new Error();
      onOptOut();
    } catch {
      setError("We couldn’t turn off job alerts. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="my-4 rounded-xl border border-acd-border bg-white p-4">
    <h3 className="font-semibold">Job alerts</h3>
    <p className="my-2 text-sm text-acd-muted">{off ? "Job alerts are off." : `${frequency === "daily" ? "Daily" : "Weekly"} job alerts are on.`} These alerts are separate from the ACD newsletter.</p>
    <button type="button" disabled={disabled} className="min-h-11 text-sm font-semibold text-acd-green underline" onClick={() => dialog.current?.showModal()}>Preview a sample alert email</button>
    <dialog ref={dialog} aria-labelledby="alert-preview-title" onCancel={event => { if (busy) event.preventDefault(); }}
      className="m-auto w-[min(560px,calc(100%-32px))] max-h-[90dvh] rounded-[18px] border border-acd-border bg-white p-6 text-acd-navy backdrop:bg-acd-navy/50">
      <div className="flex items-start justify-between gap-4">
        <p className="text-sm font-semibold text-acd-muted">Sample email · illustrative · not sent</p>
        <button type="button" aria-label="Close alert preview" disabled={busy} className="min-h-11 min-w-11 rounded-lg border border-acd-border" onClick={() => dialog.current?.close()}>×</button>
      </div>
      <p className="my-3 text-sm">From Africa Career Desk</p>
      <h2 id="alert-preview-title" className="font-serif text-3xl">New opportunities matching your interests</h2>
      <p className="my-3">{off ? "An example of what a digest looks like if you turn job alerts back on." : `Your ${frequency} digest of roles published since your last alert.`}</p>
      <div className="my-4 rounded-xl border border-acd-border p-4">
        <p className="font-semibold">Investment Analyst</p>
        <p className="text-sm text-acd-muted">Illustrative role · Nairobi, Kenya</p>
      </div>
      <Link href="/account/for-you/" className="inline-flex min-h-11 items-center rounded-lg bg-acd-green px-3 text-sm font-semibold text-white">See all your matches</Link>
      <p className="my-3 text-sm text-acd-muted">You receive personalised job alerts when you opt in. The ACD newsletter is separate.</p>
      {off ? <p role="status" className="text-sm font-semibold">Job alerts are off. Your preferences, For You feed and newsletter are unchanged.</p> :
        <button type="button" disabled={busy} onClick={() => { void optOut(); }} className="min-h-11 text-sm font-semibold text-acd-green underline">
          {busy ? "Turning off alerts…" : "Unsubscribe from job alerts"}
        </button>}
      {error && <p role="alert" className="text-sm text-acd-caution">{error}</p>}
    </dialog>
  </div>;
}
