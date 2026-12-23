import assert from "node:assert/strict";
import { test } from "node:test";
import {
  NEWSLETTER_AUTO_PROMPT_DELAY_MS, NEWSLETTER_AUTO_PROMPT_MIN_PAGE_AGE_MS,
  allowsAutomaticInvitation, automaticInvitation, beginNewsletterRegistration,
  consumeNewsletterRegistration, hasReachedNewsletterScrollThreshold, invitationStorage,
  markNewsletterRegistration,
} from "../../../src/lib/newsletter-prompt.ts";

const day = 86_400_000;
const now = Date.UTC(2026, 11, 12);

test("invites new visitors and suppresses registered users and seen sessions", () => {
  assert.equal(automaticInvitation({ now }), "newsletter");
  assert.equal(automaticInvitation({ now, knownAccount: true }), null);
  assert.equal(automaticInvitation({ now, sessionSeen: true }), null);
  assert.equal(automaticInvitation({ now, newsletter: { status: "opted_out", at: 0 }, accountsAvailable: true }), null);
});

test("uses independent 14, 14, 30 and 90 day dismissal windows", () => {
  for (const [count, days] of [[1, 14], [2, 14], [3, 30], [4, 90], [5, 90]]) {
    const at = now - days * day;
    const newsletterDismissals = { count, at };
    assert.equal(automaticInvitation({ now: now - 1, newsletterDismissals }), null);
    assert.equal(automaticInvitation({ now, newsletterDismissals, accountDismissals: { count: 9, at: now } }), "newsletter");
    const subscriber = { status: "recognized", at: now - 100 * day } as const;
    assert.equal(automaticInvitation({ now: now - 1, newsletter: subscriber, accountsAvailable: true, accountDismissals: { count, at } }), null);
    assert.equal(automaticInvitation({ now, newsletter: subscriber, accountsAvailable: true, accountDismissals: { count, at },
      newsletterDismissals: { count: 9, at: now } }), "account");
  }
});

test("recognized visitors and prior submissions wait 14 days before a standalone account invitation", () => {
  for (const status of ["recognized", "requested"] as const) {
    const newsletter = { status, at: now - 14 * day };
    assert.equal(automaticInvitation({ now: now - 1, newsletter, accountsAvailable: true }), null);
    assert.equal(automaticInvitation({ now, newsletter, accountsAvailable: true }), "account");
    assert.equal(automaticInvitation({ now, newsletter, accountsAvailable: false }), null);
    assert.equal(automaticInvitation({ now, newsletter, accountsAvailable: true, knownAccount: true }), null);
  }
});

test("retains legacy information and separates simulation and tab session storage", (t) => {
  const fakeStorage = () => {
    const map = new Map<string, string>();
    return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => map.set(key, value),
      removeItem: (key: string) => map.delete(key) };
  };
  const localStorage = fakeStorage();
  const sessionStorage = fakeStorage();
  const prior = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage, sessionStorage } });
  t.after(() => { if (prior) Object.defineProperty(globalThis, "window", prior); else Reflect.deleteProperty(globalThis, "window"); });

  const live = invitationStorage(false);
  const simulated = invitationStorage(true);
  localStorage.setItem("acd_newsletter_subscribed", "true");
  localStorage.setItem("acd_newsletter_popup_dismissed_at", new Date(now - day).toISOString());
  assert.deepEqual(live.recognition(now), { status: "recognized", at: now });
  assert.deepEqual(live.recognition(now + day), { status: "recognized", at: now });
  assert.equal(simulated.recognition(now), null);
  live.dismiss("newsletter", now);
  live.dismiss("account", now);
  assert.deepEqual(live.dismissals("newsletter"), { count: 2, at: now });
  assert.deepEqual(live.dismissals("account"), { count: 1, at: now });
  live.markSeen(now);
  assert.equal(simulated.sessionSeen(now), false);
  sessionStorage.removeItem("acd_newsletter_popup_shown"); // Same origin, different tab.
  assert.equal(live.sessionSeen(now + 60_000), true);
  live.renewSession(now + 60_000);
  assert.equal(live.sessionSeen(now + 30 * 60_000), true);
  assert.equal(live.sessionSeen(now + 31 * 60_000), false);
  simulated.submitted(now);
  assert.deepEqual(simulated.recognition(now), { status: "requested", at: now });
  assert.deepEqual(live.recognition(now), { status: "recognized", at: now });
  live.rememberAccount();
  assert.equal(simulated.accountKnown(), true);

  markNewsletterRegistration(false);
  assert.equal(consumeNewsletterRegistration(), false);
  markNewsletterRegistration(false);
  beginNewsletterRegistration();
  assert.equal(consumeNewsletterRegistration(), true);
  assert.equal(consumeNewsletterRegistration(), false);
  markNewsletterRegistration(true);
  beginNewsletterRegistration();
  assert.equal(consumeNewsletterRegistration(), false);
});

test("timing and route exclusions leave application, account and employer pages clear", () => {
  assert.equal(NEWSLETTER_AUTO_PROMPT_DELAY_MS, 40_000);
  assert.equal(NEWSLETTER_AUTO_PROMPT_MIN_PAGE_AGE_MS, 30_000);
  for (const route of ["/account/start/", "/onboarding/preferences/", "/account/profile/", "/for-employers/",
    "/jobs/example", "/programmes/example/", "/open-applications/example/", "/newsletter/confirmed/"]) {
    assert.equal(allowsAutomaticInvitation(route), false, route);
  }
  for (const route of ["/", "/about/", "/programmes/", "/jobs/category/private-markets/"]) {
    assert.equal(allowsAutomaticInvitation(route), true, route);
  }
  const page = { viewportHeight: 1000, documentHeight: 3000 };
  assert.equal(hasReachedNewsletterScrollThreshold({ ...page, scrollY: 1099 }), false);
  assert.equal(hasReachedNewsletterScrollThreshold({ ...page, scrollY: 1100 }), true);
  assert.equal(hasReachedNewsletterScrollThreshold({ scrollY: 0, viewportHeight: 1000, documentHeight: 1000 }), false);
});
