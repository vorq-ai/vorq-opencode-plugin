import { Client } from "@vorq-ai/client-sdk";

/** Anvil's first well-known development key: a test key, never a funded one. */
export const TEST_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
export const TEST_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

export const COORDINATOR = "https://api.vorq.co";
export const ENDPOINT = "https://sync.provider.test";
export const ENDPOINT_B = "https://sync-b.provider.test";
const ENDPOINTS: Record<number, string> = { 3: ENDPOINT, 4: ENDPOINT_B };

export const CHAIN = {
  chain_id: 8453,
  contracts: {
    job_registry: "0x00000000000000000000000000000000000000a1",
    provider_registry: "0x00000000000000000000000000000000000000a2",
    ask_registry: "0x00000000000000000000000000000000000000a3",
    usdc: "0x00000000000000000000000000000000000000a4",
  },
  decimals: 6,
  token_domain: { name: "USD Coin", version: "2" },
  fee_bps: 100,
  sync_consent_secs: 259200,
};

export const QWEN = "qwen/qwen3.8-27b-abliterated:fp8";
export const GLM = "zai-org/glm-5.3-abliterated:nvfp4";
export const BARE = "acme/bare-listing:fp8";

/** A provider entry of a `GET /v1/sync/models` row. */
const entry = (providerId: number, rateIn: string, rateOut: string, rateInCached: string) => ({
  provider_id: providerId,
  endpoint: ENDPOINTS[providerId],
  rate_in: rateIn,
  rate_in_cached: rateInCached,
  rate_out: rateOut,
});

/**
 * The coordinator's `GET /v1/sync/models` rows: models by name, each model's
 * providers cheapest first. `BARE` is the row that states no limits.
 */
export function syncModels(qwenRateIn = "0.04") {
  return [
    {
      model: BARE, model_id: 29,
      context_length: null, max_output_tokens: null, input_modalities: null, supported_parameters: null,
      providers: [entry(3, "0.12", "0.5", "0.025"), entry(4, "0.2", "0.6", "0.05")],
    },
    {
      model: QWEN, model_id: 27,
      context_length: 262144, max_output_tokens: 32768, input_modalities: ["text", "image"],
      supported_parameters: ["max_tokens", "stop", "tools", "tool_choice", "response_format", "reasoning_effort"],
      providers: [entry(3, qwenRateIn, "1.35", "0.018"), entry(4, "0.9", "3", "0.3")],
    },
    {
      model: GLM, model_id: 28,
      context_length: 131072, max_output_tokens: 16384, input_modalities: ["text"],
      supported_parameters: ["max_tokens", "stop"],
      providers: [entry(4, "1", "2", "0.15")],
    },
  ] as Record<string, unknown>[];
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export interface NetworkState {
  models: ReturnType<typeof syncModels>;
  /** The coordinator answers every read 503. */
  coordinatorDown?: boolean;
  /** Every URL fetched, without its query, in order. */
  requests?: string[];
}

/** The coordinator's `GET /v1/sync/models`, served from memory. `state` can be changed mid-test. */
export function network(state: NetworkState = { models: syncModels() }): typeof fetch {
  return async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const route = `${url.origin}${url.pathname}`;
    state.requests?.push(route);
    if (url.origin === COORDINATOR && state.coordinatorDown) return json({ error: { message: "down" } }, 503);
    if (route === `${COORDINATOR}/v1/sync/models`) {
      const model = url.searchParams.get("model");
      return json({
        chain: CHAIN,
        models: state.models.filter((row) => model === null || row.model === model),
        as_of_block: "1",
      });
    }
    return json({ error: { message: `unrouted ${route}` } }, 404);
  };
}

export const client = (fetch: typeof globalThis.fetch = network()) => new Client({ baseUrl: COORDINATOR, fetch });
