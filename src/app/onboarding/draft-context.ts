import { createContext } from "react";
import type { Preferences, Profile } from "../account/model";

export type OnboardingDraft = { preferences?: Preferences; profile?: Profile };

export const OnboardingDraftContext = createContext<{
  draft: OnboardingDraft;
  update: (values: OnboardingDraft) => void;
}>({ draft: {}, update: () => {} });
