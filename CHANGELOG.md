# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-15

### Changed

- README: two-sentence entity definition (pay-as-you-go, six core protocols),
  a six-protocol reference table with supported modes, core returned fields,
  minimum batch sizes and product/docs deep links, protocol deep links in the
  realtime and bulk sections, and a new MCP server section
- Package metadata: description and keywords now name the six protocols
  (WhatsApp, Telegram, iMessage, RCS, VoIP, HLR) and MCP for discovery
- Brand casing unified to "ZelNum" in prose (code identifiers unchanged)

## [0.1.0] - 2026-10-10

### Added

- `Zelnum` client covering all eleven public API operations: `listProducts`,
  `getBalance`, `getApiKey`, `quoteRealtime`, `checkRealtime`, `quoteBulk`,
  `createBulkTask`, `createBulkTaskFromFile`, `getTaskStatus`, `getTaskResult`
  and `downloadTaskResult`.
- Error hierarchy rooted at `ZelnumError`, with HTTP status mapping plus the
  result-endpoint split into `ResultNotReadyError`, `ResultExpiredError` and
  `ResultUnavailableError`.
- Retry-safe submissions: an `Idempotency-Key` is generated automatically when
  omitted, and quote-token headers are sent only as a matched pair.
- Redirects are refused rather than followed, so the API key is never forwarded
  to another host.
- Dual ESM/CommonJS output with TypeScript declarations and no runtime
  dependencies.
