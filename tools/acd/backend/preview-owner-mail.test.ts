import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerMailDelivery, previewOwnerMailConfig, resendTransport } from "./preview-owner-mail.ts";

const origin = "https://africa-career-desk-git-acd2-owner-review-propex.vercel.app";
const environment = {
  ACD_PREVIEW_CANDIDATE_MAIL_MODE: "owner",
  ACD_PREVIEW_OWNER_EMAIL: "Owner@example.test",
  ACD_PREVIEW_RESEND_FROM: "accounts@auth.africacareerdesk.com",
  ACD_PREVIEW_RESEND_API_KEY: "re_mock_owner_only_key",
};

test("owner mail mode is opt-in, exact-origin and has an allowlisted sender and recipient", () => {
  assert.equal(previewOwnerMailConfig({}, origin), null);
  assert.equal(previewOwnerMailConfig({ ...environment, ACD_PREVIEW_CANDIDATE_MAIL_MODE: "synthetic" }, origin), null);
  const config = previewOwnerMailConfig(environment, origin);
  assert.equal(config?.recipient, "owner@example.test");
  assert.equal(config?.from, environment.ACD_PREVIEW_RESEND_FROM);
  for (const invalid of [
    { ACD_PREVIEW_CANDIDATE_MAIL_MODE: "public" }, { ACD_PREVIEW_OWNER_EMAIL: "owner@example.invalid" },
    { ACD_PREVIEW_OWNER_EMAIL: "owner@example.test,other@example.test" }, { ACD_PREVIEW_RESEND_API_KEY: "" },
    { ACD_PREVIEW_RESEND_FROM: "accounts@africacareerdesk.com" },
    { ACD_PREVIEW_RESEND_FROM: "accounts@mail.africacareerdesk.com" },
    { ACD_PREVIEW_RESEND_FROM: "accounts@auth.africacareerdesk.com.example.test" },
  ]) {
    assert.throws(() => previewOwnerMailConfig({ ...environment, ...invalid }, origin), /configuration/);
  }
  assert.throws(() => previewOwnerMailConfig(environment, "https://other-review.vercel.app"), /configuration/);
});

test("owner mail validates link and recipient before building a mocked Resend request", async () => {
  const config = previewOwnerMailConfig(environment, origin)!;
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const mockedFetch: typeof fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return Response.json({ id: "provider-test-receipt" }, { status: 200 });
  };
  const deliver = ownerMailDelivery(config, resendTransport(config.apiKey, mockedFetch));
  const url = `${origin}/api/auth/verify-email/?token=preview-token&callbackURL=%2Faccount%2Fstart%2F`;
  const mail = { kind: "verification", to: "OWNER@example.test", url } as const;
  await assert.rejects(deliver({ ...mail, to: "other@example.test" }));
  await assert.rejects(deliver({ ...mail, url: url.replace(origin, "https://other-review.vercel.app") }));
  await assert.rejects(deliver({ ...mail, url: `${origin}/jobs/?token=preview-token` }));
  await assert.rejects(deliver({ ...mail, url: `${origin}/api/auth/verify-email/?token=preview-token&callbackURL=https://other.test` }));
  await assert.rejects(deliver({ ...mail, kind: "email-change" }));
  assert.equal(requests.length, 0);
  await deliver(mail);
  await deliver(mail);
  const [first, retry] = requests;
  assert.equal(first.url, "https://api.resend.com/emails");
  assert.equal(first.init?.method, "POST");
  assert.equal(first.init?.redirect, "error");
  const headers = new Headers(first.init?.headers);
  assert.equal(headers.get("authorization"), `Bearer ${config.apiKey}`);
  assert.equal(headers.get("idempotency-key"), new Headers(retry.init?.headers).get("idempotency-key"));
  assert.match(headers.get("idempotency-key") ?? "", /^acd-owner-review\/[a-f0-9]{64}$/);
  const body = JSON.parse(String(first.init?.body));
  assert.deepEqual(Object.keys(body).sort(), ["from", "subject", "text", "to"]);
  assert.equal(body.from, config.from);
  assert.deepEqual(body.to, [config.recipient]);
  assert.ok(body.text.includes(url));

  await deliver({ kind: "reset", to: config.recipient, url: `${origin}/api/auth/reset-password/mock-reset-token/` });
  assert.notEqual(new Headers(requests[2].init?.headers).get("idempotency-key"), headers.get("idempotency-key"));
});

test("the Resend transport surfaces generic failure without leaking response data", async () => {
  const config = previewOwnerMailConfig(environment, origin)!;
  const request = { kind: "verification", to: config.recipient, url: `${origin}/api/auth/verify-email/?token=preview-token` } as const;
  for (const send of [
    async () => Response.json({ message: "provider response with private details" }, { status: 429 }),
    async () => Response.json({}),
    async () => { throw new Error("network failure with private details"); },
  ]) {
    await assert.rejects(ownerMailDelivery(config, resendTransport(config.apiKey, send))(request),
      { message: "Owner review mail delivery was not accepted" });
  }
});
