"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { trackNewsletterCtaClicked } from "@/lib/analytics";
import { NEWSLETTER_ENABLED } from "@/lib/features";
import {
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
  { label: "For You", href: "/account/for-you" },
  { label: "My Jobs", href: "/account/my-jobs" },
  { label: "My Profile", href: "/account/profile" },
  { label: "Account Settings", href: "/account/settings" },
];

export default function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();

  const [session, setSession] = useState<"guest" | "setup" | "candidate" | null>(null);
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    const controller = new AbortController();
    fetch("/account/session/", { signal: controller.signal })
      .then(async response => { if (response.ok) setSession((await response.json()).state); })
      .catch(() => {});
    return () => controller.abort();
  }, [pathname]);

  const publicLinks = session === "candidate" ? NAV_LINKS.filter(link => link.href !== "/for-employers") : NAV_LINKS;
  const accountLinks = session === "candidate" ? CANDIDATE_LINKS : session ? [
    { label: "Log in", href: "/account/start/" },
    { label: "Sign up", href: "/account/start/?mode=signup" },
  ] : [];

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
      <div className="max-w-[1180px] mx-auto px-4 sm:px-8 min-h-[74px] flex items-center justify-between gap-3 sm:gap-6">
        {/* Logo */}
        <Link href="/" className="flex items-center gap-3 no-underline shrink-0 focus:outline-none focus-visible:shadow-[0_0_0_2px_rgba(22,82,42,0.28)] focus-visible:rounded-[11px]">
          <Image src="/brand/logo-arch-light.svg" alt="Africa Career Desk" width={224} height={36} priority className="h-auto w-[175px] sm:w-[224px]" />
        </Link>

        {/* Desktop nav */}
        <nav aria-label="Main navigation" className="hidden lg:flex items-center gap-[30px]">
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
          {accountLinks.length > 0 && (session === "candidate" ? (
            <details key={pathname} className="relative">
              <summary className="flex min-h-11 cursor-pointer items-center rounded-[10px] bg-acd-green-pale px-3 font-semibold text-acd-green">Account</summary>
              <div className="absolute right-0 z-50 grid min-w-44 rounded-xl border border-acd-border bg-white p-2 shadow-sm">
                {accountLinks.map(link => <Link key={link.href} href={link.href} className="rounded-lg px-3 py-2 hover:bg-acd-green-pale">{link.label}</Link>)}
              </div>
            </details>
          ) : (
            <div className="flex items-center gap-2">
              {accountLinks.map(link => <Link key={link.href} href={link.href} className={`inline-flex min-h-11 items-center rounded-[10px] px-3 text-sm font-semibold ${link.label === "Sign up" ? "bg-acd-green text-white" : "text-acd-green"}`}>{link.label}</Link>)}
            </div>
          ))}
          {NEWSLETTER_ENABLED && !session && (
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
          onClick={() => setMenuOpen((v) => !v)}
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          aria-expanded={menuOpen}
          aria-controls="mobile-navigation"
          className="lg:hidden flex items-center justify-center w-11 h-11 border border-acd-border-light rounded-[11px] bg-white text-acd-navy cursor-pointer focus:outline-none focus-visible:shadow-[0_0_0_2px_rgba(22,82,42,0.28)]"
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
        <div id="mobile-navigation" className="lg:hidden absolute top-full left-0 right-0 bg-acd-surface border-b border-acd-border shadow-[0_16px_32px_-18px_rgba(20,43,63,0.28)] px-4 pb-4 pt-2 flex max-h-[calc(100dvh-74px)] flex-col gap-1 overflow-y-auto z-50">
          {publicLinks.map(({ label, href }) => (
            <Link
              key={label}
              href={href}
              aria-current={isActive(href) ? "page" : undefined}
              onClick={() => setMenuOpen(false)}
              className={`text-left no-underline text-[16px] font-medium px-3 py-[13px] rounded-[9px] transition-colors focus:outline-none ${
                isActive(href)
                  ? "text-acd-green-mid font-semibold"
                  : "text-acd-navy hover:bg-[#F0F4F0] focus-visible:shadow-[0_0_0_2px_rgba(22,82,42,0.28)]"
              }`}
            >
              {label}
            </Link>
          ))}
          {accountLinks.map(link => <Link key={link.href} href={link.href} onClick={() => setMenuOpen(false)}
            className="flex min-h-11 items-center rounded-lg px-3 font-semibold text-acd-green hover:bg-acd-green-pale">{link.label}</Link>)}
          {NEWSLETTER_ENABLED && !session && (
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
        </div>
      )}
    </header>
  );
}
