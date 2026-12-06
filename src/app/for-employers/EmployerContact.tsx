"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { employerVacancyLink } from "@/lib/employer-vacancy-link";
import "./employers.css";

type Field = "intent" | "organisation" | "contactName" | "contactEmail" | "vacancyLink" | "message";

type Intent = "" | "vacancy" | "promotion" | "recruitment";

export default function EmployerContact({ children, intake }: { children: ReactNode; intake: "local" | "preview" | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const retry = useRef<{ body: string; key: string } | null>(null);
  const submitting = useRef(false);
  const [entry, setEntry] = useState<Intent>("");
  const [opening, setOpening] = useState(0);
  const [intent, setIntent] = useState<Intent>("");
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [state, setState] = useState<"idle" | "sending" | "failed" | "sent">("idle");

  const title = entry === "vacancy" ? "Submit a vacancy" : entry === "promotion" ? "Promote a vacancy" : "Get in touch";
  const description = intake === "preview" ? "Use fictional enquiry details for this private rehearsal."
    : intent === "vacancy"
    ? "Relevant finance and investment vacancies can be included on Africa Career Desk for free, subject to editorial review. No account needed."
    : entry === "promotion" ? "Tell us about the vacancy you’d like to promote."
      : "Tell us how we can help. The ACD team reviews every message and replies personally.";

  function fieldProps(name: Field) {
    return {
      name,
      "aria-invalid": Boolean(errors[name]),
      "aria-describedby": errors[name] ? `employer-${name}-error` : undefined,
    };
  }

  function fieldError(name: Field) {
    return errors[name] && <span id={`employer-${name}-error`} className="text-sm font-medium text-red-800">{errors[name]}</span>;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!intake || submitting.current) return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (key: Field) => String(fields.get(key) ?? "").trim();
    const vacancyLink = value("vacancyLink");
    const email = value("contactEmail");
    const nextErrors: typeof errors = {};
    if (!intent) {
      nextErrors.intent = "Choose what you’re interested in.";
    } else {
      if (!value("organisation")) nextErrors.organisation = "Enter the company name.";
      if (intent !== "vacancy" && !value("contactName")) nextErrors.contactName = "Enter your contact name.";
      const emailInput = form.elements.namedItem("contactEmail");
      if (!email) nextErrors.contactEmail = "Enter your work email.";
      else if (emailInput instanceof HTMLInputElement && emailInput.validity.typeMismatch) nextErrors.contactEmail = "Enter a valid email address.";
      else if (intake === "preview" && !email.toLowerCase().endsWith(".invalid")) nextErrors.contactEmail = "Use your verified .invalid test email.";
      const officialLink = vacancyLink && employerVacancyLink(vacancyLink);
      if (intent === "vacancy" && !vacancyLink) nextErrors.vacancyLink = "Enter the official vacancy link.";
      else if (vacancyLink && !officialLink) nextErrors.vacancyLink = "Enter an official vacancy link beginning with https://.";
      else if (officialLink && intake === "preview" && !new URL(officialLink).hostname.endsWith(".invalid")) nextErrors.vacancyLink = "Use a HTTPS link on a .invalid domain for this test.";
      if (intent !== "vacancy" && !value("message")) nextErrors.message = "Enter a message.";
    }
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
      ...(intent !== "vacancy" && { contactName: value("contactName") }),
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
        body: JSON.stringify({ requestKey: retry.current.key, enquiry }),
      });
      if (!response.ok) throw new Error("Enquiry submission failed");
      const result = await response.json() as { receipt?: unknown };
      if (typeof result.receipt !== "string" || !result.receipt) throw new Error("Enquiry receipt is missing");
      retry.current = null;
      setState("sent");
    } catch {
      setState("failed");
    } finally {
      submitting.current = false;
    }
  }

  return (
    <>
      <div onClick={(event) => {
        const trigger = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-enquiry]") : null;
        if (!trigger || !event.currentTarget.contains(trigger)) return;
        const selected = trigger.dataset.enquiry as Intent;
        setEntry(selected);
        setIntent(selected);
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
        <button type="button" aria-label="Close" className="employer-intake-close" disabled={state === "sending"} onClick={() => dialog.current?.close()}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
        {entry && state !== "sent" && <p className="employer-intake-kicker">For Employers</p>}
        {state === "sent" && <span className="employer-intake-ok" aria-hidden="true">✓</span>}
        <h2 id="employer-contact-title" className="employer-intake-title">
          {state === "sent" ? "Thank you" : title}
        </h2>
        {state === "sent" ? (
          <div role="status">
            <p className="mt-2">The test service recorded your submission. No email was sent.</p>
            <button type="button" className="employer-primary mt-5" onClick={() => dialog.current?.close()}>Back to For Employers</button>
          </div>
        ) : !intake ? (
          <p className="mt-2">Online enquiries are currently unavailable.</p>
        ) : (
          <form key={opening} method="post" noValidate className="mt-3 grid gap-4" onSubmit={submit} onInput={event => {
            const target = event.target;
            if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
              const name = target.name as Field;
              setErrors(previous => previous[name] ? { ...previous, [name]: undefined } : previous);
            }
          }}>
            <p className="text-[15px] leading-relaxed text-acd-muted">{description}</p>
            {Object.values(errors).some(Boolean) && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              Check the highlighted fields. Your answers have been kept.
            </p>}
            <fieldset className="grid gap-4" disabled={state === "sending"}>
              {!entry && <label>I&apos;m interested in
                <select {...fieldProps("intent")} required value={intent} onChange={event => {
                  setIntent(event.target.value as Intent);
                  setErrors({});
                  setState("idle");
                }}>
                  <option value="">Select an option</option>
                  <option value="vacancy">Submit a vacancy</option>
                  <option value="promotion">Promote a vacancy</option>
                  <option value="recruitment">Other recruitment enquiries</option>
                </select>
                {fieldError("intent")}
              </label>}
              {intent && <>
                <label>Company name<input {...fieldProps("organisation")} required maxLength={160} />{fieldError("organisation")}</label>
                {intent !== "vacancy" && <label>Contact name<input {...fieldProps("contactName")} required maxLength={120} />{fieldError("contactName")}</label>}
                <label>Work email<input {...fieldProps("contactEmail")} type="email" required maxLength={254} />{fieldError("contactEmail")}</label>
                {intent !== "recruitment" && (
                  <label>{intent === "vacancy" ? "Official vacancy link" : "Vacancy link (optional)"}
                    {intent === "vacancy" && <span className="text-sm font-normal text-acd-muted">The employer’s careers page or official recruitment system.</span>}
                    <input {...fieldProps("vacancyLink")} type="url" placeholder="https://" required={intent === "vacancy"} maxLength={1800} />
                    {fieldError("vacancyLink")}
                  </label>
                )}
                <label>{intent === "vacancy" ? "Additional information (optional)" : "Message"}
                  <textarea {...fieldProps("message")} rows={3} required={intent !== "vacancy"} maxLength={2000} />
                  {fieldError("message")}
                </label>
              </>}
            </fieldset>
            {state === "failed" && <p role="alert" className="rounded-lg bg-acd-caution-bg p-3 text-acd-caution">We couldn&apos;t send your message. Your answers are still here, so please try again.</p>}
            <p className="text-xs text-acd-muted">{intake === "preview"
              ? "Use your verified .invalid test email and HTTPS links on a .invalid domain. No email is sent."
              : "Test intake only. Use fictional contact details. No email is sent."}</p>
            <div className="flex flex-wrap gap-2.5">
              <button type="submit" className="employer-primary" disabled={state === "sending"}>
                {state === "sending" ? "Sending…" : state === "failed" ? "Try again" : intent === "vacancy" ? "Submit vacancy" : "Send message"}
              </button>
              <button type="button" className="employer-intake-cancel" disabled={state === "sending"} onClick={() => dialog.current?.close()}>Cancel</button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
