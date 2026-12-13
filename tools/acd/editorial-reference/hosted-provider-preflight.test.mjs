import assert from "node:assert/strict";
import { test } from "node:test";
import { checkHostedProviders } from "./hosted-provider-preflight.mjs";

const model = "gpt-5.4-mini-2026-03-17";

test("provider preflight only uses read endpoints and distinguishes Gateway aliases from the snapshot", async () => {
  const replies = new Map([
    [`https://api.openai.com/v1/models/${model}`, [{ id: model }, "Bearer fixture-openai"]],
    ["https://ai-gateway.vercel.sh/v1/models", [{ data: [{ id: "openai/gpt-5.4-mini" }] }, undefined]],
    ["https://ai-gateway.vercel.sh/v1/credits", [{ balance: "5.00", token_pass: { remaining: "1.25" } }, "Bearer fixture-gateway"]],
  ]);
  const result = await checkHostedProviders(model, {
    openAiKey: "fixture-openai", gatewayKey: "fixture-gateway",
    fetchImpl: async (url, options) => {
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      const [body, authorization] = replies.get(url);
      assert.equal(options.headers.Authorization, authorization);
      replies.delete(url);
      return Response.json(body);
    },
  });
  assert.equal(replies.size, 0);
  assert.deepEqual(result.openAi, { status: "authenticated-model-access", httpStatus: 200, availableCredits: null });
  assert.deepEqual(result.gateway, { catalog: "available", snapshotListed: false, aliasListed: true, credits: "authenticated",
    creditHttpStatus: 200, availableCreditsUsd: "5.00", tokenPassRemainingUsd: "1.25" });
});

test("a missing credential or a rejected balance check never becomes a zero or known balance", async () => {
  const seen = [];
  const result = await checkHostedProviders(model, {
    gatewayKey: "fixture-gateway", fetchImpl: async (url) => {
      seen.push(url);
      return url.endsWith("/credits") ? Response.json({ private: "ignored" }, { status: 401 }) : Response.json({ data: [] });
    },
  });
  assert.equal(result.openAi.status, "missing-credential");
  assert.equal(result.gateway.credits, "rejected");
  assert.equal(result.gateway.creditHttpStatus, 401);
  assert.equal(result.gateway.availableCreditsUsd, null);
  assert.deepEqual(seen.sort(), ["https://ai-gateway.vercel.sh/v1/credits", "https://ai-gateway.vercel.sh/v1/models"]);
});
