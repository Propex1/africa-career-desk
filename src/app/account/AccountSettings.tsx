"use client";

import Link from "next/link";
import { NewsletterRehearsalSettings } from "@/components/NewsletterRehearsal";
import { CANDIDATE_PASSWORD_MAX_LENGTH, CANDIDATE_PASSWORD_MIN_LENGTH } from "@/lib/candidate-password";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { discardBookmark } from "./bookmark-intent";
import { watchCandidateSession } from "./watch-candidate-session";
import ChangeEmail from "./ChangeEmail";

const actions = {
  "change-email": "Change email",
  "change-password": "Change password",
  "delete-user": "Delete your account?",
  "sign-out": "Log out",
} as const;
type Operation = keyof typeof actions;

const card = "rounded-[18px] border border-acd-border bg-white p-5 sm:p-6";
const button = "inline-flex min-h-11 items-center rounded-lg border border-acd-control px-3 font-semibold text-acd-green disabled:opacity-50";
const input = "mt-1 block min-h-11 w-full rounded-lg border border-acd-control px-3";

function SettingsRow({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-acd-border py-4">
    <div><p className="font-semibold">{title}</p><p className="break-all text-acd-muted">{detail}</p></div>
    {children}
  </div>;
}

export default function AccountSettings({ fixtureMode, ownerEmailMode, emailChangeEnabled }: {
  fixtureMode: boolean; ownerEmailMode: boolean; emailChangeEnabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const emailDialogOpen = useRef(false);
  const inFlight = useRef(false);
  const [email, setEmail] = useState<string | null>();
  const [operation, setOperation] = useState<Operation>("change-email");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const setEmailDialogOpen = useCallback((open: boolean) => { emailDialogOpen.current = open; }, []);

  useEffect(() => {
    if (fixtureMode) return;
    async function getAccount(signal: AbortSignal) {
      let verifiedEmail: string | null = null;
      try {
        const response = await fetch("/api/auth/get-session/", { cache: "no-store", signal });
        if (!response.ok) return;
        const result = await response.json();
        if (typeof result?.user?.email === "string") verifiedEmail = result.user.email;
      } catch {
        // Offer a reload if the authenticated session cannot be verified.
      } finally {
        if (!signal.aborted) setEmail(verifiedEmail);
      }
    }
    return watchCandidateSession(getAccount, () => {
      if (!emailDialogOpen.current) setEmail(undefined);
      setNotice("");
    }, { keepOnFocus: true });
  }, [fixtureMode]);

  function open(next: Operation) {
    setOperation(next);
    setConfirm("");
    setError("");
    setNotice("");
    dialog.current?.showModal();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || (operation === "delete-user" && confirm !== "DELETE")) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (name: string) => String(fields.get(name) ?? "");
    const address = value("email").trim();
    if (operation === "change-email" && !/^[^\s@]+@[^\s@]+\.invalid$/i.test(address)) {
      setError("Enter a local test email address ending in .invalid.");
      return;
    }
    const payload = {
      "change-email": { newEmail: address, callbackURL: "/account/settings/" },
      "change-password": {
        currentPassword: value("password"),
        newPassword: value("new-password"),
        revokeOtherSessions: true,
      },
      "delete-user": { password: value("password") },
      "sign-out": {},
    }[operation];
    inFlight.current = true;
    setBusy(true);
    setError("");
    if (operation === "sign-out") discardBookmark();
    try {
      const response = await fetch(`/api/auth/${operation}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        setError("We couldn’t complete the request. Check your details and try again.");
        return;
      }
      if (operation === "delete-user" || operation === "sign-out") {
        discardBookmark();
        window.location.assign("/");
        return;
      }
      form.reset();
      dialog.current?.close();
      setNotice(operation === "change-email"
        ? "Check the local test outbox for the confirmation link for your current email address."
        : "Password updated.");
    } catch {
      setError("The account service is unavailable. Try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const privacy = <section className={card}>
    <h2 className="font-serif text-2xl">Privacy</h2>
    <p className="mt-2">Your profile is private and never shown to employers.</p>
    <Link href="/account/profile/?tab=personal" className="mt-2 inline-flex min-h-11 items-center text-acd-green underline">Manage personal information</Link>
  </section>;
  if (fixtureMode) return <div className="space-y-4">
    <NewsletterRehearsalSettings />
    {privacy}
    <form method="post" action="/account/action/sign-out/" onSubmit={discardBookmark} className={card}>
      <p className="mb-3 text-acd-muted">This browser uses a disposable test identity.</p>
      <button type="submit" className={button}>Log out</button>
    </form>
  </div>;
  if (email === undefined) return <p role="status">Loading sign-in details…</p>;
  if (!email) return <p role="alert">We couldn’t verify your account details. <button type="button" className="underline" onClick={() => window.location.reload()}>Reload settings</button>.</p>;

  return <div className="space-y-4">
    {notice && <p role="status" className="rounded-xl bg-acd-green-pale p-4">{notice}</p>}
    <section className={card}>
      <h2 className="mb-3 font-serif text-2xl">Sign-in</h2>
      <SettingsRow title="Email address" detail={email}>
        {emailChangeEnabled ? <ChangeEmail key={email} currentEmail={email} onOpenChange={setEmailDialogOpen} />
          : !ownerEmailMode && <button type="button" className={button} onClick={() => open("change-email")}>Change email</button>}
      </SettingsRow>
      <SettingsRow title="Password" detail="Email and password sign-in">
        <button type="button" className={button} onClick={() => open("change-password")}>Change password</button>
      </SettingsRow>
    </section>
    <NewsletterRehearsalSettings />
    {privacy}
    <section className={card}>
      <h2 className="font-serif text-2xl">Delete account</h2>
      <p className="my-3">Permanently delete your account, saved jobs, preferences and profile. This can’t be undone. Applications you’ve made on employer sites aren’t affected.</p>
      <button type="button" className={button} onClick={() => open("delete-user")}>Delete account…</button>
    </section>
    <button type="button" className={button} onClick={() => open("sign-out")}>Log out</button>
    <dialog ref={dialog} aria-labelledby="settings-dialog-title" onCancel={event => {
      if (inFlight.current) event.preventDefault();
    }} onClose={() => dialog.current?.querySelector("form")?.reset()} className="m-auto w-[min(440px,calc(100%-32px))] rounded-2xl border border-acd-border bg-white p-6 text-acd-navy backdrop:bg-acd-navy/50">
      <h2 id="settings-dialog-title" className="font-serif text-3xl">{actions[operation]}</h2>
      <form key={operation} method="post" onSubmit={submit} className="mt-4 space-y-4">
        {operation === "delete-user" && <>
          <p>This permanently deletes your account, saved jobs, preferences, job alerts and profile.</p>
          <label className="block font-semibold">Type DELETE to confirm
            <input className={input} value={confirm} onChange={event => setConfirm(event.target.value)} autoComplete="off" required />
          </label>
        </>}
        {operation === "change-email" && <label className="block font-semibold">New email address
          <input name="email" type="email" autoComplete="email" className={input} required />
        </label>}
        {(operation === "change-password" || operation === "delete-user") &&
          <label className="block font-semibold">Current password
            <input name="password" type="password" autoComplete="current-password" className={input} required />
          </label>}
        {operation === "change-password" && <label className="block font-semibold">New password
          <input name="new-password" type="password" autoComplete="new-password" className={input}
            minLength={CANDIDATE_PASSWORD_MIN_LENGTH} maxLength={CANDIDATE_PASSWORD_MAX_LENGTH}
            placeholder={`At least ${CANDIDATE_PASSWORD_MIN_LENGTH} characters`} aria-describedby="new-password-guidance" required />
        </label>}
        {operation === "change-password" && <span id="new-password-guidance" className="sr-only">At least {CANDIDATE_PASSWORD_MIN_LENGTH} characters</span>}
        {error && <p role="alert" className="text-acd-caution">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy || (operation === "delete-user" && confirm !== "DELETE")}
            className={operation === "delete-user" ? "min-h-11 rounded-lg bg-red-800 px-3 font-semibold text-white disabled:opacity-50" : button}>
            {busy ? "Working…" : operation === "delete-user" ? "Delete account" : actions[operation]}
          </button>
          <button type="button" className={button} disabled={busy} onClick={() => dialog.current?.close()}>
            {operation === "delete-user" ? "Keep my account" : "Cancel"}
          </button>
        </div>
      </form>
    </dialog>
  </div>;
}
