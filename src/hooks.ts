import { PrivateKeySigner, type SyncEndpoint } from "@vorq-ai/client-sdk";
import { PAYMENT_HEADER, paymentHeader } from "./sign.js";
import { TOPUP_COMMAND } from "./topup.js";

/** The parts of OpenCode's `http.request` event the signer reads and replaces. */
export interface RequestEvent {
  readonly model: { readonly id: string };
  request: Request;
}

/** The wallet that pays, from `$VORQ_WALLET_KEY`. The error never carries the value. */
export function walletSigner(): PrivateKeySigner {
  const value = process.env.VORQ_WALLET_KEY;
  if (!value) throw new Error("VORQ_WALLET_KEY is not set: export the private key of the wallet that pays for VORQ calls");
  try {
    return new PrivateKeySigner(value.trim());
  } catch {
    throw new Error("VORQ_WALLET_KEY is not a valid private key: it must be 32 bytes of hex");
  }
}

/**
 * Sends `event.request` to its model's sync endpoint, signed: the same body
 * bytes, the same headers without `authorization`, plus `PAYMENT-SIGNATURE`.
 */
export async function signRequest(
  event: RequestEvent,
  endpoints: ReadonlyMap<string, SyncEndpoint>,
  signer: () => PrivateKeySigner,
): Promise<void> {
  const endpoint = endpoints.get(event.model.id);
  if (endpoint === undefined) throw new Error(`vorq: no sync endpoint is known for ${event.model.id}`);
  const wallet = signer();
  const bytes = new Uint8Array(await event.request.arrayBuffer());
  const headers = new Headers(event.request.headers);
  headers.delete("authorization");
  headers.set(PAYMENT_HEADER, await paymentHeader(endpoint, wallet, bytes));
  event.request = new Request(`${endpoint.url}/v1/chat/completions`, { method: "POST", headers, body: bytes });
}

/** Rebuilds start at most this often: some refusals are not fixed by one. */
export const REFRESH_WINDOW_MS = 60_000;

/**
 * Starts `rebuild` without waiting for it, at most once per `REFRESH_WINDOW_MS`.
 * A failed rebuild is one line on stderr; the catalog it would replace stays.
 */
export function refresher(rebuild: () => Promise<void>, now: () => number = Date.now): () => void {
  let started = -Infinity;
  return () => {
    if (now() - started < REFRESH_WINDOW_MS) return;
    started = now();
    rebuild().catch((error: unknown) => {
      console.error(`vorq: re-reading the sync endpoints and rates failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  };
}

/**
 * A `402` `invalid_payment` is what a call gets once the provider's rates or the
 * protocol fee rose since the endpoint was read, so it starts a `refresh`. The
 * body is read from a clone, and the caller gets the response as it came.
 */
export async function refreshOnRefusal(response: Response, refresh: () => void): Promise<void> {
  if (response.status !== 402) return;
  let body: { error?: { code?: unknown } } | null;
  try {
    body = await response.clone().json();
  } catch {
    return; // not a refusal this hook can read
  }
  if (body?.error?.code === "invalid_payment") refresh();
}

/**
 * A `402` `insufficient_funds` with the top-up command added to its message, so
 * the error OpenCode shows says how to add balance. Any other response as it came.
 */
export async function withTopUpCommand(response: Response): Promise<Response> {
  if (response.status !== 402) return response;
  let body: { error?: { code?: unknown; message?: unknown } } | null;
  try {
    body = await response.clone().json();
  } catch {
    return response;
  }
  if (body?.error?.code !== "insufficient_funds") return response;
  body.error.message = `${String(body.error.message)}. To add balance: ${TOPUP_COMMAND}`;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  return new Response(JSON.stringify(body), { status: 402, statusText: response.statusText, headers });
}
