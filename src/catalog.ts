import { Model, Provider } from "@opencode/plugin";
import type { Client, SyncEndpoint } from "@vorq-ai/client-sdk";

export const providerID = Provider.ID.make("vorq");

/** What the catalog reads from the coordinator: a `Client` has it. */
export type CatalogSource = Pick<Client, "syncEndpoints">;

/** The models OpenCode lists, and the sync endpoint each model name is served at. */
export interface Catalog {
  models: Model.Info[];
  endpoints: Map<string, SyncEndpoint>;
}

const usdPerMillion = (rate: string) => Number(rate) as Model.Cost["input"];

/**
 * Every model served at sync, at its first endpoint in `syncEndpoints` (the
 * cheapest), with the limits and capabilities the coordinator states for it, in
 * the coordinator's order (by name). A model it states no limits for is left out
 * with one line on stderr. A coordinator failure throws.
 */
export async function buildCatalog(client: CatalogSource): Promise<Catalog> {
  const seen = new Set<string>();
  const endpoints = new Map<string, SyncEndpoint>();
  const models: Model.Info[] = [];
  for (const endpoint of await client.syncEndpoints()) {
    const name = endpoint.model;
    if (seen.has(name)) continue;
    seen.add(name);
    const { contextLength, maxOutputTokens, inputModalities, supportedParameters } = endpoint;
    if (contextLength === null || maxOutputTokens === null || inputModalities === null || supportedParameters === null) {
      console.error(`vorq: ${name} is not listed: the coordinator states no limits for it`);
      continue;
    }
    endpoints.set(name, endpoint);
    const id = Model.ID.make(name);
    models.push({
      ...Model.Info.default(providerID, id),
      name: name.slice(name.indexOf("/") + 1),
      capabilities: {
        tools: supportedParameters.includes("tools"),
        input: [...inputModalities],
        output: ["text"],
      },
      cost: [
        {
          input: usdPerMillion(endpoint.rateIn),
          output: usdPerMillion(endpoint.rateOut),
          cache: { read: usdPerMillion(endpoint.rateInCached), write: usdPerMillion(endpoint.rateIn) },
        },
      ],
      limit: { context: contextLength, output: maxOutputTokens },
    });
  }
  return { models, endpoints };
}
