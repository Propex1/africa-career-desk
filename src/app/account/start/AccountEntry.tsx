"use client";

import Link from "next/link";
import { CANDIDATE_PASSWORD_MAX_LENGTH, CANDIDATE_PASSWORD_MIN_LENGTH } from "@/lib/candidate-password";
import { candidateDestination, clearBookmark, pendingBookmark } from "../bookmark-intent";
import { useState, useSyncExternalStore, type FormEvent } from "react";

const entry = "/account/start/";
const copy = {
  signup: ["Create your account", "Free. You can still browse and apply without one.", "Continue", "sign-up/email"],
  login: ["Welcome back", "Log in to see the jobs picked for you.", "Log in", "sign-in/email"],
  recover: ["Reset your password", "We'll email you a link to set a new one.", "Send reset link", "request-password-reset"],
  reset: ["Set a new password", "Choose a new password for your account.", "Save new password", "reset-password"],
  verify: ["Verify your email", "Confirm your email address to finish setting up your account.", "Verify email", "verify-email"],
} as const;

const subscribe = () => () => {};
const fragmentToken = () => new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";

type Flow = keyof typeof copy;
type Field = "name" | "email" | "password";

export default function AccountEntry({ flow, token, ownerEmailMode, multiAccountMode }: {
  flow: Flow; token?: string; ownerEmailMode: boolean; multiAccountMode: boolean;
}) {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const privateToken = useSyncExternalStore(subscribe, fragmentToken, () => "");
  const [heading, subheading, button, operation] = copy[flow];
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [message, setMessage] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [needsNewPassword, setNeedsNewPassword] = useState(false);
  const signup = flow === "signup";
  const login = flow === "login";
  const reset = flow === "reset";
  const recover = flow === "recover";
  const verify = flow === "verify";
  const realEmailMode = ownerEmailMode || multiAccountMode;
  const hasEmailField = !reset && !verify;
  const hasPasswordField = !recover && (!verify || needsNewPassword);
  const linkToken = multiAccountMode ? privateToken : token;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    const nextErrors: typeof errors = {};
    if (signup && !name) nextErrors.name = "Enter your full name.";
    if (hasEmailField) {
      const emailInput = form.elements.namedItem("email") as HTMLInputElement;
      if (realEmailMode && !emailInput.validity.valid) {
        nextErrors.email = "Enter a valid email address.";
      } else if (!realEmailMode && !/^[^\s@]+@[^\s@]+\.invalid$/i.test(email)) {
        nextErrors.email = "Enter a local test email address ending in .invalid.";
      }
    }
    if (hasPasswordField && !password) nextErrors.password = "Enter your password.";
    else if (hasPasswordField && !login && (password.length < CANDIDATE_PASSWORD_MIN_LENGTH || password.length > CANDIDATE_PASSWORD_MAX_LENGTH)) {
      nextErrors.password = `Use ${CANDIDATE_PASSWORD_MIN_LENGTH} to ${CANDIDATE_PASSWORD_MAX_LENGTH} characters.`;
    }
    setMessage("");
    setErrors(nextErrors);
    const firstError = Object.keys(nextErrors)[0];
    if (firstError) {
      form.querySelector<HTMLInputElement>(`[name="${firstError}"]`)?.focus();
      return;
    }
    if ((reset || verify) && !linkToken) {
      setMessage("This link is incomplete. Request a new link.");
      return;
    }

    const payload = {
      signup: { name, email, password, callbackURL: entry },
      login: { email, password, rememberMe: false },
      recover: { email, redirectTo: `${entry}?mode=reset` },
      reset: { token: linkToken, newPassword: password },
      verify: { token: linkToken, newPassword: password },
    }[flow];
    setBusy(true);
    try {
      const bookmark = login ? pendingBookmark() : null;
      if (bookmark) {
        const prior = await fetch("/api/auth/get-session/", { cache: "no-store" })
          .then(response => response.ok ? response.json() : undefined)
          .catch(() => undefined);
        if (prior !== null) clearBookmark(bookmark);
      }
      const response = await fetch(`/api/auth/${operation}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        if (verify && response.status === 409) {
          const error = await response.json().catch(() => null);
          if (error?.code === "SIGNUP_PASSWORD_REQUIRED") {
            setNeedsNewPassword(true);
            return;
          }
        }
        if (multiAccountMode && response.status === 429) {
          setMessage("Too many attempts. Wait before trying again.");
          return;
        }
        if (multiAccountMode && response.status >= 500) {
          setMessage("The account service is temporarily unavailable. Try again later.");
          return;
        }
        if (signup && response.status === 429) {
          setMessage("Too many signup attempts. Wait a few minutes and try again.");
          return;
        }
        if (signup && response.status === 400) {
          const error = await response.json().catch(() => null);
          if (ownerEmailMode && error?.code === "PREVIEW_EMAIL_RESTRICTED") {
            setErrors({ email: "Use the email address approved for this preview. If you’re unsure which address to use, check with the project coordinator." });
            form.querySelector<HTMLInputElement>("[name=email]")?.focus();
            return;
          }
          if (error?.code === "INVALID_NAME") {
            setErrors({ name: "Check your full name and try again." });
            form.querySelector<HTMLInputElement>("[name=name]")?.focus();
            return;
          }
          if (multiAccountMode && error?.code === "INVALID_EMAIL") {
            setErrors({ email: "Enter a valid email address." });
            form.querySelector<HTMLInputElement>("[name=email]")?.focus();
            return;
          }
        }
        const rejected = response.status >= 400 && response.status < 500 && response.status !== 404;
        setMessage(rejected && login ? "Check your email and password, then try again."
          : rejected && reset ? "This link may have expired. Request a new reset link."
          : rejected && verify ? "This link has expired or has already been used. Request a new verification link if needed."
          : "We couldn't complete your request. Try again.");
        return;
      }
      if (signup || recover) {
        setSentTo(email);
        return;
      }
      if (reset || verify) {
        window.location.replace(entry);
        return;
      }
      const session = await fetch("/account/session/", { cache: "no-store" });
      if (!session.ok) throw new Error("Session check failed");
      const { state } = await session.json();
      if (state === "setup" || state === "candidate") {
        window.location.assign(state === "setup" ? "/account/profile/" : candidateDestination());
      } else {
        setMessage("We couldn't verify your session. Try logging in again.");
      }
    } catch {
      setMessage("The account service is unavailable. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function fieldError(field: Field) {
    return errors[field] && <p className="candidate-entry-error" id={`entry-${field}-error`}>{errors[field]}</p>;
  }

  if (sentTo) return <div className="candidate-entry-inner">
    <h1>Check your inbox</h1>
    {realEmailMode ? <p role="status">{signup
      ? "Look for a verification link in your inbox. Open it before logging in."
      : "If an account exists for that address, look for a password reset link in your inbox."}</p>
      : <p role="status">{signup
        ? `Check the local test outbox for the verification link for ${sentTo}.`
        : `If an account exists for ${sentTo}, its reset link appears in the local test outbox.`}</p>}
    <p className="candidate-entry-alt"><Link href={`${entry}?mode=login`}>Back to log in</Link></p>
  </div>;

  return <div className="candidate-entry-inner">
    {signup && <p className="candidate-entry-step"><span aria-hidden="true"><i /><i /><i /></span>Step 1 of 3</p>}
    <h1>{heading}</h1>
    <p>{recover && !realEmailMode ? "Request a reset link in the local test outbox."
      : needsNewPassword ? "Choose a password to finish verifying your email on this device." : subheading}</p>
    <form method="post" noValidate onSubmit={submit} aria-busy={busy}>
      {(message || Object.keys(errors).length > 0) &&
        <p className="candidate-entry-summary" role="alert">{message || "Check the highlighted fields and try again."}</p>}
      {signup && <div className="candidate-entry-field">
        <label htmlFor="entry-name">Full name</label>
        <input name="name" id="entry-name" autoComplete="name" placeholder="Amina Diallo" required
          aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? "entry-name-error" : undefined} />
        {fieldError("name")}
      </div>}
      {hasEmailField && <div className="candidate-entry-field">
        <label htmlFor="entry-email">Email address</label>
        <input name="email" id="entry-email" type="email" autoComplete="email" placeholder={realEmailMode ? undefined : "you@example.invalid"} required
          aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? "entry-email-error" : undefined} />
        {fieldError("email")}
      </div>}
      {hasPasswordField && <div className="candidate-entry-field">
        <div className="candidate-entry-label">
          <label htmlFor="entry-password">{reset || verify ? "New password" : "Password"}</label>
          {login && <Link href={`${entry}?mode=recover`}>Forgot password?</Link>}
        </div>
        <div className="candidate-entry-password">
          <input name="password" id="entry-password" type={visible ? "text" : "password"} required
            ref={verify ? element => element?.focus() : undefined}
            autoComplete={login ? "current-password" : "new-password"}
            placeholder={login ? undefined : `At least ${CANDIDATE_PASSWORD_MIN_LENGTH} characters`}
            minLength={login ? undefined : CANDIDATE_PASSWORD_MIN_LENGTH}
            maxLength={login ? undefined : CANDIDATE_PASSWORD_MAX_LENGTH}
            aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? "entry-password-error" : login ? undefined : "entry-password-guidance"} />
          <button type="button" aria-controls="entry-password" onClick={() => setVisible(!visible)}>{visible ? "Hide" : "Show"}</button>
        </div>
        {!login && <span id="entry-password-guidance" className="sr-only">At least {CANDIDATE_PASSWORD_MIN_LENGTH} characters</span>}
        {fieldError("password")}
      </div>}
      <button className="candidate-entry-submit" type="submit" disabled={!hydrated || busy}>{busy ? "Please wait…" : button}</button>
    </form>
    <p className="candidate-entry-alt">{signup ? <>Already have an account? <Link href={`${entry}?mode=login`}>Log in</Link></>
      : login ? <>New to Africa Career Desk? <Link href={`${entry}?mode=signup`}>Create a free account</Link></>
      : <Link href={`${entry}?mode=login`}>Back to log in</Link>}</p>
    {reset && <p className="candidate-entry-alt"><Link href={`${entry}?mode=recover`}>Request a new reset link</Link></p>}
    {verify && <p className="candidate-entry-alt"><Link href={`${entry}?mode=signup`}>Request a new verification link</Link></p>}
  </div>;
}
