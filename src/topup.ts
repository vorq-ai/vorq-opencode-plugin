import type { Balance, Client } from "@vorq-ai/client-sdk";

export const TOPUP_COMMAND = "npx @vorq-ai/opencode-plugin topup <usd>";
const USAGE = `usage: ${TOPUP_COMMAND} | npx @vorq-ai/opencode-plugin balance`;

/**
 * `topup <usd>` deposits that many dollars into the wallet's VORQ balance and
 * `balance` reads it; both answer the line to print. `client` is built only for
 * a valid command, so a usage error needs no wallet key.
 */
export async function run(
  argv: readonly string[],
  client: () => Pick<Client, "balance" | "deposit">,
): Promise<string> {
  const [command, amount] = argv;
  let balance: Balance;
  if (command === "topup" && amount !== undefined && argv.length === 2) balance = await client().deposit(amount);
  else if (command === "balance" && argv.length === 1) balance = await client().balance();
  else throw new Error(USAGE);
  return `${balance.owner}: $${balance.available} available ($${balance.balance} balance, $${balance.reserved} reserved)`;
}
