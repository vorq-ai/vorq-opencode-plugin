import { Model, Provider } from "@opencode/plugin";
import { VorqError, type Client, type SyncEndpoint } from "@vorq-ai/client-sdk";

export const providerID = Provider.ID.make("vorq");

/** What the catalog reads from the coordinator: a `Client` has all three. */
export type CatalogSource = Pick<Client, "asks" | "syncEndpoint"> & { models: Pick<Client["models"], "list"> };

/** The models OpenCode lists, and the sync endpoint each model name is served at. */
export interface Catalog {
  models: Model.Info[];
  endpoints: Map<string, SyncEndpoint>;
}

/** One entry of a sync endpoint's `GET /v1/models`. */
interface Listed {
  id: string;
  context_length?: number | null;
  max_output_tokens?: number | null;
  input_modalities?: string[];
  supported_parameters?: string[];
}

const usdPerMillion = (rate: string) => Number(rate) as Model.Cost["input"];

/** How long an endpoint's `GET /v1/models` may take. */
export const LISTING_TIMEOUT_MS = 15_000;

/**
 * An endpoint's `GET /v1/models` by model name, or `null` when it cannot be
 * read: its models are then not listed, with one line on stderr.
 */
async function listing(url: string, fetch: typeof globalThis.fetch): Promise<Map<string, Listed> | null> {
  try {
    const response = await fetch(`${url}/v1/models`, { signal: AbortSignal.timeout(LISTING_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    const body = (await response.json()) as { data?: unknown } | null;
    if (!Array.isArray(body?.data)) throw new Error("answered no data array");
    return new Map((body.data as Listed[]).map((entry) => [entry.id, entry]));
  } catch (error) {
    console.error(`vorq: ${url}/v1/models ${error instanceof Error ? error.message : String(error)}; its models are not listed`);
    return null;
  }
}

/**
 * Every model with a sync ask, at the endpoint `syncEndpoint` picks for it, with
 * limits and capabilities from that endpoint's own `GET /v1/models`, sorted by
 * name. A model the endpoint states no limits for, or whose endpoint cannot be
 * read, is left out with one line on stderr. A coordinator failure throws.
 */
export async function buildCatalog(client: CatalogSource, fetch: typeof globalThis.fetch): Promise<Catalog> {
  const ids = new Set<number>();
  for (let offset: number | null = 0; offset !== null; ) {
    const page = await client.asks({ offset });
    for (const ask of page.asks) if (ask.tier === "sync") ids.add(ask.modelId);
    offset = page.nextOffset;
  }
  const names = (await client.models.list())
    .filter((record) => ids.has(Number(record.vorq?.model_id)))
    .map((record) => record.id)
    .sort();

  const resolved = await Promise.all(
    names.map(async (name) => {
      try {
        return [name, await client.syncEndpoint(name)] as const;
      } catch (error) {
        // No provider with a sync ask for it lists an endpoint.
        if (!(error instanceof VorqError && error.code === "no_sync_ask")) throw error;
        console.error(`vorq: ${name} is not listed: ${error.message}`);
        return null;
      }
    }),
  );
  const endpoints = new Map(resolved.filter((entry) => entry !== null));

  const urls = [...new Set(Array.from(endpoints.values(), (endpoint) => endpoint.url))];
  const listings = new Map(await Promise.all(urls.map(async (url) => [url, await listing(url, fetch)] as const)));

  const models: Model.Info[] = [];
  for (const [name, endpoint] of endpoints) {
    const listed = listings.get(endpoint.url)!;
    if (listed === null) {
      endpoints.delete(name);
      continue;
    }
    const entry = listed.get(name);
    if (
      typeof entry?.context_length !== "number" ||
      typeof entry.max_output_tokens !== "number" ||
      entry.input_modalities === undefined ||
      entry.supported_parameters === undefined
    ) {
      console.error(`vorq: ${name} is not listed: ${endpoint.url}/v1/models states no limits for it`);
      endpoints.delete(name);
      continue;
    }
    const id = Model.ID.make(name);
    models.push({
      ...Model.Info.default(providerID, id),
      name: name.slice(name.indexOf("/") + 1),
      capabilities: {
        tools: entry.supported_parameters.includes("tools"),
        input: [...entry.input_modalities],
        output: ["text"],
      },
      cost: [
        {
          input: usdPerMillion(endpoint.rateIn),
          output: usdPerMillion(endpoint.rateOut),
          cache: { read: usdPerMillion(endpoint.rateInCached), write: usdPerMillion(endpoint.rateIn) },
        },
      ],
      limit: { context: entry.context_length, output: entry.max_output_tokens },
    });
  }
  return { models, endpoints };
}
