#!/usr/bin/env node
/**
 * Bulk detection example: quote a list, submit it, poll, then download.
 *
 * Quoting and polling are free. Submission is billable, so it only runs with
 * --execute, and it needs an idempotency key. A polling timeout does NOT cancel
 * the task: the printed task ID can be resumed with --resume.
 *
 *   node examples/bulk.mjs identifiers.txt --product whatsapp-bulk --country BR
 *   node examples/bulk.mjs identifiers.txt --product whatsapp-bulk --country BR \
 *     --execute --idempotency-key my-saved-key --output result.zip
 *   node examples/bulk.mjs --resume 1234567890 --output result.zip
 */

import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";

import { ResultNotReadyError, Zelnum, ZelnumError } from "../dist/index.js";

const args = new Map();
const positional = [];
for (let i = 2; i < process.argv.length; i += 1) {
  const token = process.argv[i];
  if (!token.startsWith("--")) {
    positional.push(token);
    continue;
  }
  const [flag, inline] = token.slice(2).split("=", 2);
  if (inline !== undefined) args.set(flag, inline);
  else if (process.argv[i + 1] !== undefined && !process.argv[i + 1].startsWith("--")) {
    args.set(flag, process.argv[++i]);
  } else args.set(flag, "true");
}

const apiKey = process.env.ZELNUM_API_KEY;
const product = args.get("product");
const country = args.get("country") ?? null;
const file = positional[0];
const execute = args.get("execute") === "true";
const idempotencyKey = args.get("idempotency-key");
const output = args.get("output");
const resume = args.get("resume");

if (!apiKey) throw new Error("set ZELNUM_API_KEY");
if (!resume && !product) throw new Error("pass --product <slug>");
if (!resume && !file) throw new Error("pass a path to a one-identifier-per-line file");
if (execute && !idempotencyKey) {
  throw new Error("--execute is billable: pass --idempotency-key <saved-key>");
}

const client = new Zelnum(apiKey);

const POLL_INTERVAL_MS = 5_000;
const POLL_DEADLINE_MS = 5 * 60_000;

async function pollUntilReady(taskId) {
  const startedAt = Date.now();
  for (;;) {
    const status = await client.getTaskStatus(taskId);
    console.log(`status: ${status.status ?? "unknown"}`);
    if (status.status && status.status !== "processing" && status.status !== "pending") {
      return status;
    }
    if (Date.now() - startedAt > POLL_DEADLINE_MS) {
      console.warn(
        `still processing after ${POLL_DEADLINE_MS / 1000}s. The task was NOT cancelled — ` +
          `resume later with: node examples/bulk.mjs --resume ${taskId}`,
      );
      return null;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

try {
  let taskId = resume;

  if (taskId === undefined) {
    const identifiers = (await readFile(file, "utf8"))
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    console.log(`${identifiers.length} identifiers`);

    const { quote } = await client.quoteBulk(product, identifiers, { country });
    console.log(`quoted ${quote.total} ${quote.currency}`);

    if (!execute) {
      console.log("dry run: pass --execute (plus --idempotency-key) to submit");
      process.exit(0);
    }

    const task = await client.createBulkTask(product, identifiers, {
      country,
      idempotencyKey,
      quoteToken: quote.quote_token,
      quotedTotal: quote.total,
    });
    taskId = task.task_id;
    console.log(`task id: ${taskId} (save this to resume)`);
  }

  const status = await pollUntilReady(taskId);
  if (status === null) process.exit(0);

  try {
    const meta = await client.getTaskResult(taskId);
    console.log("result metadata:", JSON.stringify(meta, null, 2));
  } catch (error) {
    if (error instanceof ResultNotReadyError) {
      console.warn("result is not ready yet; check task status before polling again");
      process.exit(0);
    }
    throw error;
  }

  const bytes = await client.downloadTaskResult(taskId);
  if (output) {
    await writeFile(output, bytes);
    console.log(`wrote ${bytes.length} bytes to ${output}`);
  } else {
    console.log(`downloaded ${bytes.length} bytes (pass --output <path> to save)`);
  }
} catch (error) {
  if (error instanceof ZelnumError) {
    console.error(JSON.stringify(error.toJSON(), null, 2));
    process.exit(1);
  }
  throw error;
}
