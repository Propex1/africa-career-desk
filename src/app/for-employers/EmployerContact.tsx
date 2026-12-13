"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { employerVacancyLink, previewEmployerEmail, previewEmployerVacancyLink } from "@/lib/employer-vacancy-link";
import "./employers.css";

type Field = "intent" | "organisation" | "contactName" | "contactEmail" | "vacancyLink" | "message";

type Intent = "" | "vacancy" | "promotion";

export default function EmployerContact({ children, intake, ownerReview }: {
  children: ReactNode;
  intake: "local" | "preview" | null;
  ownerReview: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const retry = useRef<{ body: string; key: string } | null>(null);
  const submitting = useRef(false);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const [intent, setIntent] = useState<Intent>("");
  const [opening, setOpening] = useState(0);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [state, setState] = useState<"idle" | "sending" | "failed" | "sent">("idle");
  const [receipt, setReceipt] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [liveTest, setLiveTest] = useState<"unavailable" | "ready" | "sending" | "sent" | "exhausted" | "error">("unavailable");
  const [liveMessage, setLiveMessage] = useState("");

  useEffect(() => {
    if (dialog.current?.open) dialog.current.querySelector("select")?.focus();
  }, [opening]);
  useEffect(() => {
    if (state === "sent") confirmation.current?.focus();
  }, [state]);

  function fieldProps(name: Field, hint?: string) {
    return {
      id: `employer-${name}`,
      name,
      "aria-invalid": Boolean(errors[name]),
      "aria-describedby": [hint, errors[name] && `employer-${name}-error`].filter(Boolean).join(" ") || undefined,
    };
  }

  function fieldError(name: Field) {
    return errors[name] && <p id={`employer-${name}-error`} className="text-sm font-medium text-red-800">{errors[name]}</p>;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;

    const form = event.currentTarget;
    if (!intent) {
      setErrors({ intent: "Choose whether to submit or promote a vacancy." });
      form.querySelector("select")?.focus();
      return;
    }
    if (!intake) return;

    const fields = new FormData(form);
    const value = (key: Field) => String(fields.get(key) ?? "").trim();
    const vacancyLink = value("vacancyLink");
    const email = value("contactEmail");
    const nextErrors: typeof errors = {};
    if (!value("organisation")) nextErrors.organisation = "Enter the company name.";
    if (intent !== "vacancy" && !value("contactName")) nextErrors.contactName = "Enter your contact name.";
    const emailInput = form.elements.namedItem("contactEmail");
    if (!email) nextErrors.contactEmail = "Enter your work email.";
    else if (emailInput instanceof HTMLInputElement && emailInput.validity.typeMismatch) nextErrors.contactEmail = "Enter a valid email address.";
    else if (intake === "preview" && !previewEmployerEmail(email)) nextErrors.contactEmail = "Enter a valid email address.";
    const officialLink = vacancyLink && (intake === "preview" ? previewEmployerVacancyLink(vacancyLink) : employerVacancyLink(vacancyLink));
    if (intent === "vacancy" && !vacancyLink) nextErrors.vacancyLink = "Enter the official vacancy link.";
    else if (vacancyLink && !officialLink) nextErrors.vacancyLink = "Enter an official vacancy link beginning with https://.";
    if (intent !== "vacancy" && !value("message")) nextErrors.message = "Enter a message.";
    setErrors(nextErrors);
    const first = Object.keys(nextErrors)[0];
    if (first) {
      setState("idle");
      requestAnimationFrame(() => {
        const control = form.elements.namedItem(first);
        if (control instanceof HTMLElement) control.focus();
      });
      return;
    }
    const enquiry = {
      intent,
      organisation: value("organisation"),
      ...(value("contactName") && { contactName: value("contactName") }),
      contactEmail: value("contactEmail"),
      ...(vacancyLink && { vacancyLink }),
      message: value("message"),
    };
    const body = JSON.stringify(enquiry);
    if (retry.current?.body !== body) retry.current = { body, key: crypto.randomUUID() };

    submitting.current = true;
    setState("sending");
    try {
      const response = await fetch(intake === "preview" ? "/api/acd-preview/employer-enquiries/" : "/api/acd-local/employer-enquiries/", {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestKey: retry.current.key, enquiry,
          ...(intake === "preview" && { website: String(fields.get("website") ?? "") }) }),
      });
      if (!response.ok) {
        setSubmitError(response.status === 429
          ? "Too many requests. Please wait before trying again."
          : response.status === 400 ? "Check the email address and vacancy link, then try again."
          : response.status === 409 ? "This request conflicts with an earlier submission. Close the form and try again."
          : "We couldn’t confirm your submission. Your answers are still here, so you can try again.");
        setState("failed");
        return;
      }
      const result = await response.json() as { receipt?: unknown; liveTestAvailable?: boolean };
      if (typeof result.receipt !== "string" || !result.receipt) throw new Error("Enquiry receipt is missing");
      retry.current = null;
      setReceipt(result.receipt);
      setLiveTest(result.liveTestAvailable ? "ready" : "unavailable");
      setLiveMessage("");
      setState("sent");
    } catch {
      setSubmitError("We couldn’t confirm your submission. Your answers are still here, so you can try again.");
      setState("failed");
    } finally {
      submitting.current = false;
    }
  }

  async function sendLiveTest() {
    if (submitting.current || liveTest === "sending") return;
    submitting.current = true;
    setLiveTest("sending");
    setLiveMessage("");
    try {
      const response = await fetch(`/api/acd-preview/employer-enquiries/${encodeURIComponent(receipt)}/live-test/`, {
        method: "POST", signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 429) {
        setLiveTest("error");
        setLiveMessage("The preview has reached its live test email limit for today.");
        return;
      }
      if (response.status === 404) {
        setLiveTest("exhausted");
        setLiveMessage("This receipt is unavailable for a live test. Sign in with your approved inbox and submit a fresh enquiry.");
        return;
      }
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (result.state === "sent") {
        setLiveTest("sent");
        setLiveMessage("Both test emails were accepted for delivery to your verified inbox.");
      } else if (result.state === "exhausted") {
        setLiveTest("exhausted");
        setLiveMessage("The test reached its retry limit. Your enquiry is still saved.");
      } else {
        setLiveTest("error");
        setLiveMessage("One or both test emails are still pending. Wait 30 seconds before trying again.");
      }
    } catch {
      setLiveTest("error");
      setLiveMessage("We couldn’t confirm delivery. Your enquiry is still saved.");
    } finally {
      submitting.current = false;
    }
  }

  return (
    <>
      <div onClick={(event) => {
        const trigger = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-enquiry]") : null;
        if (!trigger || !event.currentTarget.contains(trigger)) return;
        const selected = trigger.dataset.enquiry;
        if (selected !== "choose" && selected !== "vacancy" && selected !== "promotion") return;
        setIntent(selected === "choose" ? "" : selected);
        setOpening(previous => previous + 1);
        setState("idle");
        setErrors({});
        dialog.current?.showModal();
      }}>
        {children}
      </div>
      <dialog
        ref={dialog}
        className="employer-dialog employer-intake"
        aria-labelledby="employer-contact-title"
        onCancel={(event) => { if (submitting.current) event.preventDefault(); }}
      >
        <button type="button" aria-label="Close" className="employer-intake-close" disabled={state === "sending" || liveTest === "sending"} onClick={() => dialog.current?.close()}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
        {state === "sent" && <span className="employer-intake-ok" aria-hidden="true">✓</span>}
        <h2 id="employer-contact-title" ref={confirmation} tabIndex={-1} className="employer-intake-title">
          {state === "sent" ? intent === "vacancy" ? "Thank you for your submission." : "Thank you for your enquiry."
            : intent === "promotion" ? "Promote a vacancy" : "Submit a vacancy"}
        </h2>
        {state === "sent" ? (
          <div role="status">
            <p className="mt-2">{intent === "vacancy"
              ? "We have received your vacancy and will review it for relevance to Africa Career Desk. We will contact you if further information is needed."
              : "We have received your promotion request and will contact you to discuss the available options."}</p>
            <p className="mt-3 break-all text-sm text-acd-muted">Reference <span className="font-mono">{receipt}</span></p>
            {(ownerReview || intake === "local") && <p className="mt-2 text-sm text-acd-muted">Email delivery is simulated for this preview.</p>}
            {liveTest !== "unavailable" && <section aria-label="Live email test" className="mt-4 rounded-lg border border-acd-border p-3 text-sm">
              <p>For a live test, send both the notification and acknowledgement to your verified inbox.</p>
              {liveMessage && <p className="mt-2">{liveMessage}</p>}
              {(liveTest === "ready" || liveTest === "sending" || liveTest === "error") &&
                <button type="button" className="employer-intake-cancel mt-2" disabled={liveTest === "sending"}
                  onClick={() => { void sendLiveTest(); }}>
                  {liveTest === "sending" ? "Sending test emails…" : "Send both test emails to me"}
                </button>}
            </section>}
            <button type="button" className="employer-primary mt-5" disabled={liveTest === "sending"} onClick={() => dialog.current?.close()}>Back to For Employers</button>
          </div>
        ) : (
          <>
            {!intent && <p className="mt-3 text-[15px] leading-relaxed text-acd-muted">
              Choose how you’d like to share a vacancy with Africa Career Desk.
            </p>}
            <form key={opening} method="post" noValidate className="mt-5 grid gap-5" onSubmit={submit} onInput={event => {
              const target = event.target;
              if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
                const name = target.name as Field;
                setErrors(previous => previous[name] ? { ...previous, [name]: undefined } : previous);
              }
            }}>
              {Object.values(errors).some(Boolean) && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                Check the highlighted fields. Your answers have been kept.
              </p>}
              <fieldset className="grid gap-4" disabled={state === "sending"}>
                {intake === "preview" && <div hidden>
                  <label htmlFor="employer-website">Website</label>
                  <input id="employer-website" name="website" tabIndex={-1} autoComplete="off" />
                </div>}
                <div className="grid gap-1.5">
                  <label htmlFor="employer-intent">I&apos;m interested in</label>
                  <select {...fieldProps("intent", intent === "vacancy" ? "employer-vacancy-policy" : undefined)} required
                    value={intent} onChange={event => {
                      const choice = event.currentTarget.value;
                      setIntent(choice === "vacancy" || choice === "promotion" ? choice : "");
                      setErrors({});
                      setState("idle");
                    }}>
                    <option value="">Select an option</option>
                    <option value="vacancy">Submit a vacancy</option>
                    <option value="promotion">Promote a vacancy</option>
                  </select>
                  {fieldError("intent")}
                  {intent === "vacancy" && <p id="employer-vacancy-policy" className="text-sm leading-relaxed text-acd-muted">
                    Relevant finance and investment vacancies are listed for free, subject to editorial review.
                  </p>}
                </div>
                {intent && <>
                  <div className="grid gap-1.5">
                    <label htmlFor="employer-organisation">Company name</label>
                    <input {...fieldProps("organisation")} required maxLength={160} />
                    {fieldError("organisation")}
                  </div>
                  <div className="grid gap-1.5">
                    <label htmlFor="employer-contactName">Contact name{intent === "vacancy" && <> <span className="font-normal text-acd-muted">(optional)</span></>}</label>
                    <input {...fieldProps("contactName")} autoComplete="name" required={intent === "promotion"} maxLength={120} />
                    {fieldError("contactName")}
                  </div>
                  <div className="grid gap-1.5">
                    <label htmlFor="employer-contactEmail">Work email</label>
                    <input {...fieldProps("contactEmail")} type="email" required maxLength={254} />
                    {fieldError("contactEmail")}
                  </div>
                  <div className="grid gap-1.5">
                    <label htmlFor="employer-vacancyLink">{intent === "vacancy" ? "Official vacancy link" : <>Vacancy link <span className="font-normal text-acd-muted">(optional)</span></>}</label>
                    <input {...fieldProps("vacancyLink", "employer-link-hint")} type="url" placeholder="https://"
                      required={intent === "vacancy"} maxLength={1800} />
                    <p id="employer-link-hint" className="text-sm text-acd-muted">The employer’s careers page or official recruitment system.</p>
                    {fieldError("vacancyLink")}
                  </div>
                  <div className="grid gap-1.5">
                    <label htmlFor="employer-message">{intent === "vacancy" ? <>Additional information <span className="font-normal text-acd-muted">(optional)</span></> : "Message"}</label>
                    <textarea {...fieldProps("message")} rows={4} required={intent === "promotion"} maxLength={2000}
                      placeholder={intent === "promotion" ? "For example, the role, markets, timing and visibility you’d like." : undefined} />
                    {fieldError("message")}
                  </div>
                </>}
              </fieldset>
              {state === "failed" && <p role="alert" className="rounded-lg bg-acd-caution-bg p-3 text-acd-caution">{submitError}</p>}
              {intent && <p className="text-xs leading-relaxed text-acd-muted">
                {ownerReview
                  ? "You can use a real email address and vacancy link. Preview emails are simulated unless you choose a controlled live test."
                  : intake ? "Test intake only. Use fictional contact details. No email is sent." : "Online enquiries are currently unavailable."}
              </p>}
              <div className="flex flex-wrap items-center gap-2.5">
                <button type="submit" className="employer-primary" disabled={state === "sending" || Boolean(intent && !intake)}>
                  {state === "sending" ? "Sending…" : intent === "vacancy" ? "Submit vacancy" : intent === "promotion" ? "Send enquiry" : "Continue"}
                </button>
                <button type="button" className="employer-intake-cancel" disabled={state === "sending"} onClick={() => dialog.current?.close()}>Cancel</button>
              </div>
            </form>
          </>
        )}
      </dialog>
    </>
  );
}
