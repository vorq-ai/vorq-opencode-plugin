import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_OUTPUT_TOKENS, buildCatalog } from "../src/catalog.js";
import { BARE, COORDINATOR, ENDPOINT, ENDPOINT_B, GLM, QWEN, client, network, syncModels, type NetworkState } from "./fixtures.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

describe("buildCatalog", () => {
  it("lists each sync model, in the coordinator's order, with its limits, capabilities and rates, in one request", async () => {
    quiet();
    const state: NetworkState = { models: syncModels(), requests: [] };
    const { models, endpoints } = await buildCatalog(client(network(state)));

    expect(state.requests).toEqual([`${COORDINATOR}/v1/sync/models`]);
    expect(models.map((m) => m.id)).toEqual([QWEN, GLM]);
    const [qwen, glm] = models;
    expect(qwen).toMatchObject({
      id: QWEN,
      modelID: QWEN,
      providerID: "vorq",
      name: "qwen3.8-27b-abliterated:fp8",
      limit: { context: 262144, output: 32768 },
      capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
      cost: [{ input: 0.04, output: 1.35, cache: { read: 0.018, write: 0.04 } }],
    });
    expect(glm).toMatchObject({
      limit: { context: 131072, output: 16384 },
      capabilities: { tools: false, input: ["text"], output: ["text"] },
      cost: [{ input: 1, output: 2, cache: { read: 0.15, write: 1 } }],
    });
    expect([...endpoints.keys()]).toEqual([QWEN, GLM]);
    expect(endpoints.get(GLM)).toMatchObject({ url: ENDPOINT_B, providerId: 4 });
  });

  it("advertises at most MAX_OUTPUT_TOKENS of output, and a lower limit as stated", async () => {
    quiet();
    const rows = syncModels();
    rows.find((row) => row.model === QWEN)!.max_output_tokens = 131072;
    const { models } = await buildCatalog(client(network({ models: rows, requests: [] })));

    expect(MAX_OUTPUT_TOKENS).toBe(32768);
    expect(models.find((m) => m.id === QWEN)!.limit).toEqual({ context: 262144, output: 32768 });
    expect(models.find((m) => m.id === GLM)!.limit).toEqual({ context: 131072, output: 16384 });
  });

  it("takes each model's first endpoint, the cheapest, and ignores the rest", async () => {
    quiet();
    const { models, endpoints } = await buildCatalog(client());

    expect(models.filter((m) => m.id === QWEN)).toHaveLength(1);
    expect(endpoints.get(QWEN)).toMatchObject({ url: ENDPOINT, providerId: 3, modelId: 27, rateIn: "0.04" });
    expect(models.find((m) => m.id === QWEN)!.cost).toEqual([
      { input: 0.04, output: 1.35, cache: { read: 0.018, write: 0.04 } },
    ]);
  });

  it("leaves out a model the coordinator states no limits for, and says so once", async () => {
    const error = quiet();
    const { models, endpoints } = await buildCatalog(client());

    expect(models.map((m) => m.id)).not.toContain(BARE);
    expect(endpoints.has(BARE)).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]![0]).toBe(`vorq: ${BARE} is not listed: the coordinator states no limits for it`);
  });

  it.each(["context_length", "max_output_tokens", "input_modalities", "supported_parameters"])(
    "leaves out a model whose %s is null",
    async (field) => {
      const error = quiet();
      const models = syncModels();
      models.find((row) => row.model === QWEN)![field] = null;
      const catalog = await buildCatalog(client(network({ models })));

      expect(catalog.models.map((m) => m.id)).toEqual([GLM]);
      expect([...catalog.endpoints.keys()]).toEqual([GLM]);
      const lines = error.mock.calls.map((call) => String(call[0]));
      expect(lines.filter((line) => line.includes(QWEN))).toHaveLength(1);
    },
  );

  it("fails when the coordinator does", async () => {
    await expect(buildCatalog(client(network({ models: syncModels(), coordinatorDown: true })))).rejects.toThrow();
  });
});
