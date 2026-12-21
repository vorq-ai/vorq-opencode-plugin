import { afterEach, describe, expect, it, vi } from "vitest";
import { PrivateKeySigner } from "@vorq-ai/client-sdk";
import { REFRESH_WINDOW_MS, refresher, refreshOnRefusal, signRequest, walletSigner, withTopUpCommand } from "../src/hooks.js";
import { ENDPOINT, QWEN, TEST_ADDRESS, TEST_KEY, client } from "./fixtures.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const outgoing = (bytes: Uint8Array<ArrayBuffer>) =>
  new Request("https://api.vorq.co/v1/chat/completions", {
    method: "POST",
    headers: { authorization: "Bearer unused", "content-type": "application/json", "x-opencode-session": "s1" },
    body: bytes,
  });

const body = new TextEncoder().encode(
  JSON.stringify({ model: QWEN, messages: [{ role: "user", content: "héllo" }], max_tokens: 64, stream: true }),
);

const endpoints = async () => new Map([[QWEN, await client().syncEndpoint(QWEN)]]);

describe("signRequest", () => {
  it("sends the same bytes to the model's endpoint, signed, without the placeholder key", async () => {
    const event = { model: { id: QWEN }, request: outgoing(body) };
    await signRequest(event, await endpoints(), () => new PrivateKeySigner(TEST_KEY));

    expect(event.request.url).toBe(`${ENDPOINT}/v1/chat/completions`);
    expect(event.request.method).toBe("POST");
    expect(event.request.headers.has("authorization")).toBe(false);
    expect(event.request.headers.get("content-type")).toBe("application/json");
    expect(event.request.headers.get("x-opencode-session")).toBe("s1");
    expect(event.request.headers.get("PAYMENT-SIGNATURE")).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(new Uint8Array(await event.request.arrayBuffer())).toEqual(body);
  });

  it("names VORQ_WALLET_KEY when it is not set", async () => {
    vi.stubEnv("VORQ_WALLET_KEY", "");
    const event = { model: { id: QWEN }, request: outgoing(body) };
    await expect(signRequest(event, await endpoints(), walletSigner)).rejects.toThrow("VORQ_WALLET_KEY");
  });

  it("signs with VORQ_WALLET_KEY when it is set", async () => {
    vi.stubEnv("VORQ_WALLET_KEY", TEST_KEY);
    const event = { model: { id: QWEN }, request: outgoing(body) };
    await signRequest(event, await endpoints(), walletSigner);
    expect(event.request.headers.has("PAYMENT-SIGNATURE")).toBe(true);
  });

  it("refuses a model with no known endpoint", async () => {
    const event = { model: { id: "acme/unknown:fp8" }, request: outgoing(body) };
    await expect(signRequest(event, await endpoints(), () => new PrivateKeySigner(TEST_KEY))).rejects.toThrow(
      "acme/unknown:fp8",
    );
  });
});

describe("walletSigner", () => {
  it("names VORQ_WALLET_KEY, and not its value, when the key is malformed", () => {
    const bad = TEST_KEY.slice(0, -2);
    vi.stubEnv("VORQ_WALLET_KEY", bad);
    let message = "";
    try {
      walletSigner();
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("VORQ_WALLET_KEY is not a valid private key");
    expect(message).not.toContain(bad.slice(2));
  });

  it("takes a valid key padded with whitespace", () => {
    vi.stubEnv("VORQ_WALLET_KEY", `  ${TEST_KEY}\n`);
    expect(walletSigner().address).toBe(TEST_ADDRESS);
  });
});

const refusal = (code: string) =>
  new Response(JSON.stringify({ error: { type: "invalid_request", message: "payment: no", code } }), {
    status: 402,
    headers: { "content-type": "application/json" },
  });

describe("refreshOnRefusal", () => {
  it("refreshes on 402 invalid_payment and leaves the response readable", async () => {
    const refresh = vi.fn();
    const response = refusal("invalid_payment");
    await refreshOnRefusal(response, refresh);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_payment" } });
  });

  it("leaves other answers alone", async () => {
    const refresh = vi.fn();
    await refreshOnRefusal(refusal("insufficient_funds"), refresh);
    await refreshOnRefusal(new Response("data: {}\n\n", { status: 200 }), refresh);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("leaves a 402 that is not JSON alone", async () => {
    const refresh = vi.fn();
    const response = new Response("<html>Payment Required</html>", { status: 402 });
    await refreshOnRefusal(response, refresh);
    expect(refresh).not.toHaveBeenCalled();
    expect(await response.text()).toBe("<html>Payment Required</html>");
  });

  it("returns before the rebuild it starts has finished", async () => {
    let finish!: () => void;
    const rebuild = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    await refreshOnRefusal(refusal("invalid_payment"), refresher(rebuild));
    expect(rebuild).toHaveBeenCalledTimes(1);
    finish();
  });
});

describe("refresher", () => {
  it("starts at most one rebuild per window", () => {
    let now = 1_000_000;
    const rebuild = vi.fn(async () => {});
    const refresh = refresher(rebuild, () => now);
    refresh();
    now += REFRESH_WINDOW_MS - 1;
    refresh();
    expect(rebuild).toHaveBeenCalledTimes(1);
    now += 1;
    refresh();
    expect(rebuild).toHaveBeenCalledTimes(2);
  });

  it("reports a failed rebuild on stderr and does not throw", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    refresher(async () => {
      throw new Error("coordinator down");
    })();
    await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));
    expect(String(error.mock.calls[0]![0])).toContain("coordinator down");
  });
});

describe("withTopUpCommand", () => {
  it("adds the top-up command to a 402 insufficient_funds and keeps the rest", async () => {
    const response = new Response(
      JSON.stringify({ error: { message: "0xabc has 0 available", code: "insufficient_funds" }, available: "0" }),
      { status: 402, headers: { "content-type": "application/json", "payment-required": "abc", "content-length": "1" } },
    );
    const answer = await withTopUpCommand(response);
    expect(answer.status).toBe(402);
    expect(answer.headers.get("payment-required")).toBe("abc");
    expect(answer.headers.get("content-length")).toBeNull();
    expect(await answer.json()).toEqual({
      error: {
        message: "0xabc has 0 available. To add balance: npx @vorq-ai/opencode-plugin topup <usd>",
        code: "insufficient_funds",
      },
      available: "0",
    });
  });

  it("answers any other response as it came", async () => {
    for (const response of [
      refusal("invalid_payment"),
      new Response("not json", { status: 402 }),
      new Response("data: {}\n\n", { status: 200 }),
    ]) {
      expect(await withTopUpCommand(response)).toBe(response);
    }
  });
});
