const responsesUrl = "https://api.openai.com/v1/responses";

function readUsage(usage, config) {
  const inputTokens = usage?.input_tokens;
  const outputTokens = usage?.output_tokens;
  const cachedTokens = usage?.input_tokens_details?.cached_tokens ?? null;
  const reasoningTokens = usage?.output_tokens_details?.reasoning_tokens ?? null;
  const count = value => Number.isSafeInteger(value) && value >= 0;
  if (!count(inputTokens) || !count(outputTokens) ||
      (cachedTokens !== null && (!count(cachedTokens) || cachedTokens > inputTokens)) ||
      (reasoningTokens !== null && (!count(reasoningTokens) || reasoningTokens > outputTokens))) return null;

  const fullInputRate = config.inputUsdPerMillion * 1000;
  const outputRate = config.outputUsdPerMillion * 1000;
  const cachedInputRate = 75; // Nano-USD per cached token for the pinned GPT-5.4 mini snapshot.
  const maximumPricedNanoUsd = Math.ceil(inputTokens * fullInputRate + outputTokens * outputRate);
  const pricedNanoUsd = cachedTokens === null ? null : Math.ceil(
    (inputTokens - cachedTokens) * fullInputRate + cachedTokens * cachedInputRate + outputTokens * outputRate,
  );
  if (!count(maximumPricedNanoUsd) || (pricedNanoUsd !== null && !count(pricedNanoUsd))) return null;
  return { inputTokens, outputTokens, cachedTokens, reasoningTokens, pricedNanoUsd, maximumPricedNanoUsd };
}

/** Emits only usage metadata and leaves the provider response available to the validator. */
export function meterHostedProvider(config, report, fetchImpl = fetch) {
  let attempt = 0;
  return async (url, options) => {
    if (url !== responsesUrl || options?.method !== "POST" || attempt >= config.maxCases || config.maxAttemptsPerCase !== 1) {
      throw Error("Hosted provider request exceeds the approved transport scope");
    }
    attempt++;
    let response;
    let usage = null;
    try {
      response = await fetchImpl(url, options);
      if (response.ok) {
        const payload = await response.clone().json().catch(() => null);
        if (payload?.model === config.model) usage = readUsage(payload.usage, config);
      }
      return response;
    } finally {
      report({ event: "hosted-provider-usage", attempt, status: response?.status ?? null, usage });
    }
  };
}
