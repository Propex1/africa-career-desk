import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import type { Options } from "@/app/account/model";
import { onboardingPaths, readCandidateAccount } from "@/lib/candidate-account-state";
import { candidateEntryMode, candidateSessionService } from "@/lib/candidate-session";
import OnboardingFlow from "@/app/account/onboarding/OnboardingFlow";

export const metadata: Metadata = { title: "Candidate onboarding", robots: { index: false, follow: false } };

export default async function OnboardingPage({ params }: { params: Promise<{ step: string }> }) {
  const { step } = await params;
  if (step !== "preferences" && step !== "about-you") notFound();
  if (!await candidateEntryMode()) notFound();

  const service = await candidateSessionService();
  const account = await readCandidateAccount(service);
  if (account.state === "guest") redirect("/account/start/");
  if (account.state === "candidate") redirect("/");

  const unavailable = <p role="alert" className="mx-auto max-w-xl px-4 py-12">
    We couldn’t load your setup. Refresh the page to try again.
  </p>;
  if (account.state === "unavailable" || !service) return unavailable;
  if (step === "about-you" && account.onboardingStep === "preferences") redirect(onboardingPaths.preferences);

  let options: Options;
  try {
    const response = await service("candidate/options");
    if (!response.ok) return unavailable;
    options = await response.json() as Options;
  } catch {
    return unavailable;
  }
  return <OnboardingFlow step={step === "preferences" ? 2 : 3} options={options}
    preferences={account.settings?.preferences ?? null} profile={account.settings?.profile ?? {}} />;
}
