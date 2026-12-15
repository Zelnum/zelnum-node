#!/usr/bin/env node
/**
 * Realtime quote-and-check example.
 *
 * Quoting is free. The check is billable, so it only runs with --execute,
 * and it needs an idempotency key to be retry-safe.
 *
 *   node examples/quickstart.mjs --identifier +14155550123 --product 1 --country US
 *   node examples/quickstart.mjs --identifier +14155550123 --product 1 --country US \
 *     --execute --idempotency-key my-saved-key
 */

import process from "node:process";

import { Zelnum, ZelnumError } from "../dist/index.js";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const token = process.argv[i];
  if (!token.startsWith("--")) continue;
  const [flag, inline] = token.slice(2).split("=", 2);
  if (inline !== undefined) args.set(flag, inline);
  else if (process.argv[i + 1] !== undefined && !process.argv[i + 1].startsWith("--")) {
    args.set(flag, process.argv[++i]);
  } else args.set(flag, "true");
}

const apiKey = process.env.ZELNUM_API_KEY;
const identifier = args.get("identifier");
const productId = Number(args.get("product"));
const country = args.get("country");
const series = args.get("series") ?? "phone";
const execute = args.get("execute") === "true";
const idempotencyKey = args.get("idempotency-key");

if (!apiKey) throw new Error("set ZELNUM_API_KEY");
if (!identifier) throw new Error("pass --identifier");
if (!Number.isInteger(productId) || productId <= 0) throw new Error("pass --product <id>");
if (execute && !idempotencyKey) {
  throw new Error("--execute is billable: pass --idempotency-key <saved-key>");
}

const client = new Zelnum(apiKey);
const options = { series, country: country ?? null };

try {
  const { quote } = await client.quoteRealtime(identifier, [productId], options);
  console.log(`quoted ${quote.total} ${quote.currency}`);

  if (!execute) {
    console.log("dry run: pass --execute to run the billable check");
    process.exit(0);
  }

  const result = await client.checkRealtime(identifier, [productId], {
    ...options,
    idempotencyKey,
    quoteToken: quote.quote_token,
    quotedTotal: quote.total,
  });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  if (error instanceof ZelnumError) {
    console.error(JSON.stringify(error.toJSON(), null, 2));
    process.exit(1);
  }
  throw error;
}
