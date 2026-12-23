"use client";

import { useState, type ReactNode } from "react";
import { OnboardingDraftContext, type OnboardingDraft } from "./draft-context";

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<OnboardingDraft>({});
  return <OnboardingDraftContext.Provider value={{
    draft,
    update: values => setDraft(previous => ({ ...previous, ...values })),
  }}>{children}</OnboardingDraftContext.Provider>;
}
