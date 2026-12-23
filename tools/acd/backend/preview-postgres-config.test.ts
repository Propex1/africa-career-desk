import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { isOwnerReviewDeployment, previewPostgresConfig } from "./preview-postgres-config.ts";

const host = "ep-blue-cloud-bcsdhj5c-pooler.c-16.us-east-1.aws.neon.tech";
const pooled = (role: string) => `postgresql://${role}:test-only@${host}/acd_preview?sslmode=verify-full&channel_binding=require`;
const settings = {
  NODE_ENV: "production" as const,
  VERCEL: "1",
  VERCEL_ENV: "preview",
  VERCEL_GIT_REPO_OWNER: "Propex1",
  VERCEL_GIT_REPO_SLUG: "africa-career-desk",
  VERCEL_GIT_COMMIT_REF: "acd2/owner-review",
  VERCEL_BRANCH_URL: "africa-career-desk-reviewed.vercel.app",
  ACD_PREVIEW_RUNTIME: "ready",
  ACD_PREVIEW_ORIGIN: "https://africa-career-desk-reviewed.vercel.app",
  ACD_PREVIEW_AUTH_SECRET: randomBytes(32).toString("base64url"),
  ACD_PREVIEW_IDENTITY_KEY: randomBytes(32).toString("base64url"),
  ACD_PREVIEW_IDENTITY_DATABASE_URL: pooled("acd_preview_identity_login"),
  ACD_PREVIEW_CANDIDATE_DATABASE_URL: pooled("acd_preview_candidate_login"),
  ACD_PREVIEW_LOCK_DATABASE_URL: pooled("acd_preview_lock_login"),
};

test("pooled database settings apply only to the dedicated enabled Vercel preview", () => {
  const config = previewPostgresConfig(settings);
  assert.equal(config?.origin, settings.ACD_PREVIEW_ORIGIN);
  assert.equal(config?.identity.enableChannelBinding, true);
  assert.equal(previewPostgresConfig({ ...settings, VERCEL_ENV: "production" }), null);
  assert.equal(previewPostgresConfig({ ...settings, NODE_ENV: "development" }), null);
  assert.equal(previewPostgresConfig({ ...settings, VERCEL_GIT_COMMIT_REF: "main" }), null);
  assert.equal(previewPostgresConfig({ ...settings, VERCEL_GIT_REPO_OWNER: "another-owner" }), null);
  assert.equal(previewPostgresConfig({ ...settings, VERCEL_GIT_REPO_SLUG: "another-repo" }), null);
  assert.equal(previewPostgresConfig({ ...settings, VERCEL: undefined }), null);
  assert.equal(previewPostgresConfig({ ...settings, ACD_PREVIEW_RUNTIME: "" }), null);
  assert.throws(() => previewPostgresConfig({ ...settings, ACD_PREVIEW_ORIGIN: "https://somewhere-else.vercel.app" }), /reviewed Vercel/);
  assert.throws(() => previewPostgresConfig({ ...settings, ACD_PREVIEW_IDENTITY_KEY: settings.ACD_PREVIEW_AUTH_SECRET }), /must be separate/);
});

test("the dedicated deployment remains identifiable for provider suppression with candidate access held", () => {
  const held = { ...settings, ACD_PREVIEW_RUNTIME: undefined, ACD_PREVIEW_ORIGIN: undefined };
  assert.equal(isOwnerReviewDeployment(held), true);
  assert.equal(previewPostgresConfig(held), null);
  assert.equal(isOwnerReviewDeployment({ ...held, VERCEL_GIT_COMMIT_REF: "acd2/backend-phase3" }), false);
  assert.equal(isOwnerReviewDeployment({ ...held, VERCEL_ENV: "production" }), false);
});

test("preview roles, TLS verification, endpoint and database are pinned", () => {
  const url = settings.ACD_PREVIEW_IDENTITY_DATABASE_URL;
  for (const wrong of [
    url.replace("-pooler", ""),
    url.replace("/acd_preview?", "/another_database?"),
    url.replace("acd_preview_identity_login", "acd_preview_candidate_login"),
    url.replace("verify-full", "require"),
    url.replace("channel_binding=require", "channel_binding=disable"),
    url + "&options=anything",
  ]) {
    assert.throws(() => previewPostgresConfig({ ...settings, ACD_PREVIEW_IDENTITY_DATABASE_URL: wrong }), /invalid pooled connection/);
  }
});

test("preview employer intake requires a separate pooled role and one bound subject", () => {
  const employer = {
    ...settings,
    ACD_PREVIEW_EMPLOYER_SUBJECT: "synthetic-owner-review-subject",
    ACD_PREVIEW_EMPLOYER_DATABASE_URL: pooled("acd_preview_employer_login"),
  };
  assert.equal(previewPostgresConfig(settings)?.employer, null);
  assert.deepEqual(previewPostgresConfig(employer)?.employer?.reviewer, {
    issuer: "acd-protected-preview", subject: employer.ACD_PREVIEW_EMPLOYER_SUBJECT,
  });
  assert.equal(previewPostgresConfig(employer)?.employer?.pool.enableChannelBinding, true);
  assert.equal(previewPostgresConfig({ ...employer, ACD_PREVIEW_EMPLOYER_SUBJECT: "*" })?.employer, null);
  assert.equal(previewPostgresConfig({ ...employer, ACD_PREVIEW_EMPLOYER_DATABASE_URL: pooled("acd_preview_candidate_login") })?.employer, null);
  assert.equal(previewPostgresConfig({ ...employer, VERCEL_GIT_COMMIT_REF: "main" }), null);
});

test("owner mail cannot be configured outside the exact protected runtime", () => {
  const owner = {
    ...settings,
    VERCEL_BRANCH_URL: "africa-career-desk-git-acd2-owner-review-propex.vercel.app",
    ACD_PREVIEW_ORIGIN: "https://africa-career-desk-git-acd2-owner-review-propex.vercel.app",
    ACD_PREVIEW_CANDIDATE_MAIL_MODE: "owner",
    ACD_PREVIEW_OWNER_EMAIL: "owner@example.test",
    ACD_PREVIEW_RESEND_FROM: "accounts@auth.africacareerdesk.com",
    ACD_PREVIEW_RESEND_API_KEY: "re_mock_owner_only_key",
  };
  assert.equal(previewPostgresConfig(settings)?.ownerMail, null);
  assert.equal(previewPostgresConfig(owner)?.ownerMail?.recipient, "owner@example.test");
  assert.equal(previewPostgresConfig({ ...owner, VERCEL_ENV: "production" }), null);
  assert.equal(previewPostgresConfig({ ...owner, VERCEL_GIT_COMMIT_REF: "acd2/integration" }), null);
  assert.equal(previewPostgresConfig({ ...owner, ACD_PREVIEW_RUNTIME: "held" }), null);
  assert.throws(() => previewPostgresConfig({ ...owner, ACD_PREVIEW_RESEND_API_KEY: undefined }), /mail configuration/);
});

test("multi-account staging requires the exact alias and its separate identity role", () => {
  const multi = {
    ...settings,
    VERCEL_BRANCH_URL: "africa-career-desk-git-acd2-owner-review-propex.vercel.app",
    ACD_PREVIEW_ORIGIN: "https://africa-career-desk-git-acd2-owner-review-propex.vercel.app",
    ACD_PREVIEW_CANDIDATE_MAIL_MODE: "multi",
    ACD_PREVIEW_MULTI_IDENTITY_DATABASE_URL: pooled("acd_preview_multi_identity_login"),
    ACD_PREVIEW_RESEND_FROM: "accounts@auth.africacareerdesk.com",
    ACD_PREVIEW_RESEND_API_KEY: "re_mock_multi_only_key",
  };
  const ready = previewPostgresConfig(multi);
  assert.equal(ready?.identitySchema, "acd_preview_multi_identity");
  assert.equal(ready?.identityRole, "acd_preview_multi_identity_login");
  assert.equal(ready?.ownerMail, null);
  assert.equal(ready?.multiMail?.from, multi.ACD_PREVIEW_RESEND_FROM);
  assert.equal(previewPostgresConfig(settings)?.multiMail, null);
  assert.equal(previewPostgresConfig({ ...multi, VERCEL_ENV: "production" }), null);
  assert.equal(previewPostgresConfig({ ...multi, VERCEL_GIT_COMMIT_REF: "acd2/integration" }), null);
  assert.equal(previewPostgresConfig({ ...multi, ACD_PREVIEW_RUNTIME: "held" }), null);
  assert.throws(() => previewPostgresConfig({ ...multi, ACD_PREVIEW_RESEND_API_KEY: undefined }), /mail configuration/);
  assert.throws(() => previewPostgresConfig({ ...multi, ACD_PREVIEW_MULTI_IDENTITY_DATABASE_URL: settings.ACD_PREVIEW_IDENTITY_DATABASE_URL }), /invalid pooled connection/);
  assert.throws(() => previewPostgresConfig({ ...multi, ACD_PREVIEW_ORIGIN: settings.ACD_PREVIEW_ORIGIN,
    VERCEL_BRANCH_URL: settings.VERCEL_BRANCH_URL }), /mail configuration/);
});

test("multi-account employer intake is bound to the configured owner and the separate intake login", () => {
  const owner = {
    ...settings,
    VERCEL_BRANCH_URL: "africa-career-desk-git-acd2-owner-review-propex.vercel.app",
    ACD_PREVIEW_ORIGIN: "https://africa-career-desk-git-acd2-owner-review-propex.vercel.app",
    ACD_PREVIEW_CANDIDATE_MAIL_MODE: "multi",
    ACD_PREVIEW_MULTI_IDENTITY_DATABASE_URL: pooled("acd_preview_multi_identity_login"),
    ACD_PREVIEW_RESEND_FROM: "accounts@auth.africacareerdesk.com",
    ACD_PREVIEW_RESEND_API_KEY: "re_mock_multi_only_key",
    ACD_PREVIEW_OWNER_EMAIL: "Owner@example.com",
    ACD_PREVIEW_EMPLOYER_DATABASE_URL: pooled("acd_preview_employer_login"),
  };
  assert.deepEqual(previewPostgresConfig(owner)?.employer?.reviewer, {
    issuer: "acd-protected-preview-multi", ownerEmail: "owner@example.com",
  });
  assert.equal(previewPostgresConfig({ ...owner, ACD_PREVIEW_OWNER_EMAIL: undefined, ACD_PREVIEW_EMPLOYER_SUBJECT: "synthetic-owner-review-subject" })?.employer, null);
  assert.equal(previewPostgresConfig({ ...owner, ACD_PREVIEW_OWNER_EMAIL: "owner@example.invalid" })?.employer, null);
  assert.equal(previewPostgresConfig({ ...owner, ACD_PREVIEW_EMPLOYER_DATABASE_URL: pooled("acd_preview_candidate_login") })?.employer, null);
});
