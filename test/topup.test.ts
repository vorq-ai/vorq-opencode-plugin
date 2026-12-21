import { describe, expect, it, vi } from "vitest";
import type { Balance } from "@vorq-ai/client-sdk";
import { run } from "../src/topup.js";

const BALANCE: Balance = {
  owner: "0xabc",
  balance: "5.5",
  reserved: "0.5",
  available: "5",
  depositFee: "0.002",
  exitAt: null,
};
const LINE = "0xabc: $5 available ($5.5 balance, $0.5 reserved)";

const wallet = () => ({ balance: vi.fn(async () => BALANCE), deposit: vi.fn(async () => BALANCE) });

describe("run", () => {
  it("topup deposits the amount as typed and prints the balance after it", async () => {
    const client = wallet();
    expect(await run(["topup", "5"], () => client)).toBe(LINE);
    expect(client.deposit).toHaveBeenCalledExactlyOnceWith("5");
    expect(client.balance).not.toHaveBeenCalled();
  });

  it("balance reads and deposits nothing", async () => {
    const client = wallet();
    expect(await run(["balance"], () => client)).toBe(LINE);
    expect(client.deposit).not.toHaveBeenCalled();
  });

  it("refuses anything else before a client is built", async () => {
    const build = vi.fn(wallet);
    for (const argv of [[], ["topup"], ["topup", "5", "6"], ["balance", "5"], ["withdraw", "5"]]) {
      await expect(run(argv, build)).rejects.toThrow("usage: npx @vorq-ai/opencode-plugin topup <usd>");
    }
    expect(build).not.toHaveBeenCalled();
  });
});
