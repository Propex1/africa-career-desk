"use client";

import { createContext, useContext, useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { watchCandidateSession } from "@/app/account/watch-candidate-session";

const NewsletterRehearsal = createContext<{
  enabled: boolean;
  scope: string | null;
  subscribed: boolean;
  setSubscribed: (subscribed: boolean) => void;
}>({ enabled: false, scope: null, subscribed: false, setSubscribed: () => {} });

export function NewsletterRehearsalProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const pathname = usePathname();
  const [session, setSession] = useState<{ pathname: string; scope: string } | null>(null);
  const [subscriber, setSubscriber] = useState<string | null>(null);
  const scope = enabled && session?.pathname === pathname ? session.scope : null;

  useEffect(() => {
    if (!enabled) return;
    return watchCandidateSession(async signal => {
      let scope: string | null = null;
      const options = { signal, cache: "no-store" } as const;
      try {
        const session = await fetch("/account/session/", options);
        if (session.ok) {
          const { state } = await session.json();
          if (state === "guest") scope = "guest";
          if (state === "candidate" || state === "setup") {
            const identity = await fetch("/api/auth/get-session/", options);
            if (identity.ok) {
              const details = await identity.json();
              if (typeof details?.user?.id === "string") scope = `candidate:${details.user.id}`;
            }
          }
        }
      } catch {
        // An unverified session cannot use the rehearsal.
      }
      if (signal.aborted) return;
      setSubscriber(current => current === scope ? current : null);
      setSession(scope ? { pathname, scope } : null);
    }, () => setSession(null));
  }, [enabled, pathname]);

  return <NewsletterRehearsal value={{
    enabled,
    scope,
    subscribed: scope !== null && scope === subscriber,
    setSubscribed: value => { if (scope) setSubscriber(value ? scope : null); },
  }}>{children}</NewsletterRehearsal>;
}

export function NewsletterRehearsalForm() {
  const { enabled, scope } = useContext(NewsletterRehearsal);
  if (!enabled) return null;
  return <RehearsalForm key={scope} />;
}

function RehearsalForm() {
  const { scope, subscribed, setSubscribed } = useContext(NewsletterRehearsal);
  const emailId = useId();
  const [error, setError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scope) return;
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.invalid$/i.test(email)) {
      setError("Enter a test email address ending in .invalid.");
      return;
    }
    event.currentTarget.reset();
    setError("");
    setSubscribed(true);
  }

  return <div className="max-w-[420px] sm:col-span-2 lg:col-span-1">
    <p className="text-sm font-semibold">The ACD newsletter</p>
    <p className="mt-1 mb-2.5 text-[13px] text-acd-muted">Selected jobs and career insights, weekly. No account needed.</p>
    {subscribed ? <p role="status" className="rounded-lg bg-acd-green-pale p-3 text-sm">
      <strong>Check your inbox</strong><br />Simulated confirmation. No email was sent.
    </p> : <form method="post" onSubmit={submit} noValidate>
      <fieldset disabled={!scope} className="flex min-w-0 flex-wrap items-start gap-2">
      <label htmlFor={emailId} className="sr-only">Newsletter email address</label>
      <input id={emailId} name="email" type="email" inputMode="email" autoComplete="off" placeholder="Your email address"
        aria-invalid={Boolean(error)} aria-describedby={error ? `${emailId}-error` : undefined}
        className="min-h-11 min-w-0 flex-[1_1_180px] rounded-[10px] border border-acd-control bg-white px-3 text-sm" />
      <button type="submit" className="min-h-11 rounded-[10px] bg-acd-green px-4 text-sm font-semibold text-white">Subscribe</button>
      {error && <p id={`${emailId}-error`} role="alert" className="basis-full text-sm text-acd-caution">{error}</p>}
      </fieldset>
    </form>}
    <p className="mt-2 text-xs text-acd-muted">Test only. Use a .invalid address.</p>
  </div>;
}

export function NewsletterRehearsalSettings() {
  const { enabled, scope, subscribed, setSubscribed } = useContext(NewsletterRehearsal);
  if (!enabled) return null;
  return <section className="rounded-[18px] border border-acd-border bg-white p-5 sm:p-6">
    <h2 className="mb-3 font-serif text-2xl">Newsletter</h2>
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-acd-border pt-4">
      <div className="max-w-[420px]">
        <p className="font-semibold">The ACD newsletter</p>
        <p className="text-sm text-acd-muted">A weekly editorial edition with selected jobs and career insights. Separate from your job alerts.</p>
      </div>
      <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold has-disabled:cursor-default has-disabled:opacity-60">
        <input type="checkbox" role="switch" aria-label="The ACD newsletter" disabled={!scope}
          checked={subscribed} onChange={event => setSubscribed(event.target.checked)} className="peer sr-only" />
        <span aria-hidden="true" className="relative h-[26px] w-11 shrink-0 rounded-full border border-acd-control bg-white
          after:absolute after:top-[3px] after:left-[3px] after:size-[18px] after:rounded-full after:bg-acd-control
          peer-checked:border-acd-green peer-checked:bg-acd-green peer-checked:after:translate-x-[18px] peer-checked:after:bg-white
          peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-acd-green
          motion-safe:transition-colors motion-safe:after:transition-transform" />
        <span aria-hidden="true">{subscribed ? "Subscribed" : "Not subscribed"}</span>
      </label>
    </div>
    <p className="mt-2 text-xs text-acd-muted">Simulated for this page session. No email is sent and job alerts are unchanged.</p>
  </section>;
}
