"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { setupDestination } from "@/app/account/onboarding/paths";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { discardBookmark } from "@/app/account/bookmark-intent";
import type { JobState } from "@/app/account/model";
import { watchCandidateSession } from "@/app/account/watch-candidate-session";
import { trackNewsletterCtaClicked } from "@/lib/analytics";
import { ReleaseFeatures } from "./ReleaseFeatures";
import {
  CANDIDATE_SIGNUP_PATH,
  NEWSLETTER_PROMPT_OPEN_EVENT,
  NEWSLETTER_PROMPT_PREPARE_EVENT,
  type NewsletterPromptContext,
} from "@/lib/newsletter-prompt";

const NAV_LINKS = [
  { label: "Jobs", href: "/" },
  { label: "Programmes", href: "/programmes" },
  { label: "Open Applications", href: "/open-applications" },
  { label: "For Employers", href: "/for-employers" },
];

const CANDIDATE_LINKS = [
  { label: "My Jobs", href: "/account/my-jobs" },
  { label: "My Profile", href: "/account/profile" },
  { label: "Account Settings", href: "/account/settings" },
];

const menuPaths: Record<string, string> = {
  "/account/my-jobs": "M6.5 4h11v16l-5.5-4-5.5 4z",
  "/account/profile": "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21c1.5-4 4.5-6 8-6s6.5 2 8 6",
  "/account/settings": "M4 7h10m4 0h2M4 17h4m4 0h8M18 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM12 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
};

function AccountMenuIcon({ action }: { action: string }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
    className="shrink-0 text-acd-green"><path d={menuPaths[action]} /></svg>;
}

type Session = {
  state: "guest" | "setup" | "candidate";
  identity?: { name: string; email: string };
  savedCount: number;
  setupNext?: string;
};

export default function Header() {
  const pathname = usePathname();
  return <HeaderNavigation key={pathname} pathname={pathname} />;
}

function HeaderNavigation({ pathname }: { pathname: string }) {
  const { candidate, newsletter } = useContext(ReleaseFeatures);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const stopWatching = useRef<() => void>(undefined);
  const [account, setAccount] = useState<Session | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);

  useEffect(() => {
    if (!candidate) return;
    let activeSession: AbortSignal | undefined;
    let countRequest: AbortController | undefined;

    async function refreshSavedCount() {
      countRequest?.abort();
      if (!activeSession || activeSession.aborted) return;
      countRequest = new AbortController();
      const signal = AbortSignal.any([activeSession, countRequest.signal]);
      let savedCount = 0;
      try {
        const response = await fetch("/account/action/my-jobs/?view=states", { signal, cache: "no-store" });
        if (response.ok) {
          const states = await response.json() as Record<string, JobState>;
          savedCount = Object.values(states).filter(state => state.saved && !state.archived).length;
        }
      } catch {
        // An unavailable count is omitted for this session.
      }
      if (!signal.aborted) setAccount(current => current?.state === "candidate" ? { ...current, savedCount } : current);
    }

    async function refresh(signal: AbortSignal) {
      const options = { signal, cache: "no-store" } as const;
      try {
        const response = await fetch("/account/session/", options);
        if (!response.ok || signal.aborted) return;
        const { state, next } = await response.json();
        if (state !== "guest" && state !== "setup" && state !== "candidate") return;
        let identity: Session["identity"];
        if (state === "candidate" && !signal.aborted) {
          const session = await fetch("/api/auth/get-session/", options);
          if (session.ok) {
            const { user } = await session.json();
            if (typeof user?.name === "string" && typeof user?.email === "string") {
              identity = { name: user.name, email: user.email };
            }
          }
        }
        if (signal.aborted) return;
        setAccount({ state, identity, savedCount: 0, setupNext: state === "setup" ? setupDestination(next) : undefined });
        if (state === "candidate") {
          activeSession = signal;
          void refreshSavedCount();
        }
      } catch {
        // An interrupted or unavailable session must never restore a previous identity.
      }
    }

    const unwatch = watchCandidateSession(refresh, () => {
      activeSession = undefined;
      countRequest?.abort();
      setAccount(null);
      setLogoutError(false);
    });
    const trackedJobsUpdated = () => { void refreshSavedCount(); };
    window.addEventListener("acd:tracked-jobs-updated", trackedJobsUpdated);
    const stop = () => {
      unwatch();
      countRequest?.abort();
      window.removeEventListener("acd:tracked-jobs-updated", trackedJobsUpdated);
    };
    stopWatching.current = stop;
    return stop;
  }, [candidate]);

  const session = account?.state;
  const signedIn = session === "candidate";
  const identity = account?.identity;
  const savedCount = account?.savedCount ?? 0;
  const initials = identity?.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  const publicLinks = session === "candidate" ? NAV_LINKS.filter(link => link.href !== "/for-employers") : NAV_LINKS;
  const accountLinks = session === "candidate" ? CANDIDATE_LINKS
    : session === "setup" && account?.setupNext ? [{ label: "Continue setup", href: account.setupNext }]
    : session === "guest" ? [
    { label: "Log in", href: "/account/start/" },
    { label: "Sign up", href: CANDIDATE_SIGNUP_PATH },
  ] : [];

  async function logOut() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError(false);
    discardBookmark();
    try {
      const response = await fetch("/api/auth/sign-out/", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      if (!response.ok) throw new Error();
      stopWatching.current?.();
      setAccount(null);
      window.location.assign("/");
    } catch {
      setLogoutError(true);
      setLoggingOut(false);
    }
  }

  const logoutControl = <div className="lg:border-t lg:border-acd-border lg:pt-1">
    <button type="button" className="flex min-h-12 w-full items-center gap-2.5 rounded-[10px] px-3 text-base font-medium hover:bg-acd-green-pale lg:min-h-11 lg:text-sm"
      disabled={loggingOut} onClick={() => { void logOut(); }}><span className="hidden lg:inline"><AccountMenuIcon action="logout" /></span>{loggingOut ? "Logging out…" : "Log out"}</button>
    {logoutError && <p role="alert" className="px-3 pb-2 text-sm text-acd-caution">We couldn’t log you out. Try again.</p>}
  </div>;

  function isActive(href: string) {
    if (href === "/") return pathname === "/" || pathname.startsWith("/jobs");
    return pathname.startsWith(href);
  }

  function prepareNewsletter() {
    window.dispatchEvent(new Event(NEWSLETTER_PROMPT_PREPARE_EVENT));
  }

  function openNewsletter() {
    const context: NewsletterPromptContext = {
      placement: "header",
      trigger: "manual",
    };

    trackNewsletterCtaClicked(context);
    setMenuOpen(false);
    window.dispatchEvent(
      new CustomEvent<NewsletterPromptContext>(NEWSLETTER_PROMPT_OPEN_EVENT, {
        detail: context,
      })
    );
  }

  return (
    <header className="border-b border-acd-border sticky top-0 z-40 bg-[rgba(251,251,248,0.9)] backdrop-saturate-[140%] backdrop-blur-[6px]">
      <div className="mx-auto flex max-w-[1180px] items-center justify-between gap-3 px-4 py-3 sm:gap-6 sm:px-8 sm:py-[18px]">
        {/* Logo */}
        <Link href="/" className="flex items-center gap-3 no-underline shrink-0 focus:outline-none focus-visible:shadow-[0_0_0_2px_rgba(22,82,42,0.28)] focus-visible:rounded-[11px]">
          <Image src="/brand/logo-arch-light.svg" alt="Africa Career Desk" width={273} height={44} priority className="h-9 w-auto sm:h-11" />
        </Link>

        {/* Desktop nav */}
        <nav aria-label="Main navigation" className="hidden lg:flex items-center gap-[26px]">
          {publicLinks.map(({ label, href }) => (
            <Link
              key={label}
              href={href}
              aria-current={isActive(href) ? "page" : undefined}
              className={`text-[15.5px] font-medium no-underline pb-[6px] pt-[6px] border-b-[2px] transition-colors focus:outline-none ${
                isActive(href)
                  ? "text-acd-navy border-acd-green"
                  : "text-acd-dim border-transparent hover:text-acd-navy focus-visible:shadow-[0_0_0_2px_rgba(22,82,42,0.28)] focus-visible:rounded-[3px]"
              }`}
            >
              {label}
            </Link>
          ))}
          {accountLinks.length > 0 && (signedIn ? (
            <div className="flex items-center gap-2.5">
              {session === "candidate" && <Link href="/account/my-jobs/" aria-label={savedCount ? `My Jobs, ${savedCount} saved` : "My Jobs"} className="relative grid size-11 place-items-center rounded-[10px] border border-acd-border-green bg-white text-acd-green hover:bg-acd-green-pale">
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M6.5 4h11v16l-5.5-4-5.5 4z"/></svg>
                {savedCount > 0 && <span aria-hidden="true" className="absolute -top-1.5 -right-1.5 min-w-5 rounded-full border-2 border-acd-surface bg-acd-green px-1 text-center text-[11px] font-semibold text-white">{savedCount}</span>}
              </Link>}
              <details className="relative" onKeyDown={event => {
                if (event.key === "Escape") {
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector("summary")?.focus();
                }
              }}>
                <summary aria-label="Account" className="grid size-11 cursor-pointer list-none place-items-center rounded-full border border-acd-border-hover bg-acd-green-tint text-sm font-semibold text-acd-green">
                  {initials || <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>}
                </summary>
                <div className="absolute right-0 top-[calc(100%+8px)] z-50 grid w-[250px] rounded-[14px] border border-acd-border bg-white p-2 shadow-lg">
                  {identity && <div className="mb-1 border-b border-acd-border px-3 py-2">
                    <p className="break-words text-sm font-semibold">{identity.name}</p>
                    <p className="break-all text-[12.5px] text-acd-muted">{identity.email}</p>
                  </div>}
                  {accountLinks.map(link => <Link key={link.href} href={link.href} className="flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-medium hover:bg-acd-green-pale"><AccountMenuIcon action={link.href} />{link.label}</Link>)}
                  {identity && logoutControl}
                </div>
              </details>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {accountLinks.map(link => <Link key={link.href} href={link.href} className={`inline-flex min-h-11 items-center rounded-[10px] px-3 text-sm font-semibold ${link.label === "Sign up" ? "bg-acd-green text-white hover:bg-acd-green-dark" : "border border-acd-control bg-white text-acd-navy hover:bg-acd-green-pale"}`}>{link.label}</Link>)}
            </div>
          ))}
          {newsletter && (!session || session === "guest") && (
            <button
              type="button"
              onClick={openNewsletter}
              onMouseEnter={prepareNewsletter}
              onFocus={prepareNewsletter}
              onPointerDown={prepareNewsletter}
              className="inline-flex min-h-[42px] items-center justify-center rounded-[10px] border border-acd-green bg-acd-green px-4 text-[14px] font-semibold text-white transition-colors hover:bg-acd-green-mid focus:outline-none focus:ring-2 focus:ring-acd-green focus:ring-offset-2"
            >
              Weekly Job Alerts
            </button>
          )}
        </nav>

        {/* Mobile hamburger */}
        <button
          ref={menuToggle}
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          aria-expanded={menuOpen}
          aria-controls="mobile-navigation"
          className="lg:hidden flex items-center justify-center w-11 h-11 border border-acd-control rounded-[10px] bg-white text-acd-navy cursor-pointer focus:outline-none focus-visible:shadow-[0_0_0_2px_rgba(22,82,42,0.28)]"
        >
          {menuOpen ? (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          ) : (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          )}
        </button>
      </div>

      {/* Mobile menu dropdown */}
      {menuOpen && (
        <nav id="mobile-navigation" aria-label="Mobile navigation" onKeyDown={event => {
          if (event.key === "Escape") {
            setMenuOpen(false);
            menuToggle.current?.focus();
          }
        }} className="lg:hidden absolute top-full left-0 right-0 bg-acd-surface border-b border-acd-border shadow-[0_16px_32px_-18px_rgba(20,43,63,0.28)] px-4 pb-[18px] pt-2 flex max-h-[calc(100dvh-68px)] flex-col gap-0.5 overflow-y-auto z-50">
          {publicLinks.map(({ label, href }) => (
            <Link
              key={label}
              href={href}
              aria-current={isActive(href) ? "page" : undefined}
              onClick={() => setMenuOpen(false)}
              className={`flex min-h-12 items-center px-3 py-3 text-left text-base font-medium no-underline rounded-[10px] transition-colors focus:outline-none ${
                isActive(href)
                  ? "text-acd-green-mid font-semibold"
                  : "text-acd-navy hover:bg-[#F0F4F0] focus-visible:shadow-[0_0_0_2px_rgba(22,82,42,0.28)]"
              }`}
            >
              {label}
            </Link>
          ))}
          {accountLinks.length > 0 && (signedIn ? (
            <div className="mt-2 grid border-t border-acd-border pt-2.5">
              {identity && <p className="px-3 pt-1 pb-1.5 text-[13px] text-acd-muted">Signed in as {identity.name}</p>}
              {accountLinks.map(link => (
                <Link key={link.href} href={link.href} onClick={() => setMenuOpen(false)}
                  className="flex min-h-12 items-center justify-between gap-2.5 rounded-[10px] px-3 text-base font-medium text-acd-navy hover:bg-acd-green-pale">
                  {link.label}
                  {link.label === "My Jobs" && savedCount > 0 && <span className="rounded-full bg-acd-green-pale px-2 text-xs" aria-label={`${savedCount} saved`}>{savedCount}</span>}
                </Link>
              ))}
              {identity && logoutControl}
            </div>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              {accountLinks.map(link => (
                <Link key={link.href} href={link.href} onClick={() => setMenuOpen(false)}
                  className={`flex min-h-11 items-center justify-center rounded-[10px] px-3 text-sm font-semibold ${link.label === "Sign up"
                    ? "bg-acd-green text-white hover:bg-acd-green-dark"
                    : "border border-acd-control bg-white text-acd-navy hover:bg-acd-green-pale"}`}>
                  {link.label}
                </Link>
              ))}
            </div>
          ))}
          {newsletter && (!session || session === "guest") && (
            <button
              type="button"
              onClick={openNewsletter}
              onFocus={prepareNewsletter}
              onPointerDown={prepareNewsletter}
              className="mt-2 inline-flex min-h-[46px] items-center justify-center rounded-[10px] border border-acd-green bg-acd-green px-4 text-[15px] font-semibold text-white transition-colors hover:bg-acd-green-mid focus:outline-none focus:ring-2 focus:ring-acd-green focus:ring-offset-2"
            >
              Get Weekly Job Alerts
            </button>
          )}
        </nav>
      )}
    </header>
  );
}
