import assert from "node:assert/strict";
import { test } from "node:test";
import { meterHostedProvider } from "./hosted-provider-meter.mjs";

const url = "https://api.openai.com/v1/responses";
const options = { method: "POST" };
const config = { model: "gpt-5.4-mini-2026-03-17", inputUsdPerMillion: 0.75, outputUsdPerMillion: 4.5,
  maxCases: 13, maxAttemptsPerCase: 1 };

test("meters cached input and reasoning output without emitting provider content", async () => {
  const lines = [];
  const response = { id: "private-id", model: config.model, output: [{ text: "private output" }], usage: {
    input_tokens: 3000, output_tokens: 400, input_tokens_details: { cached_tokens: 2000 },
    output_tokens_details: { reasoning_tokens: 300 },
  } };
  const transport = meterHostedProvider(config, x => lines.push(x), async () => Response.json(response));
  assert.deepEqual(await (await transport(url, options)).json(), response);
  assert.deepEqual(lines, [{ event: "hosted-provider-usage", attempt: 1, status: 200, usage: {
    inputTokens: 3000, outputTokens: 400, cachedTokens: 2000, reasoningTokens: 300,
    pricedNanoUsd: 2700000, maximumPricedNanoUsd: 4050000,
  } }]);
});

test("an uncertain provider attempt stays unmetered and the transport refuses additional calls", async () => {
  const lines = [];
  const transport = meterHostedProvider({ ...config, maxCases: 1 }, x => lines.push(x), async () => { throw Error("unavailable"); });
  await assert.rejects(transport(url, options), /unavailable/);
  await assert.rejects(transport(url, options), /scope/);
  assert.deepEqual(lines, [{ event: "hosted-provider-usage", attempt: 1, status: null, usage: null }]);
});
