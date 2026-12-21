# VORQ for OpenCode

An [OpenCode](https://opencode.ai) plugin that adds VORQ as a model provider. Each call goes to a
provider's sync endpoint, VORQ's streamed OpenAI-compatible Chat Completions tier, and is paid
from your wallet's prepaid VORQ balance. There is no API key: the plugin signs every call with
your wallet in-process.

## Requirements

- OpenCode 2.x.
- A key wallet (a private key) with a VORQ balance. Use a dedicated wallet funded with your
  inference budget, never a main wallet's key. Smart-contract wallets cannot make sync calls.

## Install

Add the plugin to `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["@vorq-ai/opencode-plugin"]
}
```

Export the wallet's private key before starting OpenCode:

```sh
export VORQ_WALLET_KEY=0x...
```

The key is read from the environment only. It is never written to OpenCode's credential store.
Without it the models are still listed, and each call fails with an error naming
`VORQ_WALLET_KEY`. If it is set but is not a valid private key, the plugin does not load, and
OpenCode's log names `VORQ_WALLET_KEY`.

## Pick a model

The models appear under **VORQ** in OpenCode's model picker. Their full reference is `vorq/`
followed by the VORQ model name, for example `vorq/<org>/<model>:<precision>`.

## Where the list and the prices come from

When OpenCode starts, the plugin reads the VORQ coordinator (`https://api.vorq.co`) in one
request, `GET /v1/sync/models`:

- every model with a sync ask, at the cheapest provider that lists an endpoint for it;
- that ask's rates, in USD per 1M tokens, shown as the model's price;
- the model's context length, output limit (at most 32,768 tokens), input types and tool support.

A model the coordinator states no context length, output limit, input types or supported
parameters for is not listed, and the plugin prints one line on stderr naming it.

## What a call costs

Each call carries a signed spending cap in the `PAYMENT-SIGNATURE` header: the most it may cost,
protocol fee included, priced at the provider's rates from the size of the request and its
output limit (`max_tokens` or `max_completion_tokens`). Your balance must cover that cap when the
call starts. The provider charges the metered usage when the call ends and releases the rest.

OpenCode asks for the output limit a model is listed with on each call, so a call's cap, and
the balance it needs, is mostly that limit times the model's output rate, plus the request's
size at the input rate. The plugin lists a model with at most 32,768 output tokens, whatever
the model can write, to keep that cap down: one answer is at most that long.

Every request OpenCode sends to a `vorq/` model is a paid call, whatever it is for. OpenCode
also sends a short request to title each session: a separate paid call on the same model.

A signature is valid for 72 hours and lets the settlement batch debit your wallet during that
time.

If a provider raises its rates or the protocol fee rises, calls signed at the old rates are
refused with `402` `invalid_payment`. The plugin then reads the endpoints and rates again, at
most once a minute: the refused call fails, and the calls after it are signed at the new rates.

## Insufficient balance

When your available balance does not cover a call's cap, the endpoint refuses it with `402`
`insufficient_funds`. The error OpenCode shows names your available balance, the call's lock and
the command that adds balance. Nothing is charged.

## Add balance

With the same `VORQ_WALLET_KEY` exported, deposit as many dollars as you choose:

```sh
npx @vorq-ai/opencode-plugin topup 10    # credits $10; the wallet signs $10 + the deposit fee
npx @vorq-ai/opencode-plugin balance     # what is available now
```

A deposit is a gasless authorization in the deployment's USDC: the wallet needs USDC and no ETH.
The plugin never deposits by itself.

## Privacy

Sync calls are not sealed. The provider sees the request: your prompt, and any code or files
OpenCode sends with it.

## License

Apache-2.0
