import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import { postgresCandidateService } from "./candidates.ts";
import { migrate, transaction } from "./database.ts";
import { localPool } from "./local.ts";
import { isPreviewCandidateRequest, previewCandidateAuth } from "./preview-candidate-auth.ts";
import type { TransactionalMailTransport } from "./preview-owner-mail.ts";

test("isolated preview credentials persist in PostgreSQL and gate protected data", async t => {
  const admin = localPool();
  const pools: Pool[] = [];
  t.after(async () => {
    await Promise.allSettled(pools.map(pool => pool.end()));
    await admin.end();
  });
  await migrate(admin);
  const boundaries = await readFile(new URL("./preview-candidate-boundaries.sql", import.meta.url), "utf8");
  await transaction(admin, db => db.query(boundaries));
  const connectionString = process.env.ACD_PHASE1_DATABASE_URL;
  const owner = new Pool({ connectionString, options: "-c search_path=acd_preview_identity,pg_catalog" });
  pools.push(owner);

  async function login(role: string, searchPath = "pg_catalog") {
    const url = new URL(connectionString!);
    const username = "preview_test_" + randomBytes(8).toString("hex");
    const password = randomBytes(24).toString("hex");
    const { rows: [statement] } = await admin.query<{ create: string }>(
      "SELECT format('CREATE ROLE %I LOGIN PASSWORD %L IN ROLE %I', $1::text, $2::text, $3::text) AS create",
      [username, password, role],
    );
    await admin.query(statement.create);
    url.username = username;
    url.password = password;
    const pool = new Pool({ connectionString: url.href, options: "-c search_path=" + searchPath });
    pools.push(pool);
    return pool;
  }

  const [identity, candidate, lock, operator] = await Promise.all([
    login("acd_preview_identity_runtime", "acd_preview_identity,pg_catalog"),
    login("acd_candidate_service"),
    login("acd_preview_candidate_lock"),
    login("acd_preview_outbox_operator"),
  ]);
  const origin = "https://synthetic-acd-preview.vercel.app";
  const config = { origin, secret: randomBytes(32).toString("base64url"),
    identityKey: randomBytes(32), candidateDatabase: candidate, lockDatabase: lock };
  const auth = previewCandidateAuth({ ...config, authDatabase: identity });
  const secondInstance = previewCandidateAuth({ ...config, authDatabase: identity });
  await previewCandidateAuth({ ...config, authDatabase: owner }).migrateIdentity();

  const settings = { mode: "preview", origin };
  const verifyRequest = (target: string, inboundOrigin: string, fetchSite: string) =>
    new Request(target, { method: "POST", headers: { origin: inboundOrigin, "sec-fetch-site": fetchSite } });
  assert.ok(isPreviewCandidateRequest(verifyRequest(origin, origin, "same-origin"), settings));
  assert.equal(isPreviewCandidateRequest(verifyRequest(origin, origin, "same-origin"), { ...settings, mode: "production" }), false);
  assert.equal(isPreviewCandidateRequest(verifyRequest(origin, "https://other.invalid", "cross-site"), settings), false);
  assert.equal(isPreviewCandidateRequest(verifyRequest("https://other.invalid", origin, "same-origin"), settings), false);
  assert.equal(isPreviewCandidateRequest(new Request(origin, { method: "POST" }), settings), false);

  let cookie = "";
  const request = (path: string, body?: Record<string, unknown>, replica = auth, requestOrigin = origin) => {
    const headers = new Headers({ cookie });
    if (body) {
      headers.set("origin", requestOrigin);
      headers.set("content-type", "application/json");
    }
    return replica.handle(new URL(origin + "/v1/auth/" + path), body ? "POST" : "GET", headers, body);
  };
  const email = "candidate-" + randomUUID() + "@example.invalid";
  const password = "Signup";
  const resetPassword = "Reset6";
  const longerPassword = randomUUID();
  const tooShort = "short";
  const tooLong = "a".repeat(129);
  const signup = { email, password, name: "Synthetic Preview Candidate", callbackURL: "/account/start/" };
  assert.equal((await request("sign-up/email", signup, auth, "https://other.invalid")).status, 403);
  assert.equal((await request("sign-up/email", { ...signup, email: "human@example.com" })).status, 400);
  assert.equal((await request("sign-up/email", { ...signup, password: tooShort })).status, 400);
  assert.equal((await request("sign-up/email", { ...signup, password: tooLong })).status, 400);
  assert.equal((await request("sign-up/email", signup)).status, 200);
  await assert.rejects(identity.query("SELECT * FROM acd_preview_mail.auth_outbox"), { code: "42501" });
  await assert.rejects(candidate.query("SELECT * FROM acd_preview_mail.current_auth_outbox"), { code: "42501" });
  await assert.rejects(lock.query("SELECT * FROM acd_preview_mail.current_auth_outbox"), { code: "42501" });
  await assert.rejects(operator.query("SELECT * FROM acd_preview_identity.\"user\""), { code: "42501" });
  await assert.rejects(identity.query("CREATE TABLE acd_preview_identity.disallowed(id int)"), { code: "42501" });
  const { rows: [message] } = await operator.query<{ entry_url: string }>(
    "SELECT entry_url FROM acd_preview_mail.current_auth_outbox WHERE recipient=$1 AND kind='verification'", [email],
  );
  const verify = new URL(message.entry_url);
  assert.equal(verify.origin, origin);
  assert.equal((await request("verify-email" + verify.search)).status, 302);

  assert.equal((await request("request-password-reset", { email, redirectTo: "/account/start/?mode=reset" })).status, 200);
  const { rows: [resetMail] } = await operator.query<{ entry_url: string }>(
    "SELECT entry_url FROM acd_preview_mail.current_auth_outbox WHERE recipient=$1 AND kind='reset'", [email],
  );
  const resetLink = new URL(resetMail.entry_url);
  assert.equal(resetLink.origin, origin);
  const resetPage = await request(resetLink.pathname.slice("/api/auth/".length) + resetLink.search);
  assert.equal(resetPage.status, 302);
  const resetToken = new URL(resetPage.headers.get("location")!, origin).searchParams.get("token");
  assert.ok(resetToken);
  assert.equal((await request("reset-password", { token: resetToken, newPassword: tooShort })).status, 400);
  assert.equal((await request("reset-password", { token: resetToken, newPassword: tooLong })).status, 400);
  assert.equal((await request("reset-password", { token: resetToken, newPassword: resetPassword })).status, 200);

  // The Better Auth database bucket covers both service instances.
  const logins = await Promise.all(Array.from({ length: 6 }, (_, index) =>
    request("sign-in/email", { email, password: resetPassword }, index % 2 ? auth : secondInstance),
  ));
  assert.ok(logins.some(response => response.status === 200));
  assert.ok(logins.some(response => response.status === 429));
  assert.ok((await owner.query('SELECT count(*)::int AS count FROM "rateLimit"')).rows[0].count > 0);
  const signedIn = logins.find(response => response.status === 200)!;
  const sessionCookie = signedIn.headers.getSetCookie().find(value => value.startsWith("__Secure-acd_candidate.session_token="));
  assert.ok(sessionCookie && /; secure(?:;|$)/i.test(sessionCookie) && /; httponly(?:;|$)/i.test(sessionCookie));
  cookie = sessionCookie.split(";")[0];
  const changePassword = (newPassword: string) => request("change-password", { currentPassword: resetPassword, newPassword });
  assert.equal((await changePassword(tooShort)).status, 400);
  assert.equal((await changePassword(tooLong)).status, 400);
  const changed = await changePassword(longerPassword);
  assert.equal(changed.status, 200);
  const updatedSessionCookie = changed.headers.getSetCookie().find(value => value.startsWith("__Secure-acd_candidate.session_token="));
  assert.ok(updatedSessionCookie);
  cookie = updatedSessionCookie.split(";")[0];
  assert.equal(await auth.withIdentity(new Headers({ cookie: sessionCookie.split(";")[0] }), async current => current), null);
  const headers = new Headers({ cookie });
  const user = await secondInstance.withIdentity(headers, async current => current);
  assert.equal(user?.verifiedEmail, email);
  assert.equal(await secondInstance.withIdentity(new Headers(), async current => current), null);
  const service = postgresCandidateService(candidate, { identityKey: config.identityKey, resolveIdentity: async () => user });
  const registered = await service.register({
    profile: { position: "Synthetic analyst" },
    preferences: { careerInterests: ["private-markets"], countries: ["Kenya"], experience: ["Analyst"], alerts: "off" },
  });
  assert.equal(registered.profile.position, "Synthetic analyst");

  let release!: () => void;
  let entered!: () => void;
  const block = new Promise<void>(resolve => { release = resolve; });
  const acquired = new Promise<void>(resolve => { entered = resolve; });
  const activeRead = auth.withIdentity(headers, async () => { entered(); await block; });
  await acquired;
  const deletion = request("delete-user", { password: longerPassword }, secondInstance);
  try {
    let waiting = false;
    for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
      const { rows: [state] } = await admin.query("SELECT EXISTS (SELECT FROM pg_locks WHERE locktype='advisory' AND NOT granted) AS waiting");
      waiting = state.waiting;
      if (!waiting) await delay(20);
    }
    assert.ok(waiting, "another instance must wait for the active candidate operation");
  } finally {
    release();
    await activeRead;
  }
  assert.equal((await deletion).status, 200);
  assert.equal(await auth.withIdentity(headers, async current => current), null);
  const { rows: [privacy] } = await admin.query("SELECT count(*)::int AS count FROM acd.candidate_accounts WHERE id=$1", [registered.candidateId]);
  assert.equal(privacy.count, 0);
  await admin.query("UPDATE acd_preview_mail.auth_outbox SET created_at=now()-interval '16 minutes'");
  assert.equal((await operator.query("SELECT * FROM acd_preview_mail.current_auth_outbox")).rowCount, 0);
  assert.ok(Number((await operator.query("SELECT acd_preview_mail.purge_expired() AS removed")).rows[0].removed) > 0);
  assert.equal((await operator.query("SELECT * FROM acd_preview_mail.simulated_alert_outbox")).rowCount, 0);

  await t.test("owner mail stays in its address and token scope across both Preview replicas", async () => {
    // The preceding synthetic test already exercised the shared limiter on this disposable database.
    await owner.query('TRUNCATE "rateLimit"');
    cookie = "";
    const ownerOrigin = "https://africa-career-desk-git-acd2-owner-review-propex.vercel.app";
    const ownerMail = { recipient: "owner@example.test", from: "accounts@auth.africacareerdesk.com", apiKey: "re_mock_owner_only_key" };
    const messages: Array<Parameters<TransactionalMailTransport>[0]> = [];
    const ownerConfig = { ...config, origin: ownerOrigin, ownerMail, authDatabase: identity,
      mailTransport: async (message: Parameters<TransactionalMailTransport>[0]) => { messages.push(message); } };
    const ownerAuth = previewCandidateAuth(ownerConfig);
    const ownerReplica = previewCandidateAuth(ownerConfig);
    const ownerRequest = (path: string, body?: Record<string, unknown>, replica = ownerAuth) => {
      const headers = new Headers({ cookie, origin: ownerOrigin, "content-type": "application/json" });
      return replica.handle(new URL(ownerOrigin + "/v1/auth/" + path), body ? "POST" : "GET", headers, body);
    };
    for (const address of ["other@example.test", "other@example.invalid"]) {
      assert.equal((await ownerRequest("sign-up/email", { ...signup, email: address })).status, 400);
      assert.equal((await ownerRequest("request-password-reset", { email: address })).status, 400);
    }
    assert.equal((await ownerRequest("change-email", { newEmail: ownerMail.recipient })).status, 404);
    assert.equal(messages.length, 0);
    assert.equal((await request("sign-up/email", { ...signup, email: ownerMail.recipient })).status, 400);
    assert.equal((await ownerRequest("sign-up/email", { ...signup, email: ownerMail.recipient })).status, 200);
    assert.equal(messages.length, 1);
    assert.deepEqual(messages[0].to, [ownerMail.recipient]);
    assert.equal((await ownerRequest("sign-in/email", { email: ownerMail.recipient, password })).status, 403);
    const verificationUrl = new URL(messages[0].text.match(/https:\/\/\S+/)![0]);
    const syntheticVerification = await request("verify-email" + verificationUrl.search);
    assert.equal(syntheticVerification.status, 302);
    assert.ok(new URL(syntheticVerification.headers.get("location")!, origin).searchParams.has("error"));
    assert.equal((await ownerRequest("verify-email" + verificationUrl.search)).status, 302);
    assert.equal((await ownerRequest("request-password-reset", { email: ownerMail.recipient, redirectTo: "/account/start/?mode=reset" })).status, 200);
    assert.equal((await ownerRequest("request-password-reset", { email: ownerMail.recipient }, ownerReplica)).status, 429);
    assert.equal(messages.length, 2);
    const ownerReset = new URL(messages[1].text.match(/https:\/\/\S+/)![0]);
    const ownerResetEntry = await ownerRequest(ownerReset.pathname.slice("/api/auth/".length) + ownerReset.search);
    const token = new URL(ownerResetEntry.headers.get("location")!, ownerOrigin).searchParams.get("token");
    assert.ok(token);
    assert.equal((await request("reset-password", { token, newPassword: resetPassword })).status, 400);
    assert.equal((await ownerRequest("reset-password", { token, newPassword: resetPassword })).status, 200);
    assert.equal((await ownerRequest("reset-password", { token, newPassword: resetPassword })).status, 400);
    const signedIn = await ownerRequest("sign-in/email", { email: ownerMail.recipient, password: resetPassword });
    assert.equal(signedIn.status, 200);
    const ownerCookie = signedIn.headers.getSetCookie().find(value => value.startsWith("__Secure-acd_candidate.session_token="));
    assert.ok(ownerCookie);
    cookie = ownerCookie.split(";")[0];
    const ownerHeaders = new Headers({ cookie });
    const ownerIdentity = await ownerReplica.withIdentity(ownerHeaders, async current => current);
    assert.equal(ownerIdentity?.verifiedEmail, ownerMail.recipient);
    assert.equal(await auth.withIdentity(ownerHeaders, async current => current), null);
    assert.equal((await operator.query("SELECT * FROM acd_preview_mail.current_auth_outbox")).rowCount, 0);
    const ownerCandidate = postgresCandidateService(candidate, {
      identityKey: config.identityKey, resolveIdentity: async () => ownerIdentity,
    });
    await ownerCandidate.register({
      profile: { position: "Disposable owner walkthrough" },
      preferences: { careerInterests: ["private-markets"], countries: ["Kenya"], experience: ["Analyst"], alerts: "off" },
    });
    assert.equal((await ownerRequest("delete-user", { password: resetPassword })).status, 200);
    assert.equal(await ownerAuth.withIdentity(ownerHeaders, async current => current), null);
  });

  await admin.query("DELETE FROM acd.candidate_privacy_ready");
  assert.equal((await request("get-session")).status, 503);
  assert.equal((await request("sign-up/email", signup)).status, 503);
  assert.equal(await auth.withIdentity(headers, async current => current), null);
});
