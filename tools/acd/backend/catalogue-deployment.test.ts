import assert from "node:assert/strict";
import test from "node:test";
import { hostedCatalogue } from "../../../src/lib/catalogue-deployment.ts";
import { isOwnerReviewDeployment, previewPostgresConfig, previewEmployerPublicConfig } from "./preview-postgres-config.ts";
const env = { NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "preview",
  VERCEL_GIT_REPO_OWNER: "Propex1", VERCEL_GIT_REPO_SLUG: "africa-career-desk",
  VERCEL_GIT_COMMIT_REF: "acd2/catalogue-review", ACD_PREVIEW_RUNTIME: "ready" } as const;
test("catalogue branch never enables the account or intake deployment", () => {
  assert.ok(hostedCatalogue(env));
  assert.equal(isOwnerReviewDeployment(env), false);
  assert.equal(previewPostgresConfig(env), null);
  assert.equal(previewEmployerPublicConfig(env), null);
});
test("catalogue marker is confined to the exact preview", () => {
  for (const override of [{VERCEL_ENV:"production"}, {VERCEL_GIT_REPO_OWNER:"other"},
    {VERCEL_GIT_REPO_SLUG:"other"}, {VERCEL:"0"}, {VERCEL_GIT_COMMIT_REF:"main"},
    {VERCEL_GIT_COMMIT_REF:"acd2/owner-review"}]) assert.equal(hostedCatalogue({...env,...override}), false);
});
