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
 * The most output tokens a listed model advertises. OpenCode asks for a model's
 * whole output limit on every call and the call's lock is priced from what it
 * asks for, so a model that can write 131,072 tokens would hold that much of the
 * balance for each call. A model with a lower limit keeps its own.
 */
export const MAX_OUTPUT_TOKENS = 32768;

/**
 * Every model served at sync, at its first endpoint in `syncEndpoints` (the
 * cheapest), with the limits and capabilities the coordinator states for it
 * (output at most `MAX_OUTPUT_TOKENS`), in the coordinator's order (by name). A model it states no limits for is left out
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
      limit: { context: contextLength, output: Math.min(maxOutputTokens, MAX_OUTPUT_TOKENS) },
    });
  }
  return { models, endpoints };
}
