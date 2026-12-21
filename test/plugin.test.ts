import type { Model, Plugin, Provider } from "@opencode/plugin";
import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "../src/index.js";
import { ENDPOINT, QWEN, TEST_KEY, network, syncModels, type NetworkState } from "./fixtures.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

type Added = { info: Provider.Info; models: readonly Model.Info[] };
type Hook = { callback: (event: any) => Promise<void> | void; options: unknown };

/** The two OpenCode domains the plugin uses, recorded. */
function host() {
  const transforms: Array<(editor: { add(input: Added): void }) => void> = [];
  const hooks = new Map<string, Hook>();
  const registration = { dispose: async () => {} };
  const reload = vi.fn(async () => {});
  const ctx = {
    provider: {
      transform: async (callback: (typeof transforms)[number]) => (transforms.push(callback), registration),
      reload,
    },
    session: {
      hook: async (name: string, callback: Hook["callback"], options: unknown) => (
        hooks.set(name, { callback, options }), registration
      ),
    },
  } as unknown as Plugin.Context;
  /** What the provider registry holds after replaying the transforms. */
  const providers = () => {
    const added: Added[] = [];
    for (const transform of transforms) transform({ add: (input) => added.push(input) });
    return added;
  };
  return { ctx, hooks, reload, providers };
}

const call = (maxTokens: number) =>
  new Request("https://api.vorq.co/v1/chat/completions", {
    method: "POST",
    headers: { authorization: "Bearer unused", "content-type": "application/json" },
    body: JSON.stringify({ model: QWEN, messages: [{ role: "user", content: "hi" }], max_tokens: maxTokens }),
  });

const amount = (request: Request) =>
  BigInt(JSON.parse(Buffer.from(request.headers.get("PAYMENT-SIGNATURE")!, "base64").toString()).accepted.amount);

describe("the vorq plugin", () => {
  it("adds the vorq provider, signs its calls, and re-reads the rates after a 402 invalid_payment", async () => {
    const state = { models: syncModels() };
    vi.stubGlobal("fetch", network(state));
    vi.stubEnv("VORQ_WALLET_KEY", TEST_KEY);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, hooks, reload, providers } = host();

    expect(plugin.id).toBe("vorq");
    await plugin.setup(ctx);

    const [vorq] = providers();
    expect(vorq!.info).toMatchObject({
      id: "vorq",
      name: "VORQ",
      activation: "enabled",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: "https://vorq.invalid/v1", apiKey: "unused" },
    });
    expect(vorq!.models.find((m) => m.id === QWEN)!.cost[0]!.input).toBe(0.04);
    expect(hooks.get("http.request")!.options).toEqual({ providerID: "vorq" });
    expect(hooks.get("http.response")!.options).toEqual({ providerID: "vorq" });

    const before = { model: { id: QWEN }, request: call(100) };
    await hooks.get("http.request")!.callback(before);
    expect(before.request.url).toBe(`${ENDPOINT}/v1/chat/completions`);

    state.models = syncModels("0.4");
    const response = new Response(JSON.stringify({ error: { code: "invalid_payment", message: "payment: no" } }), {
      status: 402,
    });
    await hooks.get("http.response")!.callback({ model: { id: QWEN }, request: before.request, response });
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(await response.json()).toMatchObject({ error: { code: "invalid_payment" } });
    expect(providers()[0]!.models.find((m) => m.id === QWEN)!.cost[0]!.input).toBe(0.4);

    const after = { model: { id: QWEN }, request: call(100) };
    await hooks.get("http.request")!.callback(after);
    expect(amount(after.request)).toBeGreaterThan(amount(before.request));
  });

  it("keeps its catalog when a rebuild fails", async () => {
    const state: NetworkState = { models: syncModels() };
    vi.stubGlobal("fetch", network(state));
    vi.stubEnv("VORQ_WALLET_KEY", TEST_KEY);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, hooks, reload, providers } = host();
    await plugin.setup(ctx);

    state.coordinatorDown = true;
    const response = new Response(JSON.stringify({ error: { code: "invalid_payment" } }), { status: 402 });
    await hooks.get("http.response")!.callback({ model: { id: QWEN }, request: call(100), response });
    await vi.waitFor(() => expect(error.mock.calls.some((c) => String(c[0]).includes("re-reading"))).toBe(true));
    expect(reload).not.toHaveBeenCalled();
    expect(providers()[0]!.models.map((m) => m.id)).toContain(QWEN);

    const event = { model: { id: QWEN }, request: call(100) };
    await hooks.get("http.request")!.callback(event);
    expect(event.request.url).toBe(`${ENDPOINT}/v1/chat/completions`);
  });

  it("does not load with a malformed key, and says which variable", async () => {
    vi.stubGlobal("fetch", network());
    vi.stubEnv("VORQ_WALLET_KEY", "0x1234");
    await expect(plugin.setup(host().ctx)).rejects.toThrow("VORQ_WALLET_KEY is not a valid private key");
  });

  it("loads without a key, and each call names the variable", async () => {
    vi.stubGlobal("fetch", network());
    vi.stubEnv("VORQ_WALLET_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, hooks, providers } = host();
    await plugin.setup(ctx);
    expect(providers()[0]!.models.length).toBeGreaterThan(0);
    await expect(hooks.get("http.request")!.callback({ model: { id: QWEN }, request: call(100) })).rejects.toThrow(
      "VORQ_WALLET_KEY is not set",
    );
  });
});
