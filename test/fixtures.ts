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
export const ASYNC = "acme/async-only:fp8";

// Not in name order, so the catalog's own sort is what orders its models.
const CATALOG = [
  { name: GLM, id: 28 },
  { name: ASYNC, id: 40 },
  { name: QWEN, id: 27 },
  { name: BARE, id: 29 },
];

export function asks(qwenRateIn = "0.04") {
  return [
    { provider_id: 3, model_id: 27, sla: 0, rate_in: qwenRateIn, rate_out: "1.35", rate_in_cached: "0.018" },
    { provider_id: 4, model_id: 28, sla: 0, rate_in: "1", rate_out: "2", rate_in_cached: "0.15" },
    { provider_id: 3, model_id: 29, sla: 0, rate_in: "0.12", rate_out: "0.5", rate_in_cached: "0.025" },
    { provider_id: 3, model_id: 40, sla: 3600, rate_in: "0.1", rate_out: "0.2", rate_in_cached: "0.1" },
  ];
}

/** The endpoint's `GET /v1/models`; `BARE` has the shape that states no limits. */
export const LISTING = [
  {
    id: QWEN, object: "model", created: 0, owned_by: "vorq", model_id: 27,
    pricing: { rate_in: "0.04", rate_in_cached: "0.018", rate_out: "1.35" },
    context_length: 262144, max_output_tokens: 32768, input_modalities: ["text", "image"],
    supported_parameters: ["max_tokens", "stop", "tools", "tool_choice", "response_format", "reasoning_effort"],
  },
  {
    id: GLM, object: "model", created: 0, owned_by: "vorq", model_id: 28,
    pricing: { rate_in: "1", rate_in_cached: "0.15", rate_out: "2" },
    context_length: 131072, max_output_tokens: 16384, input_modalities: ["text"],
    supported_parameters: ["max_tokens", "stop"],
  },
  {
    id: BARE, object: "model", created: 0, owned_by: "vorq", model_id: 29,
    pricing: { rate_in: "0.12", rate_in_cached: "0.025", rate_out: "0.5" },
  },
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** How an endpoint's `GET /v1/models` fails, when it does. */
export type Failure = "unreachable" | "status" | "no-data" | "not-json";

export interface NetworkState {
  asks: ReturnType<typeof asks>;
  /** Endpoints whose model list fails, and how. */
  failing?: Record<string, Failure>;
  /** The coordinator answers every read 503. */
  coordinatorDown?: boolean;
}

/**
 * The coordinator's public reads and the endpoints' model lists, served from
 * memory. `state` can be changed mid-test.
 */
export function network(state: NetworkState = { asks: asks() }): typeof fetch {
  return async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const route = `${url.origin}${url.pathname}`;
    if (url.origin === COORDINATOR && state.coordinatorDown) return json({ error: { message: "down" } }, 503);
    if (route === `${COORDINATOR}/evm/chain`) return json(CHAIN);
    if (route === `${COORDINATOR}/v1/models`) {
      return json({
        object: "list",
        data: CATALOG.map((m) => ({ id: m.name, object: "model", owned_by: "vorq", vorq: { model_id: m.id, enabled: true } })),
      });
    }
    if (route === `${COORDINATOR}/evm/asks`) {
      const model = url.searchParams.get("model");
      return json({ asks: state.asks.filter((a) => model === null || a.model_id === Number(model)), as_of_block: 1 });
    }
    const provider = /^\/evm\/providers\/(\d+)$/.exec(url.pathname);
    if (url.origin === COORDINATOR && provider !== null) {
      const id = Number(provider[1]);
      return json({ provider_id: id, name: "Test", endpoint: ENDPOINTS[id], operator: TEST_ADDRESS, box_key: "0x", listed: true });
    }
    if (url.pathname === "/v1/models" && Object.values(ENDPOINTS).includes(url.origin)) {
      const failure = state.failing?.[url.origin];
      if (failure === "unreachable") throw new TypeError("fetch failed");
      if (failure === "status") return json({ error: { message: "down" } }, 503);
      if (failure === "no-data") return json({ object: "list" });
      if (failure === "not-json") return new Response("<html>", { status: 200 });
      return json({ object: "list", data: LISTING });
    }
    return json({ error: { message: `unrouted ${route}` } }, 404);
  };
}

export const client = (fetch: typeof globalThis.fetch = network()) => new Client({ baseUrl: COORDINATOR, fetch });
