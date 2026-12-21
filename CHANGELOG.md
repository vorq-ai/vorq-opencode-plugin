# Changelog

All notable changes to `@vorq-ai/opencode-plugin` are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.2] — 2026-12-21

### Added

- `npx @vorq-ai/opencode-plugin topup <usd>` deposits into the wallet's VORQ balance, and
  `npx @vorq-ai/opencode-plugin balance` reads it.
- A call refused `402` `insufficient_funds` now ends with that top-up command in the error
  OpenCode shows.

### Changed

- A model is listed with at most 32,768 output tokens. OpenCode asks for the listed limit on
  every call and the call's lock is priced from it, so a model listed at 131,072 held the
  price of that many output tokens on each call.
- `@vorq-ai/client-sdk` 0.4.4: an image OpenCode attaches or reads no longer adds its base64
  bytes to a call's cap, only the per-image units.

## [0.1.1] — 2026-12-21

### Changed

- Releases are published from CI by npm trusted publishing and carry a provenance statement.
  No change to the code.

## [0.1.0] — 2026-12-21

### Added

- The `vorq` provider for OpenCode 2.x: every model with a sync ask on the VORQ network, with
  limits and capabilities from the coordinator and prices from its ask.
- Each call is sent to the model's sync endpoint with a wallet-signed payment in
  `PAYMENT-SIGNATURE`, from the key in `VORQ_WALLET_KEY`.
- A call refused `402` `invalid_payment` makes the plugin read the endpoints and rates again,
  at most once a minute, without holding up the refusal.
