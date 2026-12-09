"use client";

import Image from "next/image";
import { useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { OnboardingDraftContext } from "../../onboarding/draft-context";
import { aboutYouPath, preferencesPath } from "./paths";
import { discardBookmark } from "../bookmark-intent";
import type { Options, Preferences, Profile } from "../model";
import PreferencesForm from "../PreferencesForm";
import { PersonalInformation } from "../ProfileTabs";
import "./onboarding.css";

export default function OnboardingFlow({ step, options, preferences, profile }: {
  step: 2 | 3;
  options: Options;
  preferences: Preferences | null;
  profile: Profile;
}) {
  const router = useRouter();
  const { draft, update } = useContext(OnboardingDraftContext);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
    window.scrollTo(0, 0);
  }, [step]);

  async function logOut() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError(false);
    try {
      const response = await fetch("/account/action/sign-out/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error();
      discardBookmark();
      window.location.replace("/");
    } catch {
      setLogoutError(true);
      setLoggingOut(false);
    }
  }

  return <div className="candidate-onboarding">
    <header className="border-b border-acd-border bg-white">
      <div className="mx-auto flex max-w-[780px] flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
        <Image src="/brand/logo-arch-light.svg" alt="Africa Career Desk" width={273} height={44} className="h-8 w-auto sm:h-10" />
        <button type="button" onClick={() => void logOut()} disabled={loggingOut}
          className="min-h-11 rounded-lg px-2 text-sm font-semibold text-acd-green underline">
          {loggingOut ? "Logging out…" : "Log out"}
        </button>
        {logoutError && <p role="alert" className="w-full text-sm text-acd-caution">We couldn’t log you out. Try again.</p>}
      </div>
    </header>
    <section className="mx-auto max-w-[780px] px-4 py-7 sm:px-6 sm:py-11" aria-labelledby="onboarding-heading">
      <p className="mb-3 flex items-center gap-3 text-sm font-semibold text-acd-green">
        <span className="flex gap-1" aria-hidden="true">
          {[1, 2, 3].map(number => <span key={number} className={`h-1 w-7 rounded-full ${number <= step ? "bg-acd-green" : "bg-acd-border"}`} />)}
        </span>
        Step {step} of 3
      </p>
      <h1 id="onboarding-heading" ref={heading} tabIndex={-1} className="mb-2 font-serif text-3xl sm:text-4xl">
        {step === 2 ? "Set your job preferences" : "Tell us about yourself"}
      </h1>
      <p className="mb-6 text-acd-muted">
        {step === 2
          ? "Choose your career areas, markets, experience levels and email alert frequency to personalise your For You feed."
          : "Add any details you’d like to include, or skip this step. You can edit them later in My Profile."}
      </p>
      {step === 2 && <PreferencesForm options={options} saved={draft.preferences ?? preferences} onContinue={next => {
        update({ preferences: next });
        router.push(aboutYouPath);
      }} />}
      {step === 3 && <PersonalInformation profile={draft.profile ?? profile} onboarding persistCompletion onBack={next => {
        update({ profile: next });
        router.push(preferencesPath);
      }} />}
    </section>
  </div>;
}
