import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { hashPassword } from "better-auth/crypto";
import { Pool } from "pg";
import { neonPreviewCatalogueBootstrap } from "./neon-preview-bootstrap.ts";
import { transaction } from "./postgres-transaction.ts";
import { previewCandidateAuth } from "./preview-candidate-auth.ts";
import { stagingClientAddress } from "./preview-multi-account.ts";
import { resendTransport, type TransactionalMailTransport } from "./preview-owner-mail.ts";
import { previewEmployerSubmissions } from "./preview-employer-submissions.ts";
import { recordDiscovery, type DiscoveryInput } from "./discovery.ts";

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
  const employerUrl = new URL(testUrl);
  for (const [url, name] of [[candidateUrl, "acd_preview_candidate_login"], [lockUrl, "acd_preview_lock_login"],
    [identityUrl, "acd_preview_multi_identity_login"], [employerUrl, "acd_preview_employer_login"]] as const) {
    url.username = name;
    url.password = randomBytes(24).toString("hex");
  }
  const admin = new Pool({ connectionString: testUrl.href });
  const db = new Pool({ connectionString: identityUrl.href });
  const candidate = new Pool({ connectionString: candidateUrl.href });
  const lock = new Pool({ connectionString: lockUrl.href });
  const employer = new Pool({ connectionString: employerUrl.href });
  t.after(async () => { await Promise.all([admin, db, candidate, lock, employer].map(pool => pool.end())); });
  const roles = await readFile(new URL("./preview-postgres-roles.sql", import.meta.url), "utf8");
  const multiSql = await readFile(new URL("./preview-multi-identity.sql", import.meta.url), "utf8");
  const signupCodeSql = await readFile(new URL("./preview-multi-signup-code.sql", import.meta.url), "utf8");
  const recoveryCodeSql = await readFile(new URL("./preview-multi-recovery-code.sql", import.meta.url), "utf8");
  const emailChangeSql = await readFile(new URL("./preview-multi-email-change.sql", import.meta.url), "utf8");
  const employerRoleSql = await readFile(new URL("./preview-employer-role.sql", import.meta.url), "utf8");
  const employerIntakeSql = await readFile(new URL("./preview-public-employer-intake.sql", import.meta.url), "utf8");
  const employerRealisticSql = await readFile(new URL("./preview-employer-realistic-inputs.sql", import.meta.url), "utf8");
  const employerAutomaticSql = await readFile(new URL("./preview-employer-automatic-mail.sql", import.meta.url), "utf8");
  const bootstrap = await neonPreviewCatalogueBootstrap();
  const secret = randomBytes(32).toString("base64url");
  const signingSecret = createHmac("sha256", secret).update("acd-multi-review").digest("base64url");
  const digest = (scope: string, value: string) => createHmac("sha256", signingSecret).update(scope).update("\0").update(value).digest("base64url");
  const legacyEmail = "pending-before-upgrade@example.org";
  const legacyId = randomBytes(16).toString("hex");
  const reviewerId = randomBytes(16).toString("hex");
  const reviewerEmail = "existing-reviewer@example.org";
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
    await c.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'Existing Reviewer', $2, true)`,
      [reviewerId, reviewerEmail]);
    await c.query(`INSERT INTO "account" (id, "accountId", "providerId", "userId", password, "updatedAt")
      VALUES (gen_random_uuid(), $1, 'credential', $1, $2, now())`, [legacyId, legacyHash]);
    await c.query(`INSERT INTO multi_account_mail (subject, kind, verification_digest, expires_at, sent_at)
      VALUES ($1, 'verification', $2, now() + interval '15 minutes', now())`, [legacyId, digest("verify", legacyToken)]);
    await c.query(signupCodeSql);
    await c.query(recoveryCodeSql);
    await c.query(emailChangeSql);
    await c.query(employerRoleSql);
    await c.query(employerIntakeSql);
    await c.query(employerRealisticSql);
    await c.query(employerAutomaticSql);
    for (const url of [candidateUrl, lockUrl, identityUrl, employerUrl]) {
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
    multiMail: { from: "accounts@auth.africacareerdesk.com", apiKey: "re_mock_multi_only_key" },
    securityContact: "security@example.org", mailTransport: transport,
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

  await t.test("email changes commit both identities and revoke sessions and recovery together", async () => {
    await db.query("DELETE FROM multi_account_budget");
    const subject = users[0]!.subject;
    const newEmail = "after-change@example.org";
    const key = createHmac("sha256", config.identityKey).update(JSON.stringify(["acd-protected-preview-multi", subject])).digest("hex");
    const { rows: [original] } = await admin.query(`
      INSERT INTO acd.candidate_accounts(identity_key,identity_since,contact_email,profile,career_interests,countries,
        experience,alerts,opted_in_at,onboarding_about_pending)
      VALUES($1, now()-interval '1 day', $2, '{"university":"Synthetic university","currentEmployer":"Synthetic employer"}',
        ARRAY['private-markets'],ARRAY['Kenya'],ARRAY['Analyst'],'weekly',now()-interval '1 day',false)
      RETURNING *
    `, [key, first]);
    await admin.query("INSERT INTO acd.opportunities(id) VALUES('fixture-saved')");
    await admin.query("INSERT INTO acd.candidate_jobs(candidate_id,opportunity_id,saved,applied,archived) VALUES($1,'fixture-saved',true,true,true)", [original.id]);
    const loginFirst = await login(first, "Reset6");
    const session = cookie(loginFirst, authCookie)!;
    const another = cookie(await login(first, "Reset6"), authCookie)!;
    assert.ok(session && another && session !== another);
    const options = { client: "192.0.2.71", cookie: session };
    const change = (action: string, payload: Record<string, unknown> = {}, opts = options) =>
      call("email-change", { action, ...payload }, opts);
    const start = (address: string, password = "Reset6") => change("start", { newEmail: address, password });
    const confirm = (phase: string, code: string, opts?: typeof options) => change("confirm", { phase, code }, opts);
    const currentCode = () => codeFor(first, "Confirm your Africa Career Desk email change");
    const proposedCode = (address = newEmail) => codeFor(address, "Verify your new Africa Career Desk email address");
    const responseCode = async (response: Response) => (await response.json()).code;
    assert.equal((await change("status", {}, { ...options, cookie: "" })).status, 401);
    assert.equal((await call("email-change", { action: "status" }, { ...options, origin: "https://other.example.org" })).status, 403);
    assert.equal(await responseCode(await start(first.toUpperCase())), "SAME_EMAIL");
    assert.equal(await responseCode(await start(newEmail, "incorrect")), "INVALID_PASSWORD");
    const simultaneous = await Promise.all([
      start(newEmail), call("email-change", { action: "start", newEmail, password: "Reset6" }, { ...options, second: true }),
    ]);
    assert.deepEqual(simultaneous.map(result => result.status).sort(), [200, 409]);
    const abandoned = currentCode();
    assert.equal(await responseCode(await change("resend", { phase: "current" })), "RESEND_COOLDOWN");
    assert.equal((await change("confirm", { phase: "current", code: abandoned }, { ...options, cookie: another })).status, 409);
    assert.equal((await change("cancel")).status, 200);
    assert.equal(await responseCode(await confirm("current", abandoned)), "CHANGE_EXPIRED");

    assert.equal((await start(second)).status, 200);
    assert.equal((await confirm("current", currentCode())).status, 200);
    assert.equal(await responseCode(await confirm("new", proposedCode(second))), "CHANGE_UNAVAILABLE");
    assert.equal((await change("cancel")).status, 200);
    await db.query("DELETE FROM multi_account_budget WHERE bucket_key=$1", [digest("email-change:password", subject)]);
    failOnce = true;
    assert.equal((await (await start(newEmail)).json()).delivered, false);
    const expiredCode = currentCode();
    await db.query("UPDATE email_change SET code_issued_at=now()-interval '11 minutes', code_expires_at=now()-interval '1 minute'");
    assert.equal(await responseCode(await confirm("current", expiredCode)), "CODE_EXPIRED");
    assert.equal((await change("resend", { phase: "current" })).status, 200);
    const firstStageCode = currentCode();
    assert.notEqual(firstStageCode, expiredCode);
    assert.equal(await responseCode(await confirm("current", expiredCode)), "INVALID_CODE");
    assert.equal((await confirm("current", firstStageCode)).status, 200);
    assert.equal(await responseCode(await confirm("current", firstStageCode)), "CHANGE_UPDATED");
    assert.equal(await responseCode(await confirm("new", firstStageCode)), "INVALID_CODE");
    const finalCode = proposedCode();
    const staged = (await db.query("SELECT issued_codes, proposed_address FROM email_change")).rows[0];
    assert.equal(staged.issued_codes.length, 3);
    assert.ok(staged.issued_codes.every((stored: string) => stored.length === 43 && stored !== finalCode));
    assert.equal(staged.proposed_address.includes(newEmail), false);
    await db.query("UPDATE multi_account_mail SET code_issued_at=now()-interval '2 minutes' WHERE subject=$1 AND kind='reset-code'", [subject]);
    assert.equal((await call("request-password-reset", { email: first }, options)).status, 200);
    const pendingGrant = cookie(await recovery(first, codeFor(first, "recovery code"), options), resetGrantName);
    assert.ok(pendingGrant);

    await admin.query("UPDATE acd.candidate_accounts SET onboarding_about_pending=true WHERE id=$1", [original.id]);
    assert.equal((await confirm("new", finalCode)).status, 503);
    assert.deepEqual((await db.query('SELECT email FROM "user" WHERE id=$1', [subject])).rows, [{ email: first }]);
    assert.equal((await admin.query("SELECT contact_email FROM acd.candidate_accounts WHERE id=$1", [original.id])).rows[0].contact_email, first);
    await admin.query("UPDATE acd.candidate_accounts SET onboarding_about_pending=false WHERE id=$1", [original.id]);
    failOnce = true;
    const complete = await confirm("new", finalCode);
    assert.equal(complete.status, 200);
    assert.deepEqual(await complete.json(), { phase: "complete" });
    assert.ok(complete.headers.getSetCookie().some(value => value.startsWith(authCookie + "=;") && value.includes("Max-Age=0")));
    assert.equal((await confirm("new", finalCode)).status, 401);
    assert.equal(await auth.withIdentity(new Headers({ cookie: another }), async value => value), null);
    assert.equal((await call("reset-password", { newPassword: "Other6", confirmPassword: "Other6" }, { cookie: pendingGrant })).status, 400);
    assert.equal((await login(first, "Reset6")).status, 401);
    const nextLogin = await login(newEmail, "Reset6");
    assert.equal(nextLogin.status, 200);
    const nextCookie = cookie(nextLogin, authCookie);
    assert.ok(nextCookie);
    assert.equal((await auth.withIdentity(new Headers({ cookie: nextCookie }), async value => value))?.subject, subject);
    const changed = (await admin.query("SELECT * FROM acd.candidate_accounts WHERE id=$1", [original.id])).rows[0];
    assert.deepEqual(changed, { ...original, contact_email: newEmail });
    assert.deepEqual((await admin.query("SELECT saved,applied,archived FROM acd.candidate_jobs WHERE candidate_id=$1", [original.id])).rows,
      [{ saved: true, applied: true, archived: true }]);
    assert.equal((await db.query("SELECT count(*)::int AS count FROM email_change")).rows[0].count, 0);
    const notices = messages.filter(m => m.to[0] === first && m.subject.includes("sign-in email changed"));
    assert.equal(notices.length, 2);
    assert.ok(notices.every(m => m.text.includes("security@example.org") && m.idempotencyKey === notices[0].idempotencyKey));
    assert.equal((await call("request-password-reset", { email: newEmail }, options)).status, 200);
    assert.equal((await recovery(newEmail, codeFor(newEmail, "recovery code"), options)).status, 200);

    const newOptions = { ...options, cookie: nextCookie };
    assert.equal((await change("start", { newEmail: first, password: "Reset6" }, newOptions)).status, 200);
    const pendingAfterPassword = codeFor(newEmail, "Confirm your Africa Career Desk email change");
    assert.equal((await call("change-password", { currentPassword: "Reset6", newPassword: "Changed6" }, newOptions)).status, 200);
    assert.ok([401, 409].includes((await confirm("current", pendingAfterPassword, newOptions)).status));
    const afterPassword = cookie(await login(newEmail, "Changed6"), authCookie);
    assert.ok(afterPassword);
    const afterPasswordOptions = { ...options, cookie: afterPassword };
    assert.equal((await change("start", { newEmail: first, password: "Changed6" }, afterPasswordOptions)).status, 200);
    assert.equal((await call("delete-user", { password: "Changed6" }, afterPasswordOptions)).status, 200);
    assert.equal((await change("status", {}, afterPasswordOptions)).status, 401);
    assert.equal((await db.query("SELECT count(*)::int AS count FROM email_change")).rows[0].count, 0);
  });

  await t.test("a verified email can select the existing reviewer once, and cannot transfer review access", async () => {
    await db.query("SELECT pin_employer_reviewer($1)", [second]);
    assert.equal((await db.query("SELECT subject FROM employer_reviewer_binding")).rows[0].subject, null);
    await db.query("SELECT pin_employer_reviewer($1)", [legacyEmail]);
    assert.equal((await db.query("SELECT subject FROM employer_reviewer_binding")).rows[0].subject, null);
    await db.query("SELECT pin_employer_reviewer($1)", [reviewerEmail]);
    await db.query("SELECT pin_employer_reviewer($1)", [second]);
    assert.equal((await db.query("SELECT subject FROM employer_reviewer_binding")).rows[0].subject, reviewerId);
    await assert.rejects(db.query("UPDATE employer_reviewer_binding SET subject=$1", [users[1]?.subject]), { code: "42501" });
  });

  await t.test("anonymous intake persists both services, limits abuse and keeps review and mail private", async () => {
    const before = (await admin.query("SELECT * FROM acd.public_snapshot")).rows;
    const notice = "contact@africacareerdesk.com";
    const employerMail: Parameters<TransactionalMailTransport>[0][] = [];
    let failAcknowledgement = true;
    const service = previewEmployerSubmissions(employer, {
      secret, sender: "accounts@auth.africacareerdesk.com", notificationAddress: notice,
    }, async message => {
      if (failAcknowledgement && message.to[0] !== notice) throw new Error("Mock delivery unsuccessful");
      employerMail.push(message);
    });
    const vacancy = { intent: "vacancy", organisation: "Fictional Banking", contactEmail: "team@example.org",
      vacancyLink: "https://www.ietp.com/en/who-we-are/join-our-team/example", message: "" };
    const input = { requestKey: randomUUID(), website: "", enquiry: vacancy };
    for (const enquiry of [{ ...vacancy, vacancyLink: "https://localhost/" }, { ...vacancy, vacancyLink: "https://127.0.0.1/" },
      { ...vacancy, vacancyLink: "https://user:pass@careers.example.org/" }, { ...vacancy, contactEmail: "team@example..org" },
      { ...vacancy, organisation: "Company\nBcc: other@example.org" }, { ...vacancy, message: "a".repeat(2001) },
      { ...vacancy, intent: "promotion", vacancyLink: undefined }]) {
      await assert.rejects(service.submit({ ...input, enquiry }, "192.0.2.1"), { status: 400 });
    }
    await assert.rejects(service.submit({ ...input, website: "https://bot.invalid" }, "192.0.2.1"), { status: 400 });
    const [one, repeat] = await Promise.all([service.submit(input, "192.0.2.1"),
      service.submit({ ...input, requestKey: randomUUID() }, "192.0.2.2")]);
    assert.equal(one.receipt, repeat.receipt);
    assert.deepEqual(await service.submit(input, "192.0.2.1"), one);
    await assert.rejects(service.submit({ ...input, enquiry: { ...vacancy, message: "different" } }, "192.0.2.1"), { code: "23505" });
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM acd.employer_enquiries WHERE preview_fingerprint IS NOT NULL")).rows[0].count, 1);
    await Promise.all([service.simulateMail(one.receipt), service.simulateMail(one.receipt)]);
    assert.equal(employerMail.length, 1);
    assert.equal(employerMail[0].to[0], notice);
    assert.match(employerMail[0].subject, /New vacancy submission/);
    assert.ok(employerMail[0].text.includes(one.receipt));
    const list = (subject: string, reviewed = false) => db.query("SELECT * FROM acd.review_preview_employer_enquiries($1,$2,0)", [subject, reviewed]);
    assert.equal((await list(users[0]!.subject)).rows.length, 0);
    await assert.rejects(employer.query("SELECT * FROM acd.employer_enquiries"), { code: "42501" });
    await assert.rejects(employer.query("SELECT * FROM acd.preview_employer_mail"), { code: "42501" });
    await assert.rejects(employer.query("SELECT * FROM acd.review_preview_employer_enquiries($1,false,0)", [reviewerId]), { code: "42501" });
    const row = (await list(reviewerId)).rows.find(row => row.receipt === one.receipt);
    assert.equal(row.contact_name, null);
    assert.equal(row.vacancy_url, vacancy.vacancyLink);
    assert.equal(row.mail.filter((mail: { simulated_at: string | null }) => mail.simulated_at).length, 1);
    await admin.query("UPDATE acd.preview_employer_mail SET available_at=now()-interval '1 second' WHERE receipt=$1", [one.receipt]);
    failAcknowledgement = false;
    await service.simulateMail(one.receipt);
    assert.equal(employerMail.at(-1)?.to[0], vacancy.contactEmail);
    assert.match(employerMail.at(-1)?.text ?? "", /Thank you for your submission/);

    const promotion = { intent: "promotion", organisation: "Fictional Advisory", contactName: "Fictional Contact",
      contactEmail: "promoter@fictional.invalid", message: "Please tell us about promotion options." };
    const request = await service.submit({ requestKey: randomUUID(), enquiry: promotion }, "192.0.2.3");
    await service.simulateMail(request.receipt);
    assert.ok(employerMail.some(mail => mail.to[0] === notice && /New promotion enquiry/.test(mail.subject)
      && mail.text.includes(promotion.contactName) && mail.text.includes(request.receipt)));
    assert.ok(employerMail.some(mail => mail.to[0] === promotion.contactEmail && /Thank you for your enquiry/.test(mail.text)));
    await db.query("SELECT acd.close_preview_employer_enquiry($1,$2)", [users[0]!.subject, request.receipt]);
    assert.ok((await list(reviewerId)).rows.some(row => row.receipt === request.receipt));
    await db.query("SELECT acd.close_preview_employer_enquiry($1,$2)", [reviewerId, request.receipt]);
    assert.ok((await list(reviewerId, true)).rows.some(row => row.receipt === request.receipt && row.closed_at));
    for (let i = 0; i < 8; i++) {
      await service.submit({ requestKey: randomUUID(), enquiry: { ...vacancy, contactEmail: `fixture-${i}@fictional.invalid` } }, "192.0.2.40");
    }
    await assert.rejects(service.submit({ requestKey: randomUUID(), enquiry: { ...vacancy, contactEmail: "extra@fictional.invalid" } },
      "192.0.2.40"), { status: 429 });
    const after = (await admin.query("SELECT * FROM acd.public_snapshot")).rows;
    assert.deepEqual(before, after);
  });

  await t.test("normal submissions automatically queue authorized Resend mail and preserve partial failures", async () => {
    await admin.query(await readFile(new URL("./preview-employer-independent-delivery.sql", import.meta.url), "utf8"));
    const notice = "contact@africacareerdesk.com";
    const allowed = "authorized-fixture@example.org";
    const requests: { to: string[]; subject: string; html: string; text: string; key: string }[] = [];
    const simulation: string[] = [];
    let softFailure = true;
    const service = previewEmployerSubmissions(employer, {
      secret, sender: "accounts@auth.africacareerdesk.com", notificationAddress: notice,
    }, async message => { simulation.push(message.to[0]); }, {
      inboxes: [allowed],
      send: resendTransport("re_mock_employer_automatic_key", async (url, init) => {
        assert.equal(url, "https://api.resend.com/emails");
        const item = JSON.parse(String(init?.body));
        requests.push({ ...item, key: new Headers(init?.headers).get("idempotency-key") });
        if (softFailure && item.to[0] === allowed) {
          return Response.json({ name: "internal_server_error", message: "Provider response may contain private detail" }, { status: 500 });
        }
        return Response.json({ id: `resend-fixture-${requests.length}` }, { status: 200 });
      }),
    });
    const make = (contactEmail: string, intent: "vacancy" | "promotion", message: string) => ({
      requestKey: randomUUID(),
      enquiry: { intent, organisation: "Fixture <Finance>", contactName: "Fixture Contact", contactEmail, message,
        ...(intent === "vacancy" && { vacancyLink: "https://www.ietp.com/en/who-we-are/join-our-team/example" }) },
    });
    const restricted = await service.submit(make("unapproved@example.org", "promotion", "Unapproved inbox"), "192.0.2.91");
    assert.equal(restricted.delivery, "queued");
    await Promise.all([service.deliverMail(restricted.receipt), service.deliverMail(restricted.receipt)]);
    await service.deliverMail(restricted.receipt);
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].to, [notice]);
    assert.match(requests[0].key, /\/notification$/);
    assert.match(requests[0].text, /unapproved@example.org/);
    assert.deepEqual((await admin.query(`SELECT kind,status FROM acd.preview_employer_delivery_attempts WHERE receipt=$1`,
      [restricted.receipt])).rows, [{ kind: "notification", status: "accepted" }]);
    requests.length = 0;

    const vacancy = make(allowed, "vacancy", "A vacancy & review request.");
    const { receipt, delivery } = await service.submit(vacancy, "192.0.2.92");
    assert.equal(delivery, "queued");
    await service.simulateMail(receipt);
    assert.deepEqual(simulation, []);
    const retry = await Promise.all([service.deliverMail(receipt), service.deliverMail(receipt)]);
    assert.ok(retry.some(Boolean));
    assert.equal(requests.length, 2);
    assert.ok(requests.every(item => item.text.includes(receipt) && /Africa Career Desk/.test(item.html)));
    const notification = requests.find(item => item.to[0] === notice)!;
    assert.match(notification.subject, /New vacancy submission/);
    assert.match(notification.html, /Fixture &lt;Finance&gt;/);
    assert.match(notification.html, /vacancy &amp; review/);
    const acknowledgement = requests.find(item => item.to[0] === allowed)!;
    assert.match(acknowledgement.subject, /received your vacancy/);
    assert.match(acknowledgement.text, /editorial team will review/);
    const saved = (await admin.query("SELECT count(*)::int AS count FROM acd.employer_enquiries WHERE id=$1", [receipt])).rows[0];
    assert.equal(saved.count, 1);
    const firstAttempt = await admin.query(`SELECT status,provider_http_status,provider_code,provider_message_id
      FROM acd.preview_employer_delivery_attempts WHERE receipt=$1 ORDER BY kind`, [receipt]);
    assert.deepEqual(firstAttempt.rows, [
      { status: "retryable", provider_http_status: 500, provider_code: "internal_server_error", provider_message_id: null },
      { status: "accepted", provider_http_status: 200, provider_code: null, provider_message_id: notification === requests[0] ? "resend-fixture-1" : "resend-fixture-2" },
    ]);
    await service.deliverMail(receipt);
    assert.equal(requests.length, 2);
    await admin.query("UPDATE acd.preview_employer_mail SET delivery_available_at=now()-interval '1 second' WHERE receipt=$1 AND provider_accepted_at IS NULL", [receipt]);
    softFailure = false;
    await service.deliverMail(receipt);
    assert.equal(requests.length, 3);
    assert.equal(requests[2].key, acknowledgement.key);
    assert.deepEqual(await service.submit(vacancy, "192.0.2.92"), { receipt, delivery: "sent" });
    await service.deliverMail(receipt);
    assert.equal(requests.length, 3);

    // A resubmission after allowlisting adds only the missing acknowledgement.
    const promotion = make(allowed, "promotion", "Promotion options, please.");
    const adminOnly = previewEmployerSubmissions(employer, {
      secret, sender: "accounts@auth.africacareerdesk.com", notificationAddress: notice,
    });
    const original = await adminOnly.submit(promotion, "192.0.2.93");
    await service.deliverMail(original.receipt);
    assert.equal(requests.length, 4);
    assert.equal(requests.at(-1)?.to[0], notice);
    const promoted = await service.submit({ ...promotion, requestKey: randomUUID() }, "192.0.2.93");
    assert.equal(promoted.receipt, original.receipt);
    assert.equal(promoted.delivery, "queued");
    await service.deliverMail(original.receipt);
    assert.equal(requests.length, 5);
    assert.ok(requests.some(item => item.to[0] === notice && /New promotion enquiry/.test(item.subject)));
    assert.ok(requests.some(item => item.to[0] === allowed && /discuss the options/.test(item.text) && item.text.includes(original.receipt)));
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM acd.preview_employer_mail WHERE receipt=$1 AND provider_accepted_at IS NOT NULL", [original.receipt])).rows[0].count, 2);

    // The acknowledgement budget does not cap legitimate administrative notices.
    await admin.query("SELECT acd.reserve_preview_employer_limit('automatic-mail:total',86400,10) FROM generate_series(1,10)");
    const limited = await service.submit(make(allowed, "promotion", "Another promotion request."), "192.0.2.94");
    await service.deliverMail(limited.receipt);
    assert.equal(requests.length, 6);
    assert.deepEqual(requests[5].to, [notice]);
    assert.match(requests[5].key, /\/notification$/);
    await assert.rejects(candidate.query("SELECT * FROM acd.preview_employer_delivery_attempts"), { code: "42501" });
    await assert.rejects(employer.query("SELECT * FROM acd.preview_employer_delivery_attempts"), { code: "42501" });
    await assert.rejects(employer.query("SELECT * FROM acd.claim_preview_employer_live_test($1,$2,$3,$4)",
      [receipt, allowed, reviewerId, "f".repeat(64)]), { code: "42501" });
  });

  await t.test("hosted operations use the existing reviewer binding and a restricted shadow worker", async () => {
    await admin.query(await readFile(new URL("./preview-operations-access.sql", import.meta.url), "utf8"));
    const inspect = (subject: string) => db.query("SELECT acd.preview_editorial_operations($1) AS dashboard", [subject]);
    assert.equal((await inspect(legacyId)).rows[0].dashboard, null);
    assert.equal((await inspect(reviewerId)).rows[0].dashboard.run, null);
    assert.ok((await inspect(reviewerId)).rows[0].dashboard.employerIntake.awaitingSource > 0);
    await admin.query('UPDATE acd_preview_multi_identity."user" SET email=$1 WHERE id=$2',
      ["reviewer-new-email@example.org", reviewerId]);
    const formerMailboxHolder = randomBytes(16).toString("hex");
    await admin.query(`INSERT INTO acd_preview_multi_identity."user" (id, name, email, "emailVerified")
      VALUES ($1, 'Another Candidate', $2, true)`, [formerMailboxHolder, reviewerEmail]);
    await db.query("SELECT pin_employer_reviewer($1)", [reviewerEmail]);
    assert.ok((await inspect(reviewerId)).rows[0].dashboard);
    assert.equal((await inspect(formerMailboxHolder)).rows[0].dashboard, null);
    await assert.rejects(candidate.query("SELECT acd.preview_editorial_operations($1)", [reviewerId]), { code: "42501" });
    await assert.rejects(db.query("SELECT * FROM acd.editorial_discoveries"), { code: "42501" });

    const discovery: DiscoveryInput = { sourceId: "test-ats", sourceKey: "editorial-dashboard", captureKey: "first",
      previousRevisionId: null, title: "Credit analyst", company: "Fixture lender", sourceUrl: "https://example.org/careers/credit-analyst",
      applyUrl: "https://example.org/careers/credit-analyst/apply",
      availability: "available", investmentLegalReview: false,
      evidence: { summary: "Credit analyst", aboutRole: "", responsibilities: ["Prepare credit reports for the lending committee."], requirements: [] } };
    const first = await recordDiscovery(admin, discovery);
    const { rows: [state] } = await admin.query("SELECT source_revision,evidence_revision,set_revision,input FROM acd.editorial_state WHERE id=$1", [first.caseId]);
    const inputHash = "a".repeat(64);
    await admin.query("INSERT INTO acd.daily_shadow_runs (day,input_hash,source_checks,state,finished_at) VALUES ('2026-12-13',$1,'[]','complete',now())", [inputHash]);
    await admin.query(`INSERT INTO acd.daily_shadow_items (day,case_id,revision_id,checked_at,outcome,reason,inference_status,proposal_set_revision,identity_keys,source_review)
      VALUES ('2026-12-13',$1,$2,now(),'review','needs-editorial-review','not-requested',$3,'{}',$4)`, [first.caseId, first.revisionId,
      state.set_revision, { identity: "confirmed", availability: "active", verifiedApplyUrl: discovery.applyUrl }]);
    const scopeReason = "Credit committee reports support eligibility.";
    const classificationReason = "More evidence is needed for a precise taxonomy mapping.";
    const { rows: [stored] } = await admin.query(`INSERT INTO acd.editorial_proposals
      (case_id,source_revision,evidence_revision,actor_id,request_key,envelope,input,investment_legal)
      VALUES ($1,$2,$3,'fixture-actor','proposal',$4,$5,false) RETURNING id`, [first.caseId,state.source_revision,
      state.evidence_revision,{ proposal: { scopeRecommendation: "in-scope", scopeReason, result: { kind: "unresolved", reason: classificationReason } } },state.input]);
    assert.equal((await inspect(reviewerId)).rows[0].dashboard.cases[0].inference, "not-requested");
    await admin.query(`INSERT INTO acd.editorial_inference_claims
      (actor_id,inference_key,case_id,source_revision,evidence_revision,status,proposal_id,finished_at)
      VALUES ('fixture-actor',$1,$2,$3,$4,'completed',$5,now())`, ["f".repeat(64),first.caseId,state.source_revision,state.evidence_revision,stored.id]);
    const withProposal = (await inspect(reviewerId)).rows[0].dashboard.cases[0];
    assert.equal(withProposal.outcome, "review");
    assert.equal(withProposal.inference, "validated proposal");
    assert.ok(withProposal.reason.includes(scopeReason) && withProposal.reason.includes(classificationReason));
    assert.equal((await inspect(legacyId)).rows[0].dashboard, null);
    const successor = await recordDiscovery(admin, { ...discovery, previousRevisionId: first.revisionId, captureKey: "successor",
      evidence: { ...discovery.evidence, responsibilities: ["Review portfolio exposure for wholesale credit clients."] } });
    const stale = (await inspect(reviewerId)).rows[0].dashboard.cases[0];
    assert.equal(stale.inference, "evidence ready");
    assert.equal(stale.readiness, "held");

    await admin.query("CREATE ROLE acd_preview_shadow_login LOGIN IN ROLE acd_preview_shadow_worker");
    await admin.query(await readFile(new URL("./preview-editorial-producer.sql", import.meta.url), "utf8"));
    const shadow = await admin.connect();
    const approvedDigest = "b".repeat(64);
    const approvedKey = "c".repeat(64);
    const request = (action: string, key?: string, token?: string) => shadow.query(
      "SELECT acd.preview_editorial_evaluation_request($1,$2,$3,$4,$5,NULL) AS result", [action, approvedDigest, first.caseId, key, token]);
    try {
      await shadow.query("SET SESSION AUTHORIZATION acd_preview_shadow_login");
      await assert.rejects(request("input"), { code: "42501" });
      await assert.rejects(shadow.query("SELECT acd.editorial_input_packet($1)", [first.caseId]), { code: "42501" });
      await assert.rejects(shadow.query("SELECT * FROM acd.preview_editorial_evaluation_scope"), { code: "42501" });
      await admin.query(`INSERT INTO acd.preview_editorial_evaluation_scope
        SELECT $1,s.id,'2026-12-13',$2,$3,s.source_revision,s.evidence_revision,s.record_revision,s.set_revision,$4,now()+interval '10 minutes'
        FROM acd.editorial_state s WHERE s.id=$5`, [approvedDigest,inputHash,successor.revisionId,approvedKey,first.caseId]);
      assert.equal((await request("input")).rows[0].result.producerActorId, "acd-preview-editorial-evaluation");
      await assert.rejects(request("claim", "d".repeat(64)), { code: "42501" });
      const claim = (await request("claim", approvedKey)).rows[0].result;
      assert.equal(claim.status, "claimed");
      assert.equal((await request("claim", approvedKey)).rows[0].result.status, "in-progress");
      assert.equal((await request("finish", approvedKey, claim.claimToken)).rows[0].result.status, "held");
    } finally { shadow.release(true); }

    const worker = await admin.connect();
    try {
      await worker.query("SET ROLE acd_preview_shadow_worker");
      await worker.query("SELECT payload FROM acd.public_jobs LIMIT 1");
      await worker.query("SELECT * FROM acd.editorial_state LIMIT 1");
      await worker.query("SELECT acd.editorial_hash('{}')");
      await assert.rejects(worker.query("SELECT * FROM acd.candidate_accounts"), { code: "42501" });
      await assert.rejects(worker.query("UPDATE acd.active_snapshot SET snapshot_id=snapshot_id"), { code: "42501" });
      await assert.rejects(worker.query("SELECT * FROM acd.employer_enquiries"), { code: "42501" });
    } finally { worker.release(true); }
  });
});
