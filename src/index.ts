import { Plugin, Provider } from "@opencode/plugin";
import { Client } from "@vorq-ai/client-sdk";
import { buildCatalog, providerID } from "./catalog.js";
import { refresher, refreshOnRefusal, signRequest, walletSigner, withTopUpCommand } from "./hooks.js";

const provider: Provider.Info = {
  ...Provider.Info.empty(providerID),
  name: "VORQ",
  activation: "enabled",
  package: "@opencode/ai/providers/openai-compatible",
  // The `http.request` hook re-addresses and signs every session call. Calls that skip
  // session hooks go to a host that never resolves (RFC 6761), so nothing leaves unsigned.
  settings: { baseURL: "https://vorq.invalid/v1", apiKey: "unused" },
};

async function setup(ctx: Plugin.Context): Promise<void> {
  // A key that is set but malformed fails here, naming the variable; an unset one fails each call.
  const signer = process.env.VORQ_WALLET_KEY ? walletSigner() : undefined;
  // Transport failures are not retried, so an unreachable coordinator fails within one timeout.
  const client = new Client({ signer, timeoutMs: 15_000, maxRetries: 1 });
  const build = () => buildCatalog(client);
  let catalog = await build();
  await ctx.provider.transform((editor) => editor.add({ info: provider, models: catalog.models }));

  const refresh = refresher(async () => {
    catalog = await build();
    await ctx.provider.reload();
  });
  await ctx.session.hook(
    "http.request",
    (event) => signRequest(event, catalog.endpoints, () => signer ?? walletSigner()),
    { providerID },
  );
  await ctx.session.hook(
    "http.response",
    async (event) => {
      await refreshOnRefusal(event.response, refresh);
      event.response = await withTopUpCommand(event.response);
    },
    { providerID },
  );
}

export default Plugin.define({ id: "vorq", setup });
