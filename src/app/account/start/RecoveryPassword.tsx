"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CANDIDATE_PASSWORD_MAX_LENGTH, CANDIDATE_PASSWORD_MIN_LENGTH } from "@/lib/candidate-password";

export default function RecoveryPassword({ onComplete, onRestart }: {
  onComplete: () => void;
  onRestart: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);

  useEffect(() => heading.current?.focus(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || expired) return;
    const data = new FormData(event.currentTarget);
    const newPassword = String(data.get("newPassword") ?? "");
    const confirmPassword = String(data.get("confirmPassword") ?? "");
    const lengthError = `Use ${CANDIDATE_PASSWORD_MIN_LENGTH} to ${CANDIDATE_PASSWORD_MAX_LENGTH} characters.`;
    if (newPassword.length < CANDIDATE_PASSWORD_MIN_LENGTH || newPassword.length > CANDIDATE_PASSWORD_MAX_LENGTH) {
      setError(lengthError);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The passwords don’t match.");
      return;
    }

    setError("");
    setBusy(true);
    inFlight.current = true;
    try {
      const response = await fetch("/api/auth/reset-password/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword, confirmPassword }),
      });
      const result = await response.json().catch(() => null);
      if (response.ok && result?.status === true) onComplete();
      else if (result?.code === "INVALID_RESET_GRANT") {
        setExpired(true);
        setError("Your reset session expired or was already used. Request a new code, or log in if you already reset your password.");
      } else if (result?.code === "PASSWORD_MISMATCH") setError("The passwords don’t match.");
      else if (result?.code === "INVALID_PASSWORD") setError(lengthError);
      else if (response.status === 429) setError("Too many attempts. Wait before trying again.");
      else setError("We couldn’t reset your password. Try again.");
    } catch {
      setError("The account service is unavailable. Try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <div className="candidate-entry-inner">
    <h1 ref={heading} tabIndex={-1}>Set a new password</h1>
    <p>Choose a new password for your account.</p>
    <form method="post" noValidate onSubmit={submit} aria-busy={busy}>
      {error && <p className="candidate-entry-summary" role="alert">{error}</p>}
      {([["newPassword", "New password"], ["confirmPassword", "Confirm new password"]] as const).map(([name, label]) =>
        <div className="candidate-entry-field" key={name}>
          <label htmlFor={name}>{label}</label>
          <div className="candidate-entry-password">
            <input id={name} name={name} type={visible ? "text" : "password"} autoComplete="new-password"
              minLength={CANDIDATE_PASSWORD_MIN_LENGTH} maxLength={CANDIDATE_PASSWORD_MAX_LENGTH} required
              readOnly={busy || expired} />
          </div>
        </div>
      )}
      <button className="candidate-entry-resend" type="button" aria-controls="newPassword confirmPassword"
        onClick={() => setVisible(value => !value)}>{visible ? "Hide passwords" : "Show passwords"}</button>
      <button className="candidate-entry-submit" type="submit" disabled={busy || expired}>
        {busy ? "Saving…" : "Save new password"}
      </button>
    </form>
    <p className="candidate-entry-alt"><button className="candidate-entry-resend" type="button" disabled={busy}
      onClick={onRestart}>Request a new code</button></p>
  </div>;
}
