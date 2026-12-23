"use client";

import { candidateDestination } from "../bookmark-intent";
import { setupDestination } from "../onboarding/paths";
import Link from "next/link";
import { CANDIDATE_PASSWORD_MAX_LENGTH, CANDIDATE_PASSWORD_MIN_LENGTH } from "@/lib/candidate-password";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";

const errors = {
  invalid: "That code is incorrect, expired, or no longer usable. Check the code or request a new one.",
  limited: "Too many attempts. Wait before trying again.",
  unavailable: "Verification is temporarily unavailable. Try again later.",
};

const subscribe = () => () => {};

export default function VerificationCode({ initialEmail = "", signupPassword, onVerificationComplete, onChangeEmail, onRecoveryVerified, onRecover }: {
  initialEmail?: string;
  signupPassword?: string;
  onVerificationComplete?: () => void;
  onChangeEmail?: () => void;
  onRecoveryVerified?: () => void;
  onRecover?: (email: string) => void;
}) {
  const recovery = Boolean(onRecoveryVerified);
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const input = useRef<HTMLInputElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [emailError, setEmailError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<"verify" | "resend" | null>(null);
  const [verified, setVerified] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [seconds, setSeconds] = useState(initialEmail ? 60 : 0);

  useEffect(() => {
    if (!initialEmail && new URLSearchParams(window.location.hash.slice(1)).has("token")) {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
  }, [initialEmail]);

  useEffect(() => {
    if (verified) heading.current?.focus();
    else if (needsPassword) passwordInput.current?.focus();
    else if (hydrated) (addressInput.current ?? input.current)?.focus();
  }, [hydrated, needsPassword, verified]);

  useEffect(() => {
    const deadline = retryAt || (initialEmail ? Date.now() + 60_000 : 0);
    if (!deadline) return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [initialEmail, retryAt]);

  async function continueOnboarding(authenticated: boolean, password: string | undefined) {
    try {
      if (!authenticated && password) {
        const login = await fetch("/api/auth/sign-in/email/", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim(), password, rememberMe: false }),
        });
        if (!login.ok) return false;
      }
      const session = await fetch("/account/session/", { cache: "no-store" });
      if (!session.ok) return false;
      const { state, next } = await session.json();
      if (state !== "setup" && state !== "candidate") return false;
      window.location.replace(state === "setup" ? setupDestination(next) : candidateDestination());
      return true;
    } catch {
      return false;
    }
  }

  async function request(action: "verify" | "resend") {
    if (inFlight.current || (action === "resend" && seconds > 0)) return;
    setMessage("");
    setNotice("");
    setCodeError("");
    setEmailError("");
    setPasswordError("");
    if (addressInput.current && !addressInput.current.validity.valid) {
      setEmailError("Enter a valid email address.");
      addressInput.current.focus();
      return;
    }
    if (action === "verify" && !/^[0-9]{6}$/.test(code)) {
      setCodeError("Enter the six-digit code.");
      input.current?.focus();
      return;
    }
    const newPassword = signupPassword || passwordInput.current?.value;
    if (action === "verify" && needsPassword &&
      (!newPassword || newPassword.length < CANDIDATE_PASSWORD_MIN_LENGTH || newPassword.length > CANDIDATE_PASSWORD_MAX_LENGTH)) {
      setPasswordError(`Use ${CANDIDATE_PASSWORD_MIN_LENGTH} to ${CANDIDATE_PASSWORD_MAX_LENGTH} characters.`);
      passwordInput.current?.focus();
      return;
    }

    inFlight.current = true;
    setBusy(action);
    try {
      const operation = recovery
        ? action === "verify" ? "verify-password-reset-code" : "request-password-reset"
        : action === "verify" ? "verify-email" : "resend-signup-code";
      const response = await fetch(`/api/auth/${operation}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "verify" ? { email: email.trim(), code, ...(recovery ? {} : { newPassword }) } : { email: email.trim() }),
      });
      const result = await response.json().catch(() => null);
      if (response.ok && result?.status === true) {
        setCode("");
        if (action === "verify") {
          if (onRecoveryVerified) {
            onRecoveryVerified();
            return;
          }
          if (passwordInput.current) passwordInput.current.value = "";
          onVerificationComplete?.();
          if (!await continueOnboarding(result.authenticated === true, newPassword)) setVerified(true);
        } else {
          setNeedsPassword(false);
          setRetryAt(Date.now() + 60_000);
          setSeconds(60);
          setNotice("If a code is available for this address, look for it in your inbox. Use the most recent code.");
          input.current?.focus();
        }
      } else if (response.status === 429) {
        setMessage(errors.limited);
      } else if (action === "verify" && response.status === 409 && result?.code === "SIGNUP_PASSWORD_REQUIRED") {
        if (signupPassword) setMessage(errors.unavailable);
        else {
          setNeedsPassword(true);
          passwordInput.current?.focus();
        }
      } else if (action === "verify" && response.status === 400 && result?.code === "INVALID_CODE") {
        setCodeError(errors.invalid);
        input.current?.focus();
        input.current?.select();
      } else {
        setMessage(errors.unavailable);
      }
    } catch {
      setMessage(errors.unavailable);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void request("verify");
  }

  return <div className="candidate-entry-inner">
    {!recovery && <p className="candidate-entry-step"><span aria-hidden="true"><i /><i /><i /></span>Step 1 of 3</p>}
    <h1 ref={heading} tabIndex={-1}>{verified ? "Email verified" : recovery ? "Enter your recovery code" : "Verify your email"}</h1>
    {verified ? <>
      <p>Your email is verified. We couldn’t start a session. Log in to continue setting up your job preferences.</p>
      <p className="candidate-entry-alt"><Link href="/account/start/?mode=login">Continue to log in</Link></p>
    </> : <>
      <p id="entry-code-guidance">{recovery ? "If an account can be recovered, look for a six-digit code in" : "Look for a six-digit verification code in"} {initialEmail ? <>the inbox for <strong className="break-all">{initialEmail}</strong></> : "your inbox"}. Check your spam folder if needed.</p>
      <form method="post" noValidate onSubmit={submit} aria-busy={Boolean(busy)}>
        {!initialEmail && <div className="candidate-entry-field">
          <label htmlFor="verification-email">Email address</label>
          <input id="verification-email" ref={addressInput} type="email" name="email" autoComplete="email" required
            readOnly={Boolean(busy)} value={email} onChange={event => {
              setEmail(event.target.value);
              setEmailError("");
              setCode("");
              setCodeError("");
              setNeedsPassword(false);
            }} aria-invalid={Boolean(emailError)} aria-describedby={emailError ? "verification-email-error" : undefined} />
          {emailError && <p id="verification-email-error" className="candidate-entry-error" role="alert">{emailError}</p>}
        </div>}
        <div className="candidate-entry-field">
          <label htmlFor="entry-code">{recovery ? "Recovery code" : "Verification code"}</label>
          <input id="entry-code" ref={input} name="code" type="text" inputMode="numeric"
            autoComplete="one-time-code" pattern="[0-9]{6}" required spellCheck={false}
            readOnly={Boolean(busy)} className="candidate-entry-code"
            value={code} onChange={event => {
              setCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6));
              setCodeError("");
            }}
            aria-invalid={Boolean(codeError)}
            aria-describedby={codeError ? "entry-code-guidance entry-code-error" : "entry-code-guidance"} />
          {codeError && <p id="entry-code-error" className="candidate-entry-error" role="alert">{codeError}</p>}
        </div>
        {needsPassword && <div className="candidate-entry-field">
          <label htmlFor="verification-password">New password</label>
          <p id="verification-password-guidance">Choose a password to finish verifying on this device. Use at least {CANDIDATE_PASSWORD_MIN_LENGTH} characters.</p>
          <input id="verification-password" ref={passwordInput} type="password" autoComplete="new-password" required
            minLength={CANDIDATE_PASSWORD_MIN_LENGTH} maxLength={CANDIDATE_PASSWORD_MAX_LENGTH} readOnly={Boolean(busy)}
            aria-invalid={Boolean(passwordError)} aria-describedby={passwordError ? "verification-password-guidance verification-password-error" : "verification-password-guidance"} />
          {passwordError && <p id="verification-password-error" className="candidate-entry-error" role="alert">{passwordError}</p>}
        </div>}
        <button type="submit" className="candidate-entry-submit" disabled={!hydrated || Boolean(busy)}>
          {busy === "verify" ? "Verifying…" : recovery ? "Verify recovery code" : "Verify email"}
        </button>
      </form>
      <p className="candidate-entry-alt">
        Didn’t receive a code?{" "}
        <button type="button" className="candidate-entry-resend" disabled={!hydrated || Boolean(busy) || seconds > 0}
          onClick={() => { void request("resend"); }}>
          {busy === "resend" ? "Requesting…" : seconds ? `Resend in ${seconds}s` : "Resend code"}
        </button>
      </p>
      {message && <p className="candidate-entry-summary" role="alert">{message}</p>}
      {notice && <p role="status">{notice}</p>}
      {!recovery && <p className="candidate-entry-alt">
        Already have an account? <Link href="/account/start/?mode=login">Log in</Link>
        {" or "}{onRecover
          ? <button type="button" className="candidate-entry-resend" disabled={Boolean(busy)} onClick={() => onRecover(email)}>reset your password</button>
          : <Link href="/account/start/?mode=recover">reset your password</Link>}.
      </p>}
      <p className="candidate-entry-alt">{onChangeEmail
        ? <button type="button" className="candidate-entry-resend" disabled={Boolean(busy)} onClick={onChangeEmail}>{recovery ? "Change email address" : "Use a different email address"}</button>
        : <Link href="/account/start/?mode=signup">Back to sign up</Link>}</p>
    </>}
  </div>;
}
