"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { watchCandidateSession } from "@/app/account/watch-candidate-session";
import {
  trackAccountInvitation, trackNewsletterPromptDismissed, trackNewsletterPromptViewed,
  trackNewsletterSignupSubmitted, type NewsletterDismissMethod,
} from "@/lib/analytics";
import {
  CANDIDATE_SIGNUP_PATH, NEWSLETTER_AUTO_PROMPT_DELAY_MS, NEWSLETTER_AUTO_PROMPT_MIN_PAGE_AGE_MS,
  NEWSLETTER_PROMPT_OPEN_EVENT, NEWSLETTER_PROMPT_PREPARE_EVENT, allowsAutomaticInvitation,
  automaticInvitation, hasReachedNewsletterScrollThreshold, invitationStorage, isInvitationDue,
  markNewsletterRegistration, type Invitation, type NewsletterPromptContext, type NewsletterPromptTrigger,
} from "@/lib/newsletter-prompt";
import BeehiivPromptForm from "./BeehiivPromptForm";
import "./newsletter-prompt.css";

const interactionGrace = 3_500;
const returningPreviewHash = "#newsletter-preview-returning";
const cta = "inline-flex min-h-11 items-center justify-center rounded-[10px] bg-acd-green px-5 text-sm font-semibold text-white hover:bg-acd-green-dark focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-acd-green";
const secondary = "min-h-11 rounded-[10px] px-4 text-sm font-semibold text-acd-muted hover:bg-acd-green-pale hover:text-acd-green focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acd-green";

type Prompt = { invitation: Invitation | "receipt"; context: NewsletterPromptContext; afterSubmission?: boolean };
type Session = "guest" | "registered" | "unavailable";

function hasActiveInteraction(ownDialog: HTMLDialogElement | null) {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && (focused.isContentEditable || focused.matches("textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit])"))) return true;
  if (document.querySelector('[aria-expanded="true"], [role="listbox"]')) return true;
  return Array.from(document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"]')).some(dialog =>
    dialog !== ownDialog && !dialog.closest('[hidden], [aria-hidden="true"]') &&
    dialog.getClientRects().length > 0 && getComputedStyle(dialog).visibility !== "hidden",
  );
}

function RehearsalForm({ onSubmitted }: { onSubmitted: () => void }) {
  const inputId = useId();
  const [error, setError] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    if (!/^[^\s@]+@(?:[a-z0-9-]+\.)+invalid$/i.test(email)) {
      setError(true);
      event.currentTarget.querySelector<HTMLInputElement>("input")?.focus();
      return;
    }
    onSubmitted();
  }
  return <form noValidate onSubmit={submit} className="mx-auto max-w-[450px]">
    <label htmlFor={inputId} className="sr-only">Newsletter email address</label>
    <div className="flex flex-wrap gap-2">
      <input id={inputId} type="email" name="email" autoComplete="off" required placeholder="you@example.invalid"
        className="min-h-11 min-w-0 flex-[1_1_185px] rounded-[10px] border border-acd-control px-3"
        aria-invalid={error} aria-describedby={error ? inputId + "-error" : undefined} onChange={() => setError(false)} />
      <button type="submit" className={cta + " grow sm:grow-0"}>Subscribe</button>
    </div>
    {error && <p id={inputId + "-error"} role="alert" className="mt-2 text-sm text-acd-caution">Enter a test email address ending in .invalid.</p>}
    <p className="mt-2 text-center text-xs text-acd-muted">Preview only. No email will be sent.</p>
  </form>;
}

type Props = { simulated: boolean; automatic: boolean; accountsAvailable: boolean };

export default function NewsletterPromptProvider(props: Props) {
  const pathname = usePathname();
  return <NewsletterPrompt key={pathname} pathname={pathname} {...props} />;
}

function NewsletterPrompt({ pathname, simulated, automatic, accountsAvailable }: Props & { pathname: string }) {
  const store = useMemo(() => invitationStorage(simulated), [simulated]);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const active = useRef<Prompt | null>(null);
  const formContext = useRef<NewsletterPromptContext | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const seen = useRef(false);
  const startedAt = useRef(0);
  const titleId = useId();
  const descriptionId = useId();
  const [session, setSession] = useState<Session>("unavailable");
  const [prepared, setPrepared] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const guest = !accountsAvailable || session === "guest";
  const canInviteToAccount = accountsAvailable && guest;

  const changePrompt = useCallback((next: Prompt | null) => {
    active.current = next;
    setPrompt(next);
  }, []);

  const open = useCallback((invitation: Invitation, context: NewsletterPromptContext) => {
    if (active.current) return;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (invitation === "newsletter") {
      formContext.current = context;
      setPrepared(true);
      if (!simulated) trackNewsletterPromptViewed(context);
    } else if (!simulated) trackAccountInvitation("viewed", context);
    seen.current = true;
    store.markSeen(Date.now());
    changePrompt({ invitation, context });
  }, [changePrompt, simulated, store]);

  const close = useCallback((method: NewsletterDismissMethod) => {
    const current = active.current;
    if (!current) return;
    if (current.invitation !== "receipt") {
      store.dismiss(current.invitation, Date.now());
      if (!simulated) {
        if (current.invitation === "newsletter") trackNewsletterPromptDismissed(current.context, method);
        else trackAccountInvitation("dismissed", current.context, { method, afterSubmission: current.afterSubmission });
      }
    }
    changePrompt(null);
  }, [changePrompt, simulated, store]);

  const submitted = useCallback(() => {
    const context = formContext.current;
    if (!context) return;
    formContext.current = null;
    const now = Date.now();
    store.submitted(now);
    setPrepared(false);
    if (!simulated) trackNewsletterSignupSubmitted(context);
    if (active.current?.invitation !== "newsletter") return;
    const invite = canInviteToAccount && !store.accountKnown() && isInvitationDue(now, store.dismissals("account"));
    if (invite && !simulated) trackAccountInvitation("viewed", context, { afterSubmission: true });
    changePrompt({ invitation: invite ? "account" : "receipt", context, afterSubmission: true });
  }, [canInviteToAccount, changePrompt, simulated, store]);

  const createAccount = () => {
    const current = active.current;
    if (!current || current.invitation !== "account") return;
    markNewsletterRegistration(simulated);
    if (!simulated) trackAccountInvitation("clicked", current.context, { afterSubmission: current.afterSubmission });
    changePrompt(null);
  };

  useEffect(() => {
    if (!accountsAvailable) return;
    return watchCandidateSession(async signal => {
      try {
        const reply = await fetch("/account/session/", { signal, cache: "no-store" });
        if (!reply.ok) return;
        const { state } = await reply.json();
        if (signal.aborted) return;
        if (state === "candidate" || state === "setup") {
          store.rememberAccount();
          setSession("registered");
          if (active.current?.invitation === "account" ||
              (active.current?.invitation === "newsletter" && active.current.context.trigger !== "manual")) changePrompt(null);
        } else if (state === "guest") setSession("guest");
      } catch {
        // No automatic offer while the account session is unavailable.
      }
    }, () => setSession("unavailable"));
  }, [accountsAvailable, changePrompt, store]);

  useEffect(() => {
    function prepare() { setPrepared(true); }
    function manual(event: Event) {
      const detail = (event as CustomEvent<NewsletterPromptContext>).detail;
      if (detail?.trigger === "manual" && ["banner", "about_trigger", "footer", "header"].includes(detail.placement)) {
        open("newsletter", detail);
      }
    }
    window.addEventListener(NEWSLETTER_PROMPT_PREPARE_EVENT, prepare);
    window.addEventListener(NEWSLETTER_PROMPT_OPEN_EVENT, manual);
    return () => {
      window.removeEventListener(NEWSLETTER_PROMPT_PREPARE_EVENT, prepare);
      window.removeEventListener(NEWSLETTER_PROMPT_OPEN_EVENT, manual);
    };
  }, [open]);

  useEffect(() => {
    store.renewSession(Date.now());
  }, [store]);

  useEffect(() => {
    // A protected, intentional review of the returning-subscriber screen.
    if (!simulated || !canInviteToAccount || store.accountKnown() || !allowsAutomaticInvitation(pathname)) return;
    const url = new URL(window.location.href);
    if (url.hash !== returningPreviewHash) return;
    const frame = window.requestAnimationFrame(() => {
      url.hash = "";
      window.history.replaceState(window.history.state, "", url);
      open("account", { placement: "automatic_popup", trigger: "manual" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [canInviteToAccount, open, pathname, simulated, store]);

  useEffect(() => {
    startedAt.current ||= Date.now();
    if (!automatic || !guest || !allowsAutomaticInvitation(pathname)) return;
    let retry: number | undefined;
    let cancelled = false;
    let lastInteractionAt = startedAt.current;
    let lastRenew = 0;
    const select = (now: number) => automaticInvitation({
      now, knownAccount: store.accountKnown(), sessionSeen: seen.current || store.sessionSeen(now),
      newsletter: store.recognition(now), newsletterDismissals: store.dismissals("newsletter"),
      accountDismissals: store.dismissals("account"), accountsAvailable,
    });
    const age = () => Date.now() - startedAt.current;
    type AutomaticTrigger = Exclude<NewsletterPromptTrigger, "manual">;
    function schedule(trigger: AutomaticTrigger, delay: number) {
      window.clearTimeout(retry);
      retry = window.setTimeout(() => attempt(trigger), Math.max(delay, 250));
    }
    function mayOpen() {
      return document.visibilityState === "visible" && !hasActiveInteraction(dialog.current)
        && Date.now() - lastInteractionAt >= interactionGrace;
    }
    function attempt(trigger: AutomaticTrigger) {
      if (cancelled || active.current || !select(Date.now())) return;
      if (age() < NEWSLETTER_AUTO_PROMPT_MIN_PAGE_AGE_MS) {
        schedule(trigger, NEWSLETTER_AUTO_PROMPT_MIN_PAGE_AGE_MS - age());
        return;
      }
      if (!mayOpen()) {
        schedule(trigger, interactionGrace);
        return;
      }
      const claim = () => {
        if (cancelled || active.current || !mayOpen()) return;
        const next = select(Date.now());
        if (next) open(next, { placement: "automatic_popup", trigger });
      };
      // Serialize openings across tabs where supported. The shared timestamp
      // remains the fallback and the cross-tab browsing-session guard.
      if (navigator.locks) void navigator.locks.request("acd-newsletter-prompt", claim).catch(claim);
      else claim();
    }
    function interaction() {
      lastInteractionAt = Date.now();
      if (lastInteractionAt - lastRenew >= 60_000) {
        lastRenew = lastInteractionAt;
        store.renewSession(lastRenew);
      }
    }
    function scroll() {
      interaction();
      if (hasReachedNewsletterScrollThreshold({
        scrollY: window.scrollY, viewportHeight: window.innerHeight, documentHeight: document.documentElement.scrollHeight,
      })) schedule("scroll", interactionGrace);
    }
    const timer = window.setTimeout(() => attempt("timer"), Math.max(250, NEWSLETTER_AUTO_PROMPT_DELAY_MS - age()));
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("pointerdown", interaction, true);
    window.addEventListener("keydown", interaction, true);
    window.addEventListener("input", interaction, true);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(retry);
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("pointerdown", interaction, true);
      window.removeEventListener("keydown", interaction, true);
      window.removeEventListener("input", interaction, true);
    };
  }, [accountsAvailable, automatic, guest, open, pathname, store]);

  const isOpen = prompt !== null;
  useEffect(() => {
    const element = dialog.current;
    if (!isOpen || !element) return;
    element.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      element.close();
      document.body.style.overflow = overflow;
      returnFocus.current?.focus();
      returnFocus.current = null;
    };
  }, [isOpen]);

  const stage = prompt?.invitation;
  useEffect(() => {
    if (stage) heading.current?.focus();
  }, [stage]);

  const account = stage === "account";
  const receipt = stage === "receipt";
  const newsletter = !account && !receipt;

  return <dialog ref={dialog} className="newsletter-invitation" aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); close("escape"); }}
    onPointerDown={event => { if (event.target === event.currentTarget) close("backdrop"); }}>
    <section key={stage ?? "newsletter"} className="newsletter-invitation-content relative px-5 pb-5 pt-6 sm:px-8 sm:pb-7 sm:pt-8">
      <div aria-hidden="true" className="mx-auto mb-2 h-1 w-10 rounded-full bg-acd-border sm:hidden" />
      <button type="button" aria-label="Close" onClick={() => close("close_button")}
        className="absolute right-2 top-2 grid min-h-11 min-w-11 place-items-center rounded-[10px] text-acd-muted hover:bg-acd-green-pale focus-visible:outline-2 focus-visible:outline-acd-green">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      {account && prompt?.afterSubmission && <div role="status" className="mb-5 mr-7 rounded-[10px] bg-acd-green-pale px-3 py-2.5 text-sm text-acd-green-body">
        <strong>Check your inbox to confirm your newsletter subscription.</strong>
        {simulated && <span className="block">Preview simulation. No email was sent.</span>}
      </div>}
      <h2 ref={heading} id={titleId} tabIndex={-1} className="mx-auto mb-3 max-w-[520px] px-5 text-center font-serif text-[26px] leading-tight text-acd-navy outline-none sm:text-[30px]">
        {account ? "Make Africa Career Desk yours." : receipt ? "Check your inbox" : "Africa-focused career opportunities, straight to your inbox"}
      </h2>
      <p id={descriptionId} className="mx-auto mb-5 max-w-[480px] text-center text-[15px] text-acd-muted">
        {account ? "Create a free account to personalise your job search."
          : receipt ? simulated ? "This is a simulated newsletter request. No email was sent." : "Confirm your newsletter subscription using the link in your email."
          : "Get curated roles, deadline alerts and practical career intelligence."}
      </p>
      {simulated && stage === "newsletter" && <RehearsalForm onSubmitted={submitted} />}
      {!simulated && newsletter && prepared && <BeehiivPromptForm onSubmitted={submitted} />}
      {account && <ul className="mx-auto mb-5 grid w-fit gap-2 text-sm text-acd-navy sm:text-[15px]">
        {["Discover opportunities matching your preferences.", "Save and track jobs.", "Receive tailored job alerts."].map(benefit =>
          <li key={benefit} className="flex items-baseline gap-2.5"><span aria-hidden="true" className="font-semibold text-acd-green">✓</span>{benefit}</li>)}
      </ul>}
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {account && <Link href={CANDIDATE_SIGNUP_PATH} onClick={createAccount} className={cta}>Create my free account</Link>}
        <button type="button" onClick={() => close("not_now")} className={secondary}>
          {account ? "Maybe later" : receipt ? "Close" : "Not now"}
        </button>
      </div>
    </section>
  </dialog>;
}
