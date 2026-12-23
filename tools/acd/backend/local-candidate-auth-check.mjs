import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const sessionPath = process.argv[2];
const { origin, candidateAuth, simulatedOutbox } = JSON.parse(await readFile(sessionPath, "utf8"));
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(candidateAuth, true);
assert.equal(simulatedOutbox, sessionPath + ".outbox.jsonl");
assert.equal((await stat(simulatedOutbox)).mode & 0o777, 0o600);

function browser() {
  const cookies = new Map();
  return async (path, body, status = 200, requestOrigin = origin) => {
    const target = new URL(path, origin);
    assert.equal(target.origin, origin);
    const url = target.href;
    const headers = { Cookie: [...cookies.values()].join("; ") };
    if (body !== undefined) Object.assign(headers, { Origin: requestOrigin, "Content-Type": "application/json" });
    const options = {
      method: body === undefined ? "GET" : "POST", headers, redirect: "manual",
      body: body === undefined ? undefined : JSON.stringify(body),
    };
    let response = await fetch(url, options);
    if (response.status === 429 && status !== 429) {
      const wait = Number(response.headers.get("retry-after"));
      assert.ok(wait > 0 && wait <= 60, "Unexpected auth rate limit window");
      await delay(wait * 1000 + 250);
      response = await fetch(url, options);
    }
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0], name = pair.slice(0, pair.indexOf("="));
      if (/;\s*Max-Age=0(?:;|$)/i.test(cookie)) cookies.delete(name);
      else cookies.set(name, pair);
    }
    assert.equal(response.status, status, `${body === undefined ? "GET" : "POST"} ${target.pathname} status`);
    return response;
  };
}

async function message(kind, to) {
  const raw = await readFile(simulatedOutbox, "utf8");
  const latest = raw.trim().split("\n").filter(Boolean).map(line => JSON.parse(line)).findLast(row => row.kind === kind && row.to === to);
  assert.ok(latest, "Missing simulated " + kind + " message");
  const url = new URL(latest.url);
  assert.equal(url.origin, origin);
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}

const auth = "/api/auth/", start = "/account/start/";
const email = "alice-" + randomUUID() + "@example.invalid";
const otherEmail = "bob-" + randomUUID() + "@example.invalid";
const newEmail = "changed-" + randomUUID() + "@example.invalid";
const password = randomUUID(), replacement = randomUUID(), resetPassword = randomUUID();
const alice = browser(), bob = browser(), otherSession = browser(), guest = browser();
const settingsState = async request => (await (await request("/account/session/")).json()).state;
const user = async request => (await (await request(auth + "get-session/")).json())?.user;
const login = (request, address, pass, status = 200) => request(auth + "sign-in/email/", { email: address, password: pass }, status);
const signup = (request, address, name, pass = password, status = 200, requestOrigin = origin) =>
  request(auth + "sign-up/email/", { email: address, name, password: pass, callbackURL: start }, status, requestOrigin);
const registerPreferences = request => request("/account/action/preferences/", {
  careerInterests: ["private-equity-growth"], countries: ["Kenya"], experience: ["Analyst"], alerts: "weekly",
});

assert.equal(await settingsState(guest), "guest");
await signup(guest, "synthetic@example.com", "Synthetic", password, 400);
await signup(guest, email, "Synthetic Alice", password, 404, "https://example.invalid");
await signup(alice, email, "Synthetic Alice");
await login(alice, email, password, 403);
assert.equal(await settingsState(alice), "guest");
await alice(await message("verification", email), undefined, 302);
await login(alice, email, password);
assert.equal((await user(alice)).email, email);
assert.equal(await settingsState(alice), "setup");
const { candidateId, preferences } = await (await registerPreferences(alice)).json();
assert.deepEqual(preferences.careerInterests, ["private-equity-growth"]);
assert.deepEqual(await (await alice("/account/action/opt-out/", {})).json(), { alerts: "off" });
await alice("/account/action/profile/", { position: "Synthetic local analyst" });
await alice(auth + "update-user/", { name: "Synthetic Alice Updated" });
assert.equal((await user(alice)).name, "Synthetic Alice Updated");
assert.equal(await settingsState(alice), "candidate");
await alice("/account/for-you/");
const catalogue = await (await guest("/freshness.json")).json();
const opportunity = catalogue.jobs[0];
assert.ok(opportunity?.id);
await guest("/jobs/" + opportunity.slug + "/");
await alice("/account/action/my-jobs/", {
  opportunityId: opportunity.id, state: { saved: true, applied: false, archived: false }, requestKey: randomUUID(),
});
const savedPath = "/account/action/my-jobs/?id=" + encodeURIComponent(opportunity.id);
assert.equal((await (await alice(savedPath)).json()).saved, true);
await alice("/account/action/my-jobs/", {
  opportunityId: opportunity.id, state: { saved: true, applied: true, archived: false }, requestKey: randomUUID(),
});
assert.equal((await (await alice(savedPath)).json()).applied, true);
await guest(savedPath, undefined, 404);
await signup(bob, otherEmail, "Synthetic Bob");
await bob(await message("verification", otherEmail), undefined, 302);
await login(bob, otherEmail, password);
await registerPreferences(bob);
assert.equal((await (await bob(savedPath)).json()).saved, false);
console.log("Verified registration, account isolation, onboarding, profile, For You and saved jobs.");

await login(otherSession, email, password);
await alice(auth + "change-password/", { currentPassword: password, newPassword: replacement, revokeOtherSessions: true });
assert.equal(await user(otherSession), undefined);
await alice("/account/action/sign-out/", {}, 303);
assert.equal(await settingsState(alice), "guest");
await alice("/account/profile/", undefined, 404);
await alice(auth + "request-password-reset/", { email, redirectTo: start + "?mode=reset" });
const reset = await alice(await message("reset", email), undefined, 302);
const destination = new URL(reset.headers.get("location"), origin);
assert.equal(destination.origin, origin);
const token = destination.searchParams.get("token");
assert.ok(token);
await alice(auth + "reset-password/", { token, newPassword: resetPassword });
await alice(auth + "reset-password/", { token, newPassword: password }, 400);
await login(alice, email, resetPassword);
await alice(auth + "change-email/", { newEmail, callbackURL: "/account/settings/" });
await alice(await message("email-change", email), undefined, 302);
await alice(await message("verification", newEmail), undefined, 302);
assert.equal((await user(alice)).email, newEmail);
assert.equal((await (await registerPreferences(alice)).json()).candidateId, candidateId);
assert.equal((await (await alice(savedPath)).json()).applied, true);
console.log("Verified password change, other-session revocation, simulated reset and verified email change.");

await alice(auth + "delete-user/", {}, 400);
await alice(auth + "delete-user/", { password: resetPassword });
assert.equal(await user(alice), undefined);
assert.equal(await settingsState(alice), "guest");
await alice(savedPath, undefined, 404);
assert.equal((await user(bob)).email, otherEmail);
assert.equal((await (await bob(savedPath)).json()).saved, false);
await bob(auth + "sign-out/", {});
assert.equal(await settingsState(bob), "guest");
console.log("Verified password-confirmed deletion and unaffected second account.");

const vacancy = { intent: "vacancy", organisation: "Synthetic Employer",
  contactEmail: "intake@example.invalid", vacancyLink: "https://example.invalid/role" };
const requestKey = randomUUID(), enquiryPath = "/api/acd-local/employer-enquiries/";
const receipt = await (await guest(enquiryPath, { requestKey, enquiry: vacancy })).json();
assert.match(receipt.receipt, /^[a-f0-9-]{36}$/);
assert.deepEqual(await (await guest(enquiryPath, { requestKey, enquiry: vacancy })).json(), receipt);
await guest(enquiryPath, { requestKey, enquiry: { ...vacancy, vacancyLink: "https://example.invalid/changed" } }, 409);
await guest(enquiryPath, { requestKey: randomUUID(), enquiry: { ...vacancy, vacancyLink: undefined } }, 400);
await guest(enquiryPath, { requestKey: randomUUID(), enquiry: { ...vacancy, vacancyLink: "http://example.invalid/role" } }, 400);
await guest(enquiryPath, { requestKey: randomUUID(), enquiry: { ...vacancy, intent: "promotion", message: "Request" } }, 400);
await guest(enquiryPath, { requestKey: randomUUID(), enquiry: {
  ...vacancy, intent: "promotion", contactName: "Synthetic Contact", message: "Request",
} });
console.log("Verified structured vacancy intake, idempotency and intent-specific validation.");
