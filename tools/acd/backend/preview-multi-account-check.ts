import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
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
  const bootstrap = await neonPreviewCatalogueBootstrap();
  await transaction(admin, async c => {
    for (const sql of bootstrap) await c.query(sql);
    await c.query(roles);
    await c.query(multiSql);
    const declared = await c.query("SELECT rolcanlogin FROM pg_roles WHERE rolname = 'acd_preview_multi_identity_login'");
    assert.equal(declared.rows[0].rolcanlogin, false);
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
    secret: randomBytes(32).toString("base64url"), identityKey: randomBytes(32),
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
  const linkToken = (message: typeof messages[number], mode: string) => {
    const url = new URL(message.text.split("\n\n")[1]);
    assert.ok(url.origin === origin && url.pathname === "/account/start/" && url.searchParams.get("mode") === mode);
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    assert.ok(token);
    return token;
  };
  const signUp = (email: string, opts?: Parameters<typeof call>[2]) => call("sign-up/email", {
    name: "Synthetic Candidate", email, password: "First6", to: ["overridden@example.net"],
    callbackURL: "https://other.example.net/",
  }, opts);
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
  assert.equal((await login(first, "First6")).status, 403);
  assert.equal((await signUp(first, { second: true })).status, 200);
  assert.equal(messages.length, 2);
  const proof = cookie(one, "__Host-acd-signup-proof");
  assert.ok(proof);
  const token = linkToken(messages.find(m => m.to[0] === first)!, "verify");
  const tokenTwo = linkToken(messages.find(m => m.to[0] === second)!, "verify");
  const staleProof = await call("verify-email", { token: tokenTwo }, { cookie: proof });
  assert.equal(staleProof.status, 409);
  assert.equal((await call("verify-email", { token: tokenTwo, newPassword: "Fresh6" }, { second: true })).status, 200);
  const raced = await Promise.all([
    call("verify-email", { token }, { cookie: proof }),
    call("verify-email", { token }, { cookie: proof, second: true }),
  ]);
  assert.deepEqual(raced.map(x => x.status).sort(), [200, 400]);
  assert.equal((await login(second, "First6")).status, 401);

  const [sessionOne, sessionTwo] = await Promise.all([login(first, "First6"), login(second, "Fresh6")]);
  assert.equal(sessionOne.status, 200);
  assert.equal(sessionTwo.status, 200);
  const authCookie = "__Secure-acd_candidate.session_token";
  const cookieOne = cookie(sessionOne, authCookie);
  const cookieTwo = cookie(sessionTwo, authCookie);
  assert.ok(cookieOne && cookieTwo);
  const users = await Promise.all([cookieOne, cookieTwo].map(value =>
    replica.withIdentity(new Headers({ cookie: value }), async value => value)));
  assert.deepEqual(users.map(u => u?.verifiedEmail), [first, second]);
  assert.notEqual(users[0]?.subject, users[1]?.subject);
  assert.ok(users.every(u => u?.issuer === "acd-protected-preview-multi"));

  const reset = await call("request-password-reset", { email: first });
  const unknown = await call("request-password-reset", { email: "unknown@example.org" });
  assert.equal(reset.status, 200);
  assert.deepEqual(await reset.json(), await unknown.json());
  assert.equal(messages.length, 3);
  const resetToken = linkToken(messages[2], "reset");
  const resetResult = await Promise.all([false, true].map(second =>
    call("reset-password", { token: resetToken, newPassword: "Reset6" }, { second })));
  assert.deepEqual(resetResult.map(x => x.status).sort(), [200, 400]);
  assert.equal(await auth.withIdentity(new Headers({ cookie: cookieOne }), async value => value), null);
  assert.ok(await auth.withIdentity(new Headers({ cookie: cookieTwo }), async value => value));
  assert.equal((await login(first, "First6")).status, 401);
  assert.equal((await login(first, "Reset6")).status, 200);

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
