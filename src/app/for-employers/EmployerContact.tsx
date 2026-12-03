"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import "./employers.css";

type Intent = "" | "vacancy" | "promotion" | "recruitment";

export default function EmployerContact({ children, localIntake }: { children: ReactNode; localIntake: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const retry = useRef<{ body: string; key: string } | null>(null);
  const submitting = useRef(false);
  const [intent, setIntent] = useState<Intent>("");
  const [state, setState] = useState<"idle" | "sending" | "failed" | "sent">("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!localIntake || !intent || submitting.current) return;

    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? "").trim();
    const vacancyLink = value("vacancyLink");
    const linkInput = event.currentTarget.elements.namedItem("vacancyLink");
    if (vacancyLink && !/^https?:\/\//i.test(vacancyLink) && linkInput instanceof HTMLInputElement) {
      linkInput.setCustomValidity("Enter a link beginning with https:// or http://.");
      linkInput.reportValidity();
      return;
    }
    const enquiry = {
      intent,
      organisation: value("organisation"),
      contactName: value("contactName"),
      contactEmail: value("contactEmail"),
      message: [vacancyLink && `Vacancy link: ${vacancyLink}`, value("message")].filter(Boolean).join("\n\n"),
    };
    const body = JSON.stringify(enquiry);
    if (retry.current?.body !== body) retry.current = { body, key: crypto.randomUUID() };

    submitting.current = true;
    setState("sending");
    try {
      const response = await fetch("/api/acd-local/employer-enquiries/", {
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
        if (!(event.target instanceof HTMLButtonElement) || event.target.dataset.enquiry === undefined) return;
        setIntent(event.target.dataset.enquiry as Intent);
        setState("idle");
        dialog.current?.showModal();
        dialog.current?.querySelector("select")?.focus();
      }}>
        {children}
      </div>
      <dialog
        ref={dialog}
        className="employer-dialog"
        aria-labelledby="employer-contact-title"
        onCancel={(event) => { if (submitting.current) event.preventDefault(); }}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="employer-contact-title" className="font-serif text-[28px] font-medium">
            {state === "sent" ? "Thank you for your enquiry" : "Get in touch"}
          </h2>
          <button type="button" aria-label="Close" className="employer-link px-3" disabled={state === "sending"} onClick={() => dialog.current?.close()}>×</button>
        </div>
        {state === "sent" ? (
          <div role="status">
            <p className="mt-2">The local test service received your enquiry.</p>
            <button type="button" className="employer-primary mt-5" onClick={() => dialog.current?.close()}>Back to For Employers</button>
          </div>
        ) : !localIntake ? (
          <p className="mt-2">Online enquiries are currently unavailable.</p>
        ) : (
          <form className="mt-3 grid gap-4" onSubmit={submit}>
            <p className="text-sm text-acd-muted">Local test only. Use fictional contact details.</p>
            <fieldset className="grid gap-4" disabled={state === "sending"}>
              <label>I&apos;m interested in
                <select required value={intent} onChange={(event) => setIntent(event.target.value as Intent)}>
                  <option value="">Select an option</option>
                  <option value="vacancy">Submit a vacancy</option>
                  <option value="promotion">Promote a vacancy</option>
                  <option value="recruitment">Other recruitment enquiries</option>
                </select>
              </label>
              {intent && <>
                <label>Company name<input name="organisation" required maxLength={160} /></label>
                <label>Contact name<input name="contactName" required maxLength={120} /></label>
                <label>Work email<input name="contactEmail" type="email" required maxLength={254} /></label>
                {intent !== "recruitment" && (
                  <label>{intent === "vacancy" ? "Official vacancy link" : "Vacancy link (optional)"}
                    <input name="vacancyLink" type="url" required={intent === "vacancy"} maxLength={1800} onInput={(event) => event.currentTarget.setCustomValidity("")} />
                  </label>
                )}
                <label>{intent === "vacancy" ? "Additional information (optional)" : "Message"}
                  <textarea name="message" rows={3} required={intent !== "vacancy"} maxLength={2000} />
                </label>
              </>}
            </fieldset>
            {state === "failed" && <p role="alert" className="rounded-lg bg-acd-caution-bg p-3 text-acd-caution">We couldn&apos;t send your message. Your answers are still here, so please try again.</p>}
            <button type="submit" className="employer-primary justify-self-start" disabled={!intent || state === "sending"}>
              {state === "sending" ? "Sending…" : state === "failed" ? "Try again" : intent === "vacancy" ? "Submit vacancy" : "Send message"}
            </button>
          </form>
        )}
      </dialog>
    </>
  );
}
