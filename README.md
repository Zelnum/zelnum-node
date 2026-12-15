# ZelNum — Official Node.js SDK for Phone Number Validation

[![Website](https://img.shields.io/badge/website-zelnum.com-blue)](https://zelnum.com)
[![npm version](https://img.shields.io/npm/v/zelnum.svg)](https://www.npmjs.com/package/zelnum)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](https://github.com/Zelnum/zelnum-node/blob/main/LICENSE)

ZelNum is a pay-as-you-go phone number validation platform — no monthly
subscription; you pay per check from a prepaid balance. It covers bulk and
realtime checks across six core protocols: WhatsApp, Telegram, iMessage, RCS,
VoIP line-type detection, and HLR carrier lookup. This repository is the
official Node.js and TypeScript SDK for the ZelNum phone validation REST API,
and the same catalogue is available to AI agents through ZelNum's hosted
[MCP server](https://docs.zelnum.com/mcp/).

These checks do not, by themselves, prove identity, consent to contact, or
email deliverability.

To use the SDK, [create an account](https://zelnum.com) and grab an API key —
the full API reference lives at [docs.zelnum.com](https://docs.zelnum.com).

## Six core protocols at a glance

| Protocol | Supported modes | Core fields returned | Min batch | Docs |
| --- | --- | --- | --- | --- |
| [WhatsApp number check](https://zelnum.com/whatsapp-number-checker/) | Realtime (single) + Bulk (`waValid`) | WhatsApp registration status (registered / not registered / unknown), E.164-normalized number, format status, duplicate state | 1,000 | [Realtime API docs](https://docs.zelnum.com/realtime/) |
| [Telegram number check](https://zelnum.com/telegram-number-checker/) | Realtime (single) + Bulk (`tgValid`) | Telegram registration status, normalized number, format status, duplicate state | 1,000 | [Realtime API docs](https://docs.zelnum.com/realtime/) |
| [iMessage check](https://zelnum.com/imessage-checker/) | Bulk (`imessageValid`) | iMessage registration on Apple's network (blue-bubble vs carrier SMS fallback), normalized number | 2,000 | [Bulk API docs](https://docs.zelnum.com/async-detection/) |
| [RCS capability check](https://zelnum.com/rcs-checker/) | Bulk (`rcsValid`) | RCS support (can the line use Rich Communication Services), normalized number | 1,000 | [Bulk API docs](https://docs.zelnum.com/async-detection/) |
| [VoIP / line-type detection](https://zelnum.com/voip-checker/) | Bulk (`hlr-lookup` line-type workflow) | VoIP vs mobile vs landline classification, serving carrier, country, line type | 2,000 | [Bulk products](https://docs.zelnum.com/async-detection/products/) |
| [HLR carrier lookup](https://zelnum.com/hlr-lookup/) | Bulk (`hlr-lookup`) | Network status (valid/invalid), serving carrier with MCC/MNC, country, line type, post-MNP porting state | 2,000 | [Bulk API docs](https://docs.zelnum.com/async-detection/) |

Realtime checks quote first and run against 1–10 numeric product IDs in one
request; bulk tasks are submitted by product slug. The live catalogue at
[docs.zelnum.com/products/](https://docs.zelnum.com/products/) is the source
of truth — product IDs, slugs, minimums, and availability can change.

## Installation and account setup

Requires Node.js 22 or later. **No runtime dependencies** — the SDK uses the
built-in `fetch`, `FormData` and `AbortSignal` APIs.

```bash
npm install zelnum
```

1. Create an account or sign in at [zelnum.com](https://zelnum.com).
2. Open **API Center**, create an API key, and copy it when shown. Keep the secret
   outside source code and logs. See [authentication](https://docs.zelnum.com/authentication/).
3. Billable checks need sufficient account balance; see
   [ZelNum pricing](https://zelnum.com/pricing/).
4. List the current products and pick the right mode and series — see the note
   above on catalogue changes.

```js
import { Zelnum } from "zelnum";

const client = new Zelnum(process.env.ZELNUM_API_KEY);
const { data } = await client.listProducts();

for (const product of data) {
  console.log(product.id, product.slug, product.mode, product.series, product.min_phones);
}
```

## Supported modes

| Mode | Phone and email support | Product selector | Operations |
| --- | --- | --- | --- |
| Realtime | Both, through `series: "phone"` or `"email"` | 1–10 unique numeric IDs from products with `mode: "realtime"` and a matching series | Quote and check one identifier |
| Bulk | Both; the series comes from the product | One slug from a product with `mode: "async"` | Quote, submit a list or file, poll, read result metadata, download |

For phone bulk tasks, pass an ISO two-letter `country` such as `US`. For email
products, omit `country`. The API field `phones` also carries email addresses
when an email product is selected. Respect each product's `min_phones`.

## Realtime: quote, then execute

Pick a realtime product ID from the catalogue. For example, the
[WhatsApp number check](https://zelnum.com/whatsapp-number-checker/) is
realtime product `#47` and the
[Telegram number check](https://zelnum.com/telegram-number-checker/) is `#50`;
see all IDs on the [realtime products](https://docs.zelnum.com/realtime-products/)
page or via `listProducts()`. For the hosted realtime
[phone validation API](https://zelnum.com/phone-validation-api/) as a whole,
start from that page.
Set `ZELNUM_IDENTIFIER` to a phone number you are authorized to check.
The example below **executes a billable check** — save the
idempotency key before sending it.

```js
import { Zelnum } from "zelnum";

const client = new Zelnum(process.env.ZELNUM_API_KEY);
const identifier = process.env.ZELNUM_IDENTIFIER;
const productIds = [Number(process.env.ZELNUM_PRODUCT_ID)];

const { quote } = await client.quoteRealtime(identifier, productIds, { country: "US" });
console.log("Quoted total:", quote.total, quote.currency);

const result = await client.checkRealtime(identifier, productIds, {
  country: "US",
  idempotencyKey: process.env.ZELNUM_IDEMPOTENCY_KEY,
  quoteToken: quote.quote_token,
  quotedTotal: quote.total,
});

console.log(result);
```

For email, use an email realtime product and an email identifier, pass
`series: "email"` to **both** methods, and omit `country`. Quote responses wrap
the payload in an outer `{ quote: { ... } }` object. Quotes expire; the quote and
the execution must use matching input. Always pass `quoteToken` and `quotedTotal`
together.

## Bulk: lists, files, polling and downloads

Prepare a UTF-8 text file with one real identifier per line (no header) that
meets the selected product's minimum (per-product values are in the table
above). The phone-protocol slugs map one-to-one to the protocols in that
table: `waValid` ([WhatsApp](https://zelnum.com/whatsapp-number-checker/)),
`tgValid` ([Telegram](https://zelnum.com/telegram-number-checker/)),
`imessageValid` ([iMessage](https://zelnum.com/imessage-checker/)), `rcsValid`
([RCS](https://zelnum.com/rcs-checker/)), and `hlr-lookup`
([HLR carrier lookup](https://zelnum.com/hlr-lookup/)).
Note that `hlr-lookup` is also the line-type workflow behind the
[bulk VoIP checker](https://zelnum.com/voip-checker/).

```js
import { Zelnum } from "zelnum";

const identifiers = ["+14155550123", "+14155550124"];
const product = process.env.ZELNUM_BULK_PRODUCT;

const client = new Zelnum(process.env.ZELNUM_API_KEY);

const { quote } = await client.quoteBulk(product, identifiers, { country: "US" });

const task = await client.createBulkTask(product, identifiers, {
  country: "US",
  idempotencyKey: process.env.ZELNUM_IDEMPOTENCY_KEY,
  quoteToken: quote.quote_token,
  quotedTotal: quote.total,
});

console.log(task.task_id);
```

Bulk **quotes** accept at most 10,000 identifiers; that is not the general
submission limit. For larger lists, write the identifiers to a file and upload it
— uploads are billable and do not accept the quote-token parameters:

```js
const task = await client.createBulkTaskFromFile(product, "identifiers.txt", {
  country: "US",
  idempotencyKey: savedKey,
});
```

Then poll and collect, all in the same client:

```js
const status = await client.getTaskStatus(task.task_id);   // progress and counters
const meta = await client.getTaskResult(task.task_id);     // metadata, not the rows
const bytes = await client.downloadTaskResult(task.task_id); // ZIP or CSV, in memory
```

A polling timeout does **not** cancel the task. Keep the task ID, resume later
with `getTaskStatus`, and do not submit a new task just because waiting stopped.
`downloadTaskResult` holds the whole file in memory — for very large results use
the download URL from `getTaskResult` instead.

## MCP server: use ZelNum from AI agents

ZelNum hosts a public [Model Context Protocol](https://docs.zelnum.com/mcp/)
server at `https://mcp.zelnum.com/mcp` (Streamable HTTP). Any MCP-compatible
client — Claude, Cursor, or an IDE coding agent — can list products, check
balances and prices, run lookups, and retrieve results with the same API key
and the same prepaid balance. No local packages are required.

Available tools:

- Free: `list_products`, `get_balance`, `quote_realtime_check` (price quote)
- Billable (quote-first): `check_realtime`, `create_bulk_task` — they return a
  signed `quote_token` and only charge when the call is repeated with
  `confirmed=true`
- Task tracking: `get_task_status`, `get_task_result`

To connect: 1) paste the config below into your MCP client, 2) replace
`YOUR_KEY_HERE` with your ZelNum API key, 3) ask your agent to list your
ZelNum products to verify the connection. Full guide and example prompts:
[docs.zelnum.com/mcp/](https://docs.zelnum.com/mcp/).

```json
{
  "mcpServers": {
    "zelnum": {
      "url": "https://mcp.zelnum.com/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY_HERE" }
    }
  }
}
```

## Retry safety

The SDK generates a new UUID when you omit `idempotencyKey` on a realtime,
bulk-list or bulk-file submission. **A new method call gets a new key.** To retry
after a timeout without creating a second charge or task, reuse the saved key with
identical input, within the server's idempotency retention window. Use a different
key for a different logical request. The SDK never retries automatically — check
task or request state before retrying an ambiguous failure.

Invalid local arguments throw `TypeError` (and `RangeError` for oversized bulk
quotes); local file failures throw the usual `node:fs` errors.

| Error | Meaning |
| --- | --- |
| `AuthenticationError` | HTTP 401: invalid or revoked key |
| `InsufficientBalanceError` | HTTP 402: insufficient balance |
| `ValidationError` | HTTP 400/422: invalid input; inspect `errors` |
| `NotFoundError` | HTTP 404: missing resource |
| `ConflictError` | HTTP 409: conflict; inspect `code` before retrying |
| `RateLimitError` | HTTP 429: respect `retryAfter` if supplied (seconds or HTTP date) |
| `ResultNotReadyError` | Known pending-result response: check task status and poll only if still running |
| `ResultExpiredError` | Result file expired: polling cannot restore it |
| `ResultUnavailableError` | Result missing, unavailable, or an unrecognized result 422: inspect the failure before retrying |
| `ServerError` | HTTP 5xx: service failure; preserve your submission key |
| `NetworkError` | Timeout or connection failure; execution may already have occurred |
| `ProtocolError` | Unexpected redirect or malformed JSON response |

Read [API error codes](https://docs.zelnum.com/errors/) for recovery guidance.
`ResultExpiredError` inherits from `ResultUnavailableError`, not from
`ResultNotReadyError`. The API currently returns message-only result errors, so
the SDK recognizes the known messages and treats unknown ones as unavailable.

```js
import { RateLimitError, ZelnumError } from "zelnum";

try {
  await client.getBalance();
} catch (error) {
  if (error instanceof RateLimitError) {
    console.warn("retry after", error.retryAfter);
  } else if (error instanceof ZelnumError) {
    console.error(error.toJSON());
  } else {
    throw error;
  }
}
```

Redirects are never followed — the API key cannot leak to another host.

## TypeScript and module formats

The package ships ESM, CommonJS and declaration files, with no runtime
dependencies. CommonJS consumers use the same API:

```js
const { Zelnum } = require("zelnum");
```

`baseUrl` and `timeout` (milliseconds, default `30000`) are configurable, and a
custom `fetch` can be injected for testing or for routing through a proxy:

```js
const client = new Zelnum(apiKey, {
  baseUrl: "https://api.zelnum.com/api/v1",
  timeout: 15_000,
  fetch: myFetch,
});
```

## Resources

**Platform and docs**

- [ZelNum phone validation platform — official website](https://zelnum.com)
- [API documentation](https://docs.zelnum.com)
- [Product catalogue (all modes, IDs and slugs)](https://docs.zelnum.com/products/)
- [OpenAPI spec](https://docs.zelnum.com/openapi/)
- [MCP server guide](https://docs.zelnum.com/mcp/)
- [Pricing](https://zelnum.com/pricing/)
- [Report an SDK issue](https://github.com/Zelnum/zelnum-node/issues)

**Protocols and products**

- [WhatsApp number checker](https://zelnum.com/whatsapp-number-checker/)
- [Bulk WhatsApp checker](https://zelnum.com/bulk-whatsapp-checker/)
- [Telegram number checker](https://zelnum.com/telegram-number-checker/)
- [iMessage checker](https://zelnum.com/imessage-checker/)
- [RCS checker](https://zelnum.com/rcs-checker/)
- [VoIP checker](https://zelnum.com/voip-checker/)
- [HLR lookup](https://zelnum.com/hlr-lookup/)
- [Carrier lookup](https://zelnum.com/carrier-lookup/)
- [Phone validation API](https://zelnum.com/phone-validation-api/)

**Use cases**

- [Lead screening](https://zelnum.com/lead-screening/)
- [Phone list cleaning](https://zelnum.com/phone-list-cleaning/)
- [Messaging app checker](https://zelnum.com/messaging-app-checker/)

## License

MIT — see [LICENSE](https://github.com/Zelnum/zelnum-node/blob/main/LICENSE).
