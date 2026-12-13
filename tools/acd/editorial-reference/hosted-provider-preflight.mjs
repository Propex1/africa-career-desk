const openAiModels = "https://api.openai.com/v1/models";
const gateway = "https://ai-gateway.vercel.sh/v1";
const money = value => typeof value === "string" && /^-?\d{1,12}(\.\d{1,12})?$/.test(value);

async function getJson(url, key, fetchImpl) {
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { status: "rejected", httpStatus: response.status };
    }
    return { status: "ok", httpStatus: response.status, data: await response.json() };
  } catch {
    return { status: "unavailable" };
  }
}

export async function verifyOpenAiModel(model, apiKey, fetchImpl = fetch) {
  if (!apiKey?.trim()) return { status: "missing-credential" };
  const result = await getJson(`${openAiModels}/${encodeURIComponent(model)}`, apiKey, fetchImpl);
  if (result.status !== "ok") return result;
  return {
    status: result.data?.id === model ? "authenticated-model-access" : "unexpected-model",
    httpStatus: result.httpStatus,
  };
}

export async function checkHostedProviders(model, { openAiKey, gatewayKey, fetchImpl = fetch }) {
  const alias = "openai/gpt-5.4-mini";
  const snapshot = `openai/${model}`;
  const [openAi, catalog, credits] = await Promise.all([
    verifyOpenAiModel(model, openAiKey, fetchImpl),
    getJson(`${gateway}/models`, undefined, fetchImpl),
    gatewayKey?.trim() ? getJson(`${gateway}/credits`, gatewayKey, fetchImpl)
      : Promise.resolve({ status: "missing-credential" }),
  ]);
  const models = catalog.status === "ok" && Array.isArray(catalog.data?.data) ? catalog.data.data : null;
  const balance = credits.status === "ok" && money(credits.data?.balance) ? credits.data.balance : null;
  const tokenPass = credits.status === "ok" && money(credits.data?.token_pass?.remaining) ? credits.data.token_pass.remaining : null;
  return {
    openAi: { ...openAi, availableCredits: null },
    gateway: {
      catalog: models ? "available" : catalog.status === "ok" ? "invalid-response" : catalog.status,
      snapshotListed: models?.some(entry => entry?.id === snapshot) ?? null,
      aliasListed: models?.some(entry => entry?.id === alias) ?? null,
      credits: credits.status === "ok" ? balance === null ? "invalid-response" : "authenticated" : credits.status,
      creditHttpStatus: credits.httpStatus ?? null,
      availableCreditsUsd: balance,
      tokenPassRemainingUsd: tokenPass,
    },
  };
}
