import { PrivateKeySigner } from "@vorq-ai/client-sdk";
import { recoverTypedDataAddress, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { paymentHeader } from "../src/sign.js";
import { CHAIN, QWEN, TEST_ADDRESS, TEST_KEY, client } from "./fixtures.js";

/** The `SyncCall` the coordinator recovers, as the protocol defines it. */
const SYNC_CALL_TYPES = {
  SyncCall: [
    { name: "owner", type: "address" },
    { name: "provider", type: "uint32" },
    { name: "cap", type: "uint128" },
    { name: "expiry", type: "uint64" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

const body = new TextEncoder().encode(
  JSON.stringify({ model: QWEN, messages: [{ role: "user", content: "hi" }], max_tokens: 1000, stream: true }),
);

const decode = (header: string) => JSON.parse(Buffer.from(header, "base64").toString("utf8"));

describe("paymentHeader", () => {
  it("is an x402 v2 vorq-balance payment for the endpoint's provider, signed by the wallet", async () => {
    const endpoint = await client().syncEndpoint(QWEN);
    const payment = decode(await paymentHeader(endpoint, new PrivateKeySigner(TEST_KEY), body));

    expect(payment.x402Version).toBe(2);
    expect(payment.accepted).toMatchObject({
      scheme: "vorq-balance",
      network: "eip155:8453",
      extra: { name: "VORQ Jobs", version: "2", provider: 3, consentSecs: CHAIN.sync_consent_secs },
    });
    expect(BigInt(payment.accepted.amount)).toBeGreaterThan(0n);
    expect(payment.payload.owner).toBe(TEST_ADDRESS);

    const signer = await recoverTypedDataAddress({
      domain: {
        name: "VORQ Jobs",
        version: "2",
        chainId: CHAIN.chain_id,
        verifyingContract: CHAIN.contracts.job_registry as Hex,
      },
      types: SYNC_CALL_TYPES,
      primaryType: "SyncCall",
      message: {
        owner: payment.payload.owner,
        provider: payment.accepted.extra.provider,
        cap: BigInt(payment.accepted.amount),
        expiry: BigInt(payment.payload.expiry),
        nonce: payment.payload.nonce,
      },
      signature: payment.payload.signature,
    });
    expect(signer).toBe(TEST_ADDRESS);
  });

  it("signs each call with a fresh nonce", async () => {
    const endpoint = await client().syncEndpoint(QWEN);
    const wallet = new PrivateKeySigner(TEST_KEY);
    const [a, b] = await Promise.all([paymentHeader(endpoint, wallet, body), paymentHeader(endpoint, wallet, body)]);
    expect(decode(a).payload.nonce).not.toBe(decode(b).payload.nonce);
  });
});
