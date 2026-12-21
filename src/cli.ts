#!/usr/bin/env node
import { Client } from "@vorq-ai/client-sdk";
import { walletSigner } from "./hooks.js";
import { run } from "./topup.js";

try {
  console.log(await run(process.argv.slice(2), () => new Client({ signer: walletSigner() })));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
