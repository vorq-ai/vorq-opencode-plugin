import { syncFetch, type PrivateKeySigner, type SyncEndpoint } from "@vorq-ai/client-sdk";

/** The x402 v2 header a sync call's signed payment rides in. */
export const PAYMENT_HEADER = "PAYMENT-SIGNATURE";

/**
 * The `PAYMENT-SIGNATURE` value for a call to `endpoint` whose body is `bytes`,
 * signed by the SDK's own `syncFetch`: its inner fetch records the headers and
 * sends nothing. The cap is priced from `bytes`, so they must be the bytes sent.
 */
export async function paymentHeader(
  endpoint: SyncEndpoint,
  signer: PrivateKeySigner,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const sent: Headers[] = [];
  const capture: typeof fetch = async (_input, init) => {
    sent.push(new Headers(init?.headers));
    return new Response(null, { status: 204 });
  };
  await syncFetch(endpoint, { signer, fetch: capture })(endpoint.url, { method: "POST", body: bytes });
  const value = sent[0]?.get(PAYMENT_HEADER);
  if (value === undefined || value === null) throw new Error("the VORQ client SDK signed no payment header");
  return value;
}
