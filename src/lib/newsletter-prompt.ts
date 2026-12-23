const day = 24 * 60 * 60 * 1000;
const initialAccountCooldown = 14 * day;
const sessionIdleLimit = 30 * 60 * 1000;

export const NEWSLETTER_PROMPT_OPEN_EVENT = "acd:newsletter-open";
export const NEWSLETTER_PROMPT_PREPARE_EVENT = "acd:newsletter-prepare";
export const NEWSLETTER_AUTO_PROMPT_DELAY_MS = 40_000;
export const NEWSLETTER_AUTO_PROMPT_MIN_PAGE_AGE_MS = 30_000;
export const NEWSLETTER_AUTO_PROMPT_SCROLL_THRESHOLD = 0.55;
export const CANDIDATE_SIGNUP_PATH = "/account/start/?mode=signup";

export type NewsletterPlacement = "banner" | "about_trigger" | "footer" | "header" | "automatic_popup";
export type NewsletterPromptTrigger = "manual" | "timer" | "scroll";
export type Invitation = "newsletter" | "account";

export interface NewsletterPromptContext {
  placement: NewsletterPlacement;
  trigger: NewsletterPromptTrigger;
}

interface Dismissals {
  count: number;
  at: number;
}

interface NewsletterRecognition {
  status: "requested" | "recognized" | "opted_out";
  at: number;
}

interface InvitationState {
  now: number;
  knownAccount?: boolean;
  sessionSeen?: boolean;
  newsletter?: NewsletterRecognition | null;
  newsletterDismissals?: Dismissals | null;
  accountDismissals?: Dismissals | null;
  accountsAvailable?: boolean;
}

export function isInvitationDue(now: number, dismissal?: Dismissals | null) {
  if (!dismissal) return true;
  const days = dismissal.count <= 2 ? 14 : dismissal.count === 3 ? 30 : 90;
  return now - dismissal.at >= days * day;
}

export function automaticInvitation({
  now, knownAccount, sessionSeen, newsletter, newsletterDismissals, accountDismissals, accountsAvailable,
}: InvitationState): Invitation | null {
  if (knownAccount || sessionSeen || newsletter?.status === "opted_out") return null;
  if (newsletter) {
    const accountReady = accountsAvailable && now - newsletter.at >= initialAccountCooldown && isInvitationDue(now, accountDismissals);
    return accountReady ? "account" : null;
  }
  return isInvitationDue(now, newsletterDismissals) ? "newsletter" : null;
}

export function allowsAutomaticInvitation(pathname: string) {
  if (/^\/(?:account|onboarding|for-employers|newsletter)(?:\/|$)/.test(pathname)) return false;
  // Leave job detail pages clear for the application action and its return path.
  return !/^\/(?:jobs|programmes|open-applications)\/(?!category\/|country\/)[^/]+/.test(pathname);
}

export function hasReachedNewsletterScrollThreshold(
  { scrollY, viewportHeight, documentHeight }: { scrollY: number; viewportHeight: number; documentHeight: number }
) {
  const scrollableDistance = documentHeight - viewportHeight;
  return scrollableDistance > 0 && scrollY / scrollableDistance >= NEWSLETTER_AUTO_PROMPT_SCROLL_THRESHOLD;
}

const legacyDismissalKey = "acd_newsletter_popup_dismissed_at";
const legacySubscribedKey = "acd_newsletter_subscribed";
const shownKey = "acd_newsletter_popup_shown";
const accountKey = "acd_account_recognized";
const registrationKey = "acd_newsletter_registration";

function browserStorage(type: "localStorage" | "sessionStorage", key: string, value?: string | null) {
  try {
    const storage = window[type];
    if (value === undefined) return storage.getItem(key);
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // Storage denial must not break browsing or subscription.
  }
  return null;
}

function storedRecord(key: string): unknown {
  try {
    const value = browserStorage("localStorage", key);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function parseDismissals(value: unknown): Dismissals | null {
  if (!value || typeof value !== "object") return null;
  const { count, at } = value as Dismissals;
  return Number.isInteger(count) && count > 0 && Number.isFinite(at) ? { count, at } : null;
}

function parseRecognition(value: unknown): NewsletterRecognition | null {
  if (!value || typeof value !== "object") return null;
  const { status, at } = value as NewsletterRecognition;
  return (status === "requested" || status === "recognized" || status === "opted_out") && Number.isFinite(at)
    ? { status, at } : null;
}

export function invitationStorage(simulated: boolean) {
  const prefix = simulated ? "acd_newsletter_rehearsal" : "acd_newsletter";
  const recognitionKey = prefix + "_recognition";
  const sessionKey = simulated ? prefix + "_shown" : shownKey;
  const activityKey = prefix + "_session_activity";
  const dismissalKey = (kind: Invitation) => prefix + "_" + kind + "_dismissals";
  const save = (key: string, value: object) => browserStorage("localStorage", key, JSON.stringify(value));
  // Older versions recorded form submission as subscription. Recognize the
  // browser without inferring confirmation or an original subscription date.
  function recognition(now: number) {
    const current = parseRecognition(storedRecord(recognitionKey));
    if (current) return current;
    if (simulated || browserStorage("localStorage", legacySubscribedKey) !== "true") return null;
    const migrated = { status: "recognized", at: now } as const;
    save(recognitionKey, migrated);
    return migrated;
  }
  function dismissals(kind: Invitation) {
    const current = parseDismissals(storedRecord(dismissalKey(kind)));
    if (current || simulated || kind !== "newsletter") return current;
    const old = browserStorage("localStorage", legacyDismissalKey);
    const at = old ? Date.parse(old) : NaN;
    return Number.isFinite(at) ? { count: 1, at } : null;
  }
  function crossTabSessionSeen(now: number) {
    const activity = Number(browserStorage("localStorage", activityKey));
    return activity > 0 && now - activity < sessionIdleLimit;
  }
  return {
    recognition,
    dismissals,
    accountKnown: () => browserStorage("localStorage", accountKey) === "true",
    rememberAccount: () => browserStorage("localStorage", accountKey, "true"),
    sessionSeen: (now: number) => browserStorage("sessionStorage", sessionKey) === "true" || crossTabSessionSeen(now),
    markSeen(now: number) {
      browserStorage("sessionStorage", sessionKey, "true");
      browserStorage("localStorage", activityKey, String(now));
    },
    renewSession(now: number) {
      if (browserStorage("sessionStorage", sessionKey) === "true" || crossTabSessionSeen(now)) {
        browserStorage("localStorage", activityKey, String(now));
      }
    },
    dismiss(kind: Invitation, now: number) {
      save(dismissalKey(kind), { count: (dismissals(kind)?.count ?? 0) + 1, at: now });
    },
    submitted(now: number) {
      save(recognitionKey, { status: "requested", at: now });
    },
  };
}

export function markNewsletterRegistration(simulated: boolean) {
  browserStorage("sessionStorage", registrationKey, simulated ? null : "clicked");
}

export function beginNewsletterRegistration() {
  if (browserStorage("sessionStorage", registrationKey) === "clicked") {
    browserStorage("sessionStorage", registrationKey, "started");
  }
}

export function consumeNewsletterRegistration(): boolean {
  const source = browserStorage("sessionStorage", registrationKey);
  browserStorage("sessionStorage", registrationKey, null);
  return source === "started";
}
