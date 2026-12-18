import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCatalog } from "../src/catalog.js";
import { ASYNC, BARE, ENDPOINT, ENDPOINT_B, GLM, QWEN, asks, client, network, type Failure } from "./fixtures.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

describe("buildCatalog", () => {
  it("lists each sync model, in name order, with its endpoint's limits, capabilities and rates", async () => {
    quiet();
    const { models, endpoints } = await buildCatalog(client(), network());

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
    expect(endpoints.get(QWEN)).toMatchObject({ url: ENDPOINT, providerId: 3, modelId: 27, rateIn: "0.04" });
    expect(endpoints.get(GLM)).toMatchObject({ url: ENDPOINT_B, providerId: 4 });
  });

  it("leaves out a model whose endpoint states no limits, and says so once", async () => {
    const error = quiet();
    const { models, endpoints } = await buildCatalog(client(), network());

    expect(models.map((m) => m.id)).not.toContain(BARE);
    expect(endpoints.has(BARE)).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toContain(BARE);
  });

  it("lists no model that has no sync ask", async () => {
    quiet();
    const { models, endpoints } = await buildCatalog(client(), network());
    expect(models.map((m) => m.id)).not.toContain(ASYNC);
    expect(endpoints.has(ASYNC)).toBe(false);
  });

  it.each<Failure>(["unreachable", "status", "no-data", "not-json"])(
    "still lists the other endpoints' models when one endpoint's list is %s",
    async (failure) => {
      const error = quiet();
      const state = { asks: asks(), failing: { [ENDPOINT_B]: failure } };
      const { models, endpoints } = await buildCatalog(client(network(state)), network(state));

      expect(models.map((m) => m.id)).toEqual([QWEN]);
      expect([...endpoints.keys()]).toEqual([QWEN]);
      const lines = error.mock.calls.map((call) => String(call[0]));
      expect(lines.filter((line) => line.includes(ENDPOINT_B))).toHaveLength(1);
    },
  );

  it("fails when the coordinator does", async () => {
    const state = { asks: asks(), coordinatorDown: true };
    await expect(buildCatalog(client(network(state)), network(state))).rejects.toThrow();
  });
});
