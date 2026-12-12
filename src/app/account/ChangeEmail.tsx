"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CANDIDATE_PASSWORD_MAX_LENGTH } from "@/lib/candidate-password";
import { discardBookmark } from "./bookmark-intent";

type Phase = "start" | "current" | "new";
type Action = "status" | "start" | "confirm" | "resend" | "cancel";
const messages: Record<string, string> = {
  INVALID_EMAIL: "Enter a valid new email address.",
  SAME_EMAIL: "Enter an address different from your current email.",
  INVALID_PASSWORD: "That password is incorrect. Try your current password.",
  INVALID_CODE: "That code is incorrect. Check the email and try again.",
  CODE_EXPIRED: "That code has expired. Request a new code.",
  CODE_ATTEMPT_LIMIT: "This code has reached its attempt limit. Cancel the change and start again.",
  CHANGE_IN_PROGRESS: "An email change is already in progress. Finish or cancel it in the session where you started it.",
  CHANGE_EXPIRED: "This request is no longer active. Start a new email change.",
  CHANGE_UNAVAILABLE: "We couldn’t use that email address. Cancel the change and try a different address.",
  RESEND_COOLDOWN: "Please wait before requesting another code.",
  MAIL_LIMIT: "Email delivery has reached its temporary limit. Wait and try again.",
  RATE_LIMITED: "Too many requests. Wait a few minutes and try again.",
};
const button = "min-h-11 rounded-lg border border-acd-control px-3 font-semibold text-acd-green disabled:opacity-50";
const input = "mt-1 block min-h-11 w-full rounded-lg border border-acd-control px-3";

export default function ChangeEmail({ currentEmail, onOpenChange }: { currentEmail: string; onOpenChange: (open: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [phase, setPhase] = useState<Phase>("start");
  const [busy, setBusy] = useState<Action | null>(null);
  const [retryAt, setRetryAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [expired, setExpired] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loading = busy === "status";

  useEffect(() => {
    if (!loading && dialog.current?.open) field.current?.focus();
  }, [phase, loading]);
  useEffect(() => () => onOpenChange(false), [onOpenChange]);

  useEffect(() => {
    if (!retryAt) return;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) setRetryAt(0);
    };
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  function cooldown(value: unknown) {
    if (typeof value !== "number") return;
    const wait = Math.max(0, value);
    setSeconds(wait);
    setRetryAt(wait ? Date.now() + wait * 1000 : 0);
  }

  async function send(action: Action, fields: Record<string, string> = {}) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(action);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/auth/email-change/", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, action }),
        signal: AbortSignal.timeout(18_000),
      });
      const result = await response.json();
      cooldown(result.resendAfter);
      if (response.status === 401 || result.phase === "complete") {
        if (result.phase === "complete") {
          discardBookmark();
          window.location.replace("/account/start/?mode=login&emailChanged=1");
        } else window.location.replace("/account/start/?mode=login");
        return;
      }
      if (!response.ok) {
        if (result.code === "CHANGE_UPDATED") {
          setError("This request has moved to another step. Close and reopen Change email to continue.");
        } else setError(messages[result.code] ?? "We couldn’t complete this request. Try again.");
        if (result.code === "CHANGE_EXPIRED") setPhase("start");
        if (result.code === "CODE_ATTEMPT_LIMIT" || result.code === "CHANGE_UNAVAILABLE") setBlocked(true);
        if (result.code === "CODE_EXPIRED") setExpired(true);
        return;
      }
      if (action === "cancel") {
        dialog.current?.close();
        return;
      }
      if (["start", "current", "new"].includes(result.phase)) setPhase(result.phase);
      setBlocked(result.attemptsRemaining === 0);
      setExpired(result.codeExpired === true);
      setCode("");
      if (result.delivered === false) setError("We couldn’t send the code. Try resending when the button becomes available.");
      if (action === "resend" && result.delivered) setNotice("A new code was sent. Use the most recent email.");
    } catch {
      setError("We couldn’t verify the request. Close and reopen Change email to check its status.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  function open() {
    setPhase("start");
    setCode("");
    setBlocked(false);
    setExpired(false);
    cooldown(0);
    dialog.current?.showModal();
    onOpenChange(true);
    void send("status");
  }

  function cancel() {
    if (inFlight.current) return;
    if (phase === "start") dialog.current?.close();
    else void send("cancel");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (phase === "start") {
      const password = String(fields.get("password") ?? "");
      const newEmail = String(fields.get("email") ?? "");
      const passwordField = event.currentTarget.elements.namedItem("password");
      if (passwordField instanceof HTMLInputElement) passwordField.value = "";
      void send("start", { newEmail, password });
    } else void send("confirm", { code, phase });
  }

  return <>
    <button type="button" className={button} onClick={open}>Change email</button>
    <dialog ref={dialog} aria-labelledby="change-email-title" aria-describedby="change-email-intro" aria-busy={Boolean(busy)}
      onCancel={event => { if (inFlight.current) event.preventDefault(); }}
      onClose={() => {
        onOpenChange(false);
        dialog.current?.querySelector("form")?.reset();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(440px,calc(100%-32px))] overflow-y-auto rounded-2xl border border-acd-border bg-white p-5 text-acd-navy backdrop:bg-acd-navy/50 sm:p-6">
      <div className="flex items-start justify-between gap-2">
        <h2 id="change-email-title" className="font-serif text-3xl">Change email</h2>
        <button type="button" aria-label="Close dialog" disabled={Boolean(busy)} onClick={() => dialog.current?.close()}
          className="grid size-11 shrink-0 place-items-center rounded-lg text-xl text-acd-muted hover:bg-acd-green-pale disabled:opacity-50">×</button>
      </div>
      <p id="change-email-intro" className="mt-2 text-sm text-acd-muted">
        {phase === "start" ? "You’ll need access to both inboxes. Your sign-in email stays the same until both addresses are confirmed."
          : phase === "current" ? <>Enter the six-digit code sent to <strong className="break-all">{currentEmail}</strong>.</>
          : "Enter the six-digit code sent to your new address. After confirmation, you’ll be signed out and can log in with the new address."}
      </p>
      {loading ? <p className="mt-4" role="status">Checking your request…</p> :
        <form key={phase} className="mt-4 space-y-4" onSubmit={submit}>
          <fieldset disabled={Boolean(busy)} className="space-y-4">
            {phase === "start" ? <>
              <label className="block font-semibold">New email address
                <input className={input} ref={field} name="email" type="email" autoComplete="email" maxLength={254} required />
              </label>
              <label className="block font-semibold">Current password
                <input className={input} name="password" type="password" autoComplete="current-password"
                  maxLength={CANDIDATE_PASSWORD_MAX_LENGTH} required />
              </label>
            </> : <>
              <label className="block font-semibold">Verification code
                <input className={`${input} font-mono tracking-[0.25em]`} ref={field} name="code" type="text" inputMode="numeric"
                  autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} spellCheck={false} required value={code}
                  onChange={event => { setCode(event.target.value.replace(/[^0-9]/g, "")); setError(""); }} />
              </label>
              <button type="button" className="min-h-11 font-semibold text-acd-green underline disabled:opacity-50"
                disabled={seconds > 0 || blocked} onClick={() => { void send("resend", { phase }); }}>
                {busy === "resend" ? "Sending…" : seconds ? `Resend in ${seconds}s` : "Resend code"}
              </button>
            </>}
          </fieldset>
          {error && <p role="alert" className="text-sm text-acd-caution">{error}</p>}
          {notice && <p role="status" className="text-sm text-acd-green">{notice}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={Boolean(busy) || (phase !== "start" && (blocked || expired))}
              className="min-h-11 rounded-lg bg-acd-green px-3 font-semibold text-white disabled:opacity-50">
              {busy === "start" || busy === "confirm" ? "Checking…"
                : phase === "start" ? "Send confirmation code" : phase === "current" ? "Confirm current email" : "Verify and change email"}
            </button>
            <button type="button" className={button} disabled={Boolean(busy)} onClick={cancel}>
              {phase === "start" ? "Cancel" : "Cancel change"}
            </button>
          </div>
        </form>}
    </dialog>
  </>;
}
