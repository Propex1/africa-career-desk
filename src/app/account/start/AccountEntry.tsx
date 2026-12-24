"use client";

import { setupDestination } from "../onboarding/paths";
import Link from "next/link";
import RecoveryPassword from "./RecoveryPassword";
import VerificationCode from "./VerificationCode";
import { beginNewsletterRegistration } from "@/lib/newsletter-prompt";
import { CANDIDATE_PASSWORD_MAX_LENGTH, CANDIDATE_PASSWORD_MIN_LENGTH } from "@/lib/candidate-password";
import { candidateDestination, clearBookmark, pendingBookmark } from "../bookmark-intent";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";

const entry = "/account/start/";
const copy = {
  signup: ["Create your account", "Free. You can still browse and apply without one.", "Continue", "sign-up/email"],
  login: ["Welcome back", "Log in to see the jobs picked for you.", "Log in", "sign-in/email"],
  recover: ["Reset your password", "We'll email you a link to set a new one.", "Send reset link", "request-password-reset"],
  reset: ["Set a new password", "Choose a new password for your account.", "Save new password", "reset-password"],
} as const;

const subscribe = () => () => {};
type Flow = keyof typeof copy;
type Field = "name" | "email" | "password";

export default function AccountEntry({ flow: initialFlow, token, ownerEmailMode, multiAccountMode, emailChanged, editorialEntry, previewEntry }: {
  flow: Flow; token?: string; ownerEmailMode: boolean; multiAccountMode: boolean; emailChanged?: boolean; editorialEntry?: boolean; previewEntry?: boolean;
}) {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const [flow, setFlow] = useState(initialFlow === "reset" && multiAccountMode ? "recover" : initialFlow);
  const [prefill, setPrefill] = useState("");
  const [recoveryStage, setRecoveryStage] = useState<"code" | "password" | "complete">("code");
  const [duplicate, setDuplicate] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const completed = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    if (duplicate) dialog.current?.showModal();
  }, [duplicate]);

  useEffect(() => completed.current?.focus(), [recoveryStage]);

  useEffect(() => {
    if (multiAccountMode && initialFlow === "reset" && window.location.hash) {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
  }, [initialFlow, multiAccountMode]);
  const [heading, subheading, button, operation] = copy[flow];
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [message, setMessage] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const signup = flow === "signup";
  const login = flow === "login";
  const reset = flow === "reset";
  const recover = flow === "recover";
  const realEmailMode = ownerEmailMode || multiAccountMode;
  const hasEmailField = !reset;
  const hasPasswordField = !recover;
  const linkToken = token;
  const codeRecovery = multiAccountMode && recover;

  function switchFlow(next: Flow, email: string) {
    setPrefill(email);
    setFlow(next);
    setSentTo("");
    setSignupPassword("");
    setDuplicate("");
    setRecoveryStage("code");
    setVisible(false);
    setErrors({});
    setMessage("");
  }

  function dismissDuplicate() {
    dialog.current?.close();
    setDuplicate("");
    emailInput.current?.focus();
    emailInput.current?.select();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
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
    if (reset && !linkToken) {
      setMessage("This link is incomplete. Request a new link.");
      return;
    }

    const payload = {
      signup: { name, email, password, callbackURL: entry },
      login: { email, password, rememberMe: data.has("rememberMe") },
      recover: codeRecovery ? { email } : { email, redirectTo: `${entry}?mode=reset` },
      reset: { token: linkToken, newPassword: password },
    }[flow];
    inFlight.current = true;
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
        if (signup && multiAccountMode && response.status === 409) {
          const result = await response.json().catch(() => null);
          if (result?.code === "ACCOUNT_EXISTS") {
            const passwordInput = form.elements.namedItem("password") as HTMLInputElement;
            passwordInput.value = "";
            setDuplicate(email);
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
          : "We couldn't complete your request. Try again.");
        return;
      }
      if (codeRecovery && (await response.json().catch(() => null))?.status !== true) {
        setMessage("We couldn’t request a recovery code. Try again.");
        return;
      }
      if (signup || recover) {
        if (signup) beginNewsletterRegistration();
        if (signup && multiAccountMode) setSignupPassword(password);
        setSentTo(email);
        return;
      }
      if (reset) {
        window.location.replace(entry);
        return;
      }
      const session = await fetch("/account/session/", { cache: "no-store" });
      if (!session.ok) throw new Error("Session check failed");
      const { state, next, onboardingAboutPending, editorialAccess } = await session.json();
      if (state === "setup" || state === "candidate") {
        const destination = state === "setup" || onboardingAboutPending ? setupDestination(next)
          : previewEntry && editorialAccess === true ? "/preview/"
          : editorialEntry && editorialAccess === true ? "/editorial/" : candidateDestination();
        window.location.assign(destination);
      } else {
        setMessage("We couldn't verify your session. Try logging in again.");
      }
    } catch {
      setMessage("The account service is unavailable. Try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function fieldError(field: Field) {
    return errors[field] && <p className="candidate-entry-error" id={`entry-${field}-error`}>{errors[field]}</p>;
  }

  if (sentTo && codeRecovery) {
    if (recoveryStage === "password") return <RecoveryPassword onComplete={() => setRecoveryStage("complete")}
      onRestart={() => switchFlow("recover", sentTo)} />;
    if (recoveryStage === "complete") return <div className="candidate-entry-inner">
      <h1 ref={completed} tabIndex={-1}>Password reset</h1>
      <p>Your password was updated. Log in with your new password.</p>
      <p className="candidate-entry-alt"><button type="button" className="candidate-entry-resend"
        onClick={() => switchFlow("login", sentTo)}>Log in</button></p>
    </div>;
    return <VerificationCode initialEmail={sentTo} onRecoveryVerified={() => setRecoveryStage("password")}
      onChangeEmail={() => switchFlow("recover", sentTo)} />;
  }

  if (sentTo && signup && multiAccountMode) return <VerificationCode initialEmail={sentTo}
    onRecover={email => switchFlow("recover", email)} signupPassword={signupPassword} onVerificationComplete={() => setSignupPassword("")}
    onChangeEmail={() => { switchFlow("signup", sentTo); }} />;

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
    {login && emailChanged && <p role="status" className="rounded-lg bg-acd-green-pale px-4 py-3 text-acd-green">
      Your email address has been changed. Log in with your new email address.
    </p>}
    <p>{codeRecovery ? "Enter your email address to request a six-digit recovery code." : recover && !realEmailMode ? "Request a reset link in the local test outbox." : subheading}</p>
    <form key={flow} method="post" noValidate onSubmit={submit} aria-busy={busy}>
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
        <input name="email" id="entry-email" ref={emailInput} defaultValue={prefill} type="email" autoComplete="email" placeholder={realEmailMode ? undefined : "you@example.invalid"} required
          aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? "entry-email-error" : undefined} />
        {fieldError("email")}
      </div>}
      {hasPasswordField && <div className="candidate-entry-field">
        <div className="candidate-entry-label">
          <label htmlFor="entry-password">{reset ? "New password" : "Password"}</label>
          {login && (multiAccountMode
            ? <button type="button" className="candidate-entry-resend" disabled={busy}
                onClick={() => switchFlow("recover", emailInput.current?.value.trim() ?? "")}>Forgot password?</button>
            : <Link href={`${entry}?mode=recover`}>Forgot password?</Link>)}
        </div>
        <div className="candidate-entry-password">
          <input name="password" id="entry-password" type={visible ? "text" : "password"} required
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
      {login && multiAccountMode && <label className="candidate-entry-remember">
        <input name="rememberMe" type="checkbox" /> Remember me
      </label>}
      <button className="candidate-entry-submit" type="submit" disabled={!hydrated || busy}>{busy ? "Please wait…" : codeRecovery ? "Send recovery code" : button}</button>
    </form>
    <p className="candidate-entry-alt">{signup ? <>Already have an account? <Link href={`${entry}?mode=login`}>Log in</Link></>
      : login ? <>New to Africa Career Desk? <Link href={`${entry}?mode=signup`}>Create a free account</Link></>
      : codeRecovery
        ? <button type="button" className="candidate-entry-resend" disabled={busy}
            onClick={() => switchFlow("login", emailInput.current?.value.trim() ?? "")}>Back to log in</button>
        : <Link href={`${entry}?mode=login`}>Back to log in</Link>}</p>
    {multiAccountMode && (signup || login) && <p className="candidate-entry-alt"><Link href={`${entry}?mode=verify`}>Already have a verification code?</Link></p>}
    {reset && <p className="candidate-entry-alt"><Link href={`${entry}?mode=recover`}>Request a new reset link</Link></p>}
    {duplicate && <dialog className="candidate-entry-duplicate" ref={dialog} aria-labelledby="duplicate-title"
      onCancel={dismissDuplicate}>
      <h2 id="duplicate-title">You already have an account</h2>
      <p>Log in or reset your password to continue.</p>
      <button className="candidate-entry-submit" type="button" onClick={() => switchFlow("login", duplicate)}>
        Log in to your account
      </button>
      <p className="candidate-entry-alt"><button type="button" className="candidate-entry-resend"
        onClick={() => switchFlow("recover", duplicate)}>Reset your password</button></p>
      <p className="candidate-entry-alt"><button type="button" className="candidate-entry-resend"
        onClick={dismissDuplicate}>Use a different email address</button></p>
    </dialog>}
  </div>;
}
