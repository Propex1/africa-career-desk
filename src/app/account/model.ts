import type { Opportunity } from "@/types";

export type Preferences = {
  careerInterests: string[];
  countries: string[];
  experience: string[];
  alerts: "daily" | "weekly" | "off";
};

export type Options = Omit<Preferences, "alerts">;
export type JobsBoardMatches = { preferences: Options; jobs: Opportunity[] };
export type JobState = { saved: boolean; applied: boolean; archived: boolean };
export type TrackedJob = JobState & { opportunityId: string; opportunity: Opportunity | null };
export const emptyJobState: JobState = { saved: false, applied: false, archived: false };

export type Profile = {
  currentEmployer?: string;
  position?: string;
  university?: string;
  highestQualification?: string;
  field?: string;
  graduationYear?: number;
};

export type Settings = { preferences: Preferences; profile: Profile; onboardingAboutPending?: boolean };
