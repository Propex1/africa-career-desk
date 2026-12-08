import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { hashPassword } from "better-auth/crypto";
import { Pool } from "pg";
import { neonPreviewCatalogueBootstrap } from "./neon-preview-bootstrap.ts";
import { transaction } from "./postgres-transaction.ts";
import { previewCandidateAuth } from "./preview-candidate-auth.ts";
import { stagingClientAddress } from "./preview-multi-account.ts";
import type { TransactionalMailTransport } from "./preview-owner-mail.ts";

test("multi-account preview delivery, identity, throttles and recovery on disposable PostgreSQL", async t => {
  const testUrl = new URL(process.env.ACD_MULTI_TEST_DATABASE_URL ?? "invalid:");
  assert.equal(testUrl.protocol, "postgresql:");
  assert.equal(testUrl.hostname, "127.0.0.1");
  assert.ok(testUrl.port);
  assert.equal(testUrl.pathname, "/acd_preview");
  assert.equal(testUrl.username, "acd_preview_migrator");
  const candidateUrl = new URL(testUrl);
  const lockUrl = new URL(testUrl);
  const identityUrl = new URL(testUrl);
  for (const [url, name] of [[candidateUrl, "acd_preview_candidate_login"], [lockUrl, "acd_preview_lock_login"],
    [identityUrl, "acd_preview_multi_identity_login"]] as const) {
    url.username = name;
    url.password = randomBytes(24).toString("hex");
  }
  const admin = new Pool({ connectionString: testUrl.href });
  const db = new Pool({ connectionString: identityUrl.href });
  const candidate = new Pool({ connectionString: candidateUrl.href });
  const lock = new Pool({ connectionString: lockUrl.href });
  t.after(async () => { await Promise.all([admin, db, candidate, lock].map(pool => pool.end())); });
  const roles = await readFile(new URL("./preview-postgres-roles.sql", import.meta.url), "utf8");
  const multiSql = await readFile(new URL("./preview-multi-identity.sql", import.meta.url), "utf8");
  const signupCodeSql = await readFile(new URL("./preview-multi-signup-code.sql", import.meta.url), "utf8");
  const recoveryCodeSql = await readFile(new URL("./preview-multi-recovery-code.sql", import.meta.url), "utf8");
  const bootstrap = await neonPreviewCatalogueBootstrap();
  const secret = randomBytes(32).toString("base64url");
  const signingSecret = createHmac("sha256", secret).update("acd-multi-review").digest("base64url");
  const digest = (scope: string, value: string) => createHmac("sha256", signingSecret).update(scope).update("\0").update(value).digest("base64url");
  const legacyEmail = "pending-before-upgrade@example.org";
  const legacyId = randomBytes(16).toString("hex");
  const legacyToken = randomBytes(32).toString("base64url");
  const legacyHash = await hashPassword("Legacy6");
  await transaction(admin, async c => {
    for (const sql of bootstrap) await c.query(sql);
    await c.query(roles);
    await c.query(multiSql);
    const declared = await c.query("SELECT rolcanlogin FROM pg_roles WHERE rolname = 'acd_preview_multi_identity_login'");
    assert.equal(declared.rows[0].rolcanlogin, false);
    await c.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'Pending Candidate', $2, false)`,
      [legacyId, legacyEmail]);
    await c.query(`INSERT INTO "account" (id, "accountId", "providerId", "userId", password, "updatedAt")
      VALUES (gen_random_uuid(), $1, 'credential', $1, $2, now())`, [legacyId, legacyHash]);
    await c.query(`INSERT INTO multi_account_mail (subject, kind, verification_digest, expires_at, sent_at)
      VALUES ($1, 'verification', $2, now() + interval '15 minutes', now())`, [legacyId, digest("verify", legacyToken)]);
    await c.query(signupCodeSql);
    await c.query(recoveryCodeSql);
    for (const url of [candidateUrl, lockUrl, identityUrl]) {
      await c.query(`ALTER ROLE ${url.username} LOGIN PASSWORD '${url.password}'`);
    }
  });
  assert.equal((await db.query("SELECT current_schema() AS schema")).rows[0].schema, "acd_preview_multi_identity");
  assert.equal((await db.query("SELECT has_schema_privilege(current_user, 'acd_preview_identity', 'USAGE') AS accessible")).rows[0].accessible, false);
  const origin = "https://africa-career-desk-git-acd2-owner-review-propex.vercel.app";
  const messages: Parameters<TransactionalMailTransport>[0][] = [];
  let failOnce = false;
  const transport: TransactionalMailTransport = async message => {
    messages.push(message);
    if (failOnce) {
      failOnce = false;
      throw new Error("Fixture transport refusal");
    }
  };
  const config = {
    origin, authDatabase: db, candidateDatabase: candidate, lockDatabase: lock,
    secret, identityKey: randomBytes(32),
    multiMail: { from: "accounts@auth.africacareerdesk.com", apiKey: "re_mock_multi_only_key" }, mailTransport: transport,
  };
  const auth = previewCandidateAuth(config);
  const replica = previewCandidateAuth(config);
  const call = (operation: string, body: Record<string, unknown>, opts: { client?: string | null; cookie?: string; second?: boolean; origin?: string } = {}) => {
    const headers = new Headers({ origin: opts.origin ?? origin, "content-type": "application/json" });
    const client = opts.client === undefined ? "192.0.2.10" : opts.client;
    if (client) headers.set("x-vercel-forwarded-for", client);
    if (opts.cookie) headers.set("cookie", opts.cookie);
    return (opts.second ? replica : auth).handle(new URL("/v1/auth/" + operation, origin), "POST", headers, body);
  };
  const cookie = (res: Response, name: string) => res.headers.getSetCookie().find(value => value.startsWith(name + "="))?.split(";")[0];
  const signUp = (email: string, opts?: Parameters<typeof call>[2], password = "First6") => call("sign-up/email", {
    name: "Synthetic Candidate", email, password, to: ["overridden@example.net"],
    callbackURL: "https://other.example.net/",
  }, opts);
  const verify = (email: string, code: unknown, opts?: Parameters<typeof call>[2], newPassword?: string) =>
    call("verify-email", { email, code, newPassword }, opts);
  const resend = (email: string, opts?: Parameters<typeof call>[2]) => call("resend-signup-code", { email }, opts);
  const codeFor = (email: string, purpose = "verification code") => {
    const message = messages.findLast(m => m.to[0] === email && m.subject.includes(purpose));
    assert.ok(message);
    assert.doesNotMatch(message.text, /https?:\/\//);
    const code = message.text.split("\n\n")[1];
    assert.match(code, /^[0-9]{6}$/);
    return code;
  };
  const assertInvalidCode = async (res: Response) => {
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { code: "INVALID_CODE" });
    assert.equal(cookie(res, "__Secure-acd_candidate.session_token"), undefined);
  };
  const signupMail = (email: string) => db.query<{ id: string; verification_digest: string; code_attempts: number;
    consumed_at: Date | null; signup_proof_digest: string | null; minutes: number }>(`
      SELECT mail.*, extract(epoch FROM expires_at - code_issued_at)::int / 60 AS minutes
      FROM multi_account_mail mail JOIN "user" u ON u.id = mail.subject
      WHERE u.email = $1 AND kind = 'signup-code' ORDER BY code_issued_at DESC
    `, [email]);
  const ageCode = (id: string, expired = false) => db.query(`
    UPDATE multi_account_mail SET code_issued_at = now() - interval '61 seconds',
      expires_at = CASE WHEN $2 THEN now() - interval '1 second' ELSE expires_at END WHERE id = $1
  `, [id, expired]);
  const login = (email: string, password: string, client = "192.0.2.12") => call("sign-in/email", { email, password }, { client });
  const [first, second] = ["first+alias@example.com", "second@example.net"];
  assert.equal(stagingClientAddress("192.0.2.20, 192.0.2.21"), null);
  assert.equal(stagingClientAddress("::ffff:192.0.2.20"), "192.0.2.20");
  assert.equal(stagingClientAddress("2001:db8::9"), stagingClientAddress("2001:db8::abcd"));
  assert.equal((await signUp(first, { origin: "https://other.example.net" })).status, 403);
  assert.equal((await signUp(first, { client: null })).status, 503);
  assert.equal((await signUp("synthetic@example.invalid")).status, 400);

  const [one, two] = await Promise.all([signUp(first.toUpperCase()), signUp(second, { second: true })]);
  assert.equal(one.status, 200);
  assert.equal(two.status, 200);
  assert.deepEqual(await one.json(), { status: true });
  assert.deepEqual(await two.json(), { status: true });
  assert.equal(messages.length, 2);
  assert.ok(messages.every(m => m.to.length === 1 && m.from === config.multiMail.from));
  assert.deepEqual(messages.map(m => m.to[0]).sort(), [first, second]);
  const beforeVerification = await login(first, "First6");
  const unknownLogin = await login("unknown-login@example.org", "First6");
  assert.equal(beforeVerification.status, 401);
  assert.equal(unknownLogin.status, 401);
  assert.deepEqual(await beforeVerification.json(), await unknownLogin.json());
  assert.equal((await signUp(first, { second: true })).status, 200);
  assert.equal(messages.length, 2);
  const proof = cookie(one, "__Host-acd-signup-proof");
  assert.ok(proof);
  assert.ok(one.headers.getSetCookie().some(header => header.includes("Secure; HttpOnly; SameSite=Lax; Path=/")));
  const firstCode = codeFor(first);
  const secondCode = codeFor(second);
  const firstMail = (await signupMail(first)).rows[0];
  assert.equal(firstMail.minutes, 10);
  assert.match(firstMail.verification_digest, /^[a-zA-Z0-9_-]{43}$/);
  assert.notEqual(firstMail.verification_digest, firstCode);
  await assertInvalidCode(await verify(first, Number(firstCode), { cookie: proof }));
  await assertInvalidCode(await verify(first, firstCode === "000000" ? "000001" : "000000", { cookie: proof }));
  assert.equal((await signupMail(first)).rows[0].code_attempts, 1);
  const staleProof = await verify(second, secondCode, { cookie: proof });
  assert.equal(staleProof.status, 409);
  assert.deepEqual(await staleProof.json(), { code: "SIGNUP_PASSWORD_REQUIRED" });
  assert.equal((await verify(second, secondCode, { second: true }, "short")).status, 409);
  const recovered = await verify(second, secondCode, { second: true }, "Fresh6");
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), { status: true, authenticated: true });
  const noPassword = await verify(first, firstCode, { cookie: proof });
  assert.equal(noPassword.status, 409);
  assert.equal(cookie(noPassword, "__Secure-acd_candidate.session_token"), undefined);
  const raced = await Promise.all([
    verify(first, firstCode, { cookie: proof }, "First6"),
    verify(first, firstCode, { cookie: proof, second: true }, "First6"),
  ]);
  assert.deepEqual(raced.map(x => x.status).sort(), [200, 400]);
  const verified = raced.find(x => x.ok)!;
  assert.deepEqual(await verified.json(), { status: true, authenticated: true });
  assert.ok(verified.headers.getSetCookie().some(header => header.startsWith("__Host-acd-signup-proof=;")
    && header.includes("Max-Age=0")));
  assert.ok(verified.headers.getSetCookie().some(header => header.startsWith("__Secure-acd_candidate.session_token=")
    && /; Secure/i.test(header) && /; HttpOnly/i.test(header) && /; SameSite=Lax/i.test(header)));
  assert.equal((await login(second, "First6")).status, 401);

  const authCookie = "__Secure-acd_candidate.session_token";
  const cookieOne = cookie(verified, authCookie);
  const cookieTwo = cookie(recovered, authCookie);
  assert.ok(cookieOne && cookieTwo);
  const users = await Promise.all([cookieOne, cookieTwo].map(value =>
    replica.withIdentity(new Headers({ cookie: value }), async value => value)));
  assert.deepEqual(users.map(u => u?.verifiedEmail), [first, second]);
  assert.notEqual(users[0]?.subject, users[1]?.subject);
  assert.ok(users.every(u => u?.issuer === "acd-protected-preview-multi"));
  assert.equal((await call("sign-out", {}, { cookie: cookieTwo })).status, 200);
  assert.equal(await auth.withIdentity(new Headers({ cookie: cookieTwo }), async value => value), null);
  const signedBackIn = await login(second, "Fresh6");
  assert.equal(signedBackIn.status, 200);
  const signedBackInCookie = cookie(signedBackIn, authCookie);
  assert.ok(signedBackInCookie);
  assert.ok(signedBackIn.headers.getSetCookie().some(header => header.startsWith(authCookie + "=") && !/max-age=/i.test(header)));
  const remembered = await call("sign-in/email", { email: second, password: "Fresh6", rememberMe: true });
  assert.equal(remembered.status, 200);
  assert.ok(remembered.headers.getSetCookie().some(header => header.startsWith(authCookie + "=") && /max-age=2592000/i.test(header)));
  const lifetime = await db.query<{ hours: number }>(`
    SELECT round(extract(epoch FROM s."expiresAt"-s."createdAt")/3600)::int AS hours
    FROM "session" s JOIN "user" u ON u.id=s."userId" WHERE u.email=$1 ORDER BY hours
  `, [second]);
  assert.deepEqual(lifetime.rows.map(row => row.hours), [12, 720]);

  const duplicate = await signUp(second);
  assert.equal(duplicate.status, 409);
  assert.deepEqual(await duplicate.json(), { code: "ACCOUNT_EXISTS" });
  assert.equal(cookie(duplicate, authCookie), undefined);
  assert.equal(messages.length, 2);

  const reset = await call("request-password-reset", { email: first });
  const unknown = await call("request-password-reset", { email: "unknown@example.org" });
  const unverified = await call("request-password-reset", { email: legacyEmail });
  assert.equal(reset.status, 200);
  const resetBody = await reset.json();
  assert.deepEqual(resetBody, await unknown.json());
  assert.deepEqual(resetBody, await unverified.json());
  assert.equal(messages.length, 3);
  const resetCode = codeFor(first, "recovery code");
  const badCode = resetCode === "000000" ? "000001" : "000000";
  const recovery = (email: string, code: string, opts?: Parameters<typeof call>[2]) =>
    call("verify-password-reset-code", { email, code }, opts);
  assert.equal((await recovery(first, badCode)).status, 400);
  assert.equal((await recovery(second, resetCode)).status, 400);
  assert.equal((await recovery(first, resetCode, { origin: "https://other.example.org" })).status, 403);
  const grants = await Promise.all([false, true].map(second => recovery(first, resetCode, { second })));
  assert.deepEqual(grants.map(result => result.status).sort(), [200, 400]);
  const granted = grants.find(result => result.ok)!;
  assert.deepEqual(await granted.json(), { status: true });
  const resetGrantName = "__Host-acd-reset-grant";
  const grant = cookie(granted, resetGrantName);
  assert.ok(grant);
  assert.ok(granted.headers.getSetCookie().some(value => value.startsWith(resetGrantName + "=")
    && value.includes("Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=300")));
  assert.equal(cookie(granted, authCookie), undefined);
  assert.equal(await auth.withIdentity(new Headers({ cookie: grant }), async value => value), null);
  assert.equal((await call("reset-password", { token: "legacy-token", newPassword: "Reset6" })).status, 400);
  assert.equal((await call("reset-password", { newPassword: "Reset6", confirmPassword: "Reset6", email: second }, { cookie: grant })).status, 400);
  const mismatch = await call("reset-password", { newPassword: "Reset6", confirmPassword: "Other6" }, { cookie: grant });
  assert.deepEqual(await mismatch.json(), { code: "PASSWORD_MISMATCH" });
  const resetResult = await Promise.all([false, true].map(second => call("reset-password",
    { newPassword: "Reset6", confirmPassword: "Reset6" }, { second, cookie: grant })));
  assert.deepEqual(resetResult.map(x => x.status).sort(), [200, 400]);
  assert.ok(resetResult.every(result => cookie(result, authCookie) === undefined));
  assert.ok(messages.some(message => message.subject.endsWith("password changed") && !message.text.includes("Reset6")));
  assert.equal(await auth.withIdentity(new Headers({ cookie: cookieOne }), async value => value), null);
  assert.ok(await auth.withIdentity(new Headers({ cookie: signedBackInCookie }), async value => value));
  assert.equal((await login(first, "First6")).status, 401);
  assert.equal((await login(first, "Reset6")).status, 200);

  await t.test("recovery resend, expiry and failed attempts invalidate only their own challenge", async () => {
    const opts = { client: "192.0.2.68" };
    assert.equal((await call("request-password-reset", { email: second }, opts)).status, 200);
    const initial = codeFor(second, "recovery code");
    const before = messages.length;
    assert.equal((await call("request-password-reset", { email: second }, opts)).status, 200);
    assert.equal(messages.length, before);
    const { rows: [challenge] } = await db.query<{ id: string }>(`
      SELECT m.id FROM multi_account_mail m JOIN "user" u ON u.id=m.subject
      WHERE u.email=$1 AND kind='reset-code' ORDER BY code_issued_at DESC LIMIT 1
    `, [second]);
    await ageCode(challenge.id, true);
    assert.equal((await recovery(second, initial, opts)).status, 400);
    assert.equal((await call("request-password-reset", { email: second }, opts)).status, 200);
    const replacement = codeFor(second, "recovery code");
    assert.notEqual(replacement, initial);
    assert.equal((await recovery(second, initial, opts)).status, 400);
    const fresh = await recovery(second, replacement, opts);
    const cookieValue = cookie(fresh, resetGrantName);
    assert.ok(cookieValue);
    await db.query(`
      UPDATE multi_account_mail m SET reset_grant_expires_at=now()-interval '1 second'
      FROM "user" u WHERE m.subject=u.id AND u.email=$1 AND m.reset_grant_digest IS NOT NULL
    `, [second]);
    const expired = await call("reset-password", { newPassword: "Other6", confirmPassword: "Other6" },
      { ...opts, cookie: cookieValue });
    assert.equal(expired.status, 400);
    assert.deepEqual(await expired.json(), { code: "INVALID_RESET_GRANT" });
    assert.equal((await login(second, "Fresh6")).status, 200);
  });

  await t.test("a pre-upgrade pending signup takes a fresh code and replaces its selected password", async () => {
    const testClient = { client: "192.0.2.41" };
    const oldProof = "__Host-acd-signup-proof=" + digest("signup-proof", legacyId);
    await assertInvalidCode(await call("verify-email", { token: legacyToken }, { ...testClient, cookie: oldProof }));
    assert.equal((await login(legacyEmail, "Legacy6")).status, 401);
    const prior = messages.length;
    assert.equal((await resend(legacyEmail, testClient)).status, 200);
    assert.equal(messages.length, prior + 1);
    const code = codeFor(legacyEmail);
    const reused = await signUp(legacyEmail, testClient, "Chosen");
    assert.equal(reused.status, 200);
    assert.equal(messages.length, prior + 1);
    const newProof = cookie(reused, "__Host-acd-signup-proof");
    assert.ok(newProof);
    assert.equal((await verify(legacyEmail, code, { ...testClient, cookie: newProof })).status, 409);
    const signedIn = await verify(legacyEmail, code, { ...testClient, cookie: newProof }, "Chosen");
    assert.equal(signedIn.status, 200);
    assert.deepEqual(await signedIn.json(), { status: true, authenticated: true });
    assert.ok(cookie(signedIn, authCookie));
    await assertInvalidCode(await verify(legacyEmail, code, testClient));
    const users = await db.query('SELECT id, "emailVerified" FROM "user" WHERE email = $1', [legacyEmail]);
    assert.deepEqual(users.rows, [{ id: legacyId, emailVerified: true }]);
    assert.equal((await db.query("SELECT consumed_at IS NOT NULL AS spent FROM multi_account_mail WHERE subject = $1 AND kind = 'verification'", [legacyId])).rows[0].spent, true);
    assert.equal((await login(legacyEmail, "Legacy6")).status, 401);
    assert.equal((await login(legacyEmail, "Chosen")).status, 200);
    const verifiedResend = await resend(legacyEmail, testClient);
    const unknownResend = await resend("unregistered-otp@example.org", testClient);
    assert.equal(verifiedResend.status, 200);
    assert.equal(unknownResend.status, 200);
    assert.deepEqual(await verifiedResend.json(), await unknownResend.json());
    assert.equal(messages.length, prior + 1);
  });

  await t.test("cooldown, expiry, old-code invalidation and leading zeros", async () => {
    const email = "expiry@example.org";
    const opts = { client: "192.0.2.42", cookie: cookie(await signUp(email, { client: "192.0.2.42" }), "__Host-acd-signup-proof") };
    assert.ok(opts.cookie);
    const firstCode = codeFor(email);
    const original = (await signupMail(email)).rows[0];
    const prior = messages.length;
    assert.equal((await resend(email, { ...opts, origin: "https://other.example.org" })).status, 403);
    assert.equal((await resend(email, opts)).status, 200);
    assert.equal(messages.length, prior);
    await ageCode(original.id, true);
    await assertInvalidCode(await verify(email, firstCode, opts));
    assert.equal((await resend(email, { ...opts, second: true })).status, 200);
    assert.equal(messages.length, prior + 1);
    const fresh = codeFor(email);
    assert.notEqual(fresh, firstCode);
    await assertInvalidCode(await verify(email, firstCode, opts));
    const replacement = (await signupMail(email)).rows[0];
    const { rows: [subject] } = await db.query<{ id: string }>('SELECT id FROM "user" WHERE email = $1', [email]);
    // A deterministic fixture avoids probabilistic coverage of the leading zero.
    const leadingCode = firstCode === "012345" ? "012346" : "012345";
    await db.query("UPDATE multi_account_mail SET verification_digest = $2 WHERE id = $1", [
      replacement.id, digest("signup-code", `${subject.id}\0${replacement.id}\0${leadingCode}`),
    ]);
    await assertInvalidCode(await verify(email, Number(leadingCode), opts));
    assert.equal((await verify(email, leadingCode, opts, "First6")).status, 200);
    await assertInvalidCode(await verify(email, leadingCode, opts));
  });

  await t.test("challenge, account and client limits are shared across replicas", async () => {
    const email = "limit@example.org";
    const client = "192.0.2.43";
    const first = await signUp(email, { client });
    const proof = cookie(first, "__Host-acd-signup-proof");
    assert.ok(proof);
    const code = codeFor(email);
    const incorrect = code === "000000" ? "000001" : "000000";
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) =>
      verify(email, incorrect, { client: `198.51.100.${i + 30}`, second: i % 2 === 0 })));
    for (const result of results) await assertInvalidCode(result);
    const limited = (await signupMail(email)).rows[0];
    assert.equal(limited.code_attempts, 5);
    assert.ok(limited.consumed_at);
    await assertInvalidCode(await verify(email, code, { client, cookie: proof }));
    for (let index = 0; index < 4; index++) {
      await assertInvalidCode(await verify(email, incorrect, { client: `198.51.100.${index + 35}` }));
    }
    assert.equal((await verify(email, code, { client: "198.51.100.40", second: true })).status, 429);
    const clientLimit = "192.0.2.44";
    for (let index = 0; index < 25; index++) {
      await assertInvalidCode(await verify(`unregistered-${index}@example.net`, incorrect, { client: clientLimit, second: index % 2 === 0 }));
    }
    assert.equal((await verify("unregistered-otp@example.net", incorrect, { client: clientLimit })).status, 429);
  });

  await t.test("shared account and client throttles across replicas", async () => {
    for (let index = 0; index < 12; index++) {
      const response = await call("request-password-reset", { email: `unknown-${index}@example.com` },
        { client: "2001:db8:1::2", second: index % 2 === 0 });
      assert.equal(response.status, 200);
    }
    assert.equal((await call("request-password-reset", { email: "isolated@example.net" }, { client: "2001:db8:1::99" })).status, 429);
    for (let index = 0; index < 3; index++) {
      const response = await signUp("one-bucket@example.org", { client: `198.51.100.${index + 10}`, second: index % 2 === 0 });
      assert.equal(response.status, 200);
    }
    const blocked = await signUp("one-bucket@example.org", { client: "198.51.100.99", second: true });
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get("retry-after"));
  });

  await t.test("delivery retry retains the message id and both shared send ceilings apply", async () => {
    const prior = messages.length;
    failOnce = true;
    assert.equal((await signUp("retry@example.com")).status, 200);
    const firstAttempt = messages[prior];
    assert.ok(firstAttempt);
    await db.query(`UPDATE multi_account_mail SET available_at = now() - interval '1 second' WHERE payload IS NOT NULL`);
    assert.equal((await signUp("retry@example.com", { second: true })).status, 200);
    assert.equal(messages[prior + 1].idempotencyKey, firstAttempt.idempotencyKey);
    assert.equal(messages[prior + 1].text, firstAttempt.text);
    assert.equal((await db.query("SELECT count(*)::int AS count FROM multi_account_mail WHERE payload IS NOT NULL")).rows[0].count, 0);
    await db.query("UPDATE multi_account_budget SET use_count=19 WHERE bucket_key='mail:day'");
    const cappedStart = messages.length;
    const capped = await Promise.all([signUp("cap-one@example.com"), signUp("cap-two@example.net", { second: true })]);
    assert.deepEqual(capped.map(r => r.status), [200, 200]);
    assert.equal(messages.length, cappedStart + 1);
    await db.query("UPDATE multi_account_budget SET use_count=1 WHERE bucket_key='mail:day'");
    await db.query("UPDATE multi_account_budget SET use_count=120 WHERE bucket_key='mail:month'");
    assert.equal((await signUp("month-cap@example.com")).status, 200);
    assert.equal(messages.length, cappedStart + 1);
    assert.equal((await db.query("SELECT use_count FROM multi_account_budget WHERE bucket_key='mail:day'")).rows[0].use_count, 1);
  });
});
