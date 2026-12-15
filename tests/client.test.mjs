import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import {
  AuthenticationError,
  ConflictError,
  InsufficientBalanceError,
  NetworkError,
  NotFoundError,
  ProtocolError,
  RateLimitError,
  ResultExpiredError,
  ResultNotReadyError,
  ResultUnavailableError,
  ServerError,
  ValidationError,
  VERSION,
  Zelnum,
  ZelnumError,
} from "../dist/index.js";

/**
 * Starts a throwaway HTTP server and runs `fn` against its base URL.
 * The handler receives the parsed request and decides the response.
 */
async function withServer(handler, fn) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      try {
        handler(req, res, body);
      } catch (error) {
        res.statusCode = 500;
        res.end(String(error));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`, server);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function json(res, status, payload, headers = {}) {
  const text = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(text);
}

test("listProducts sends the API key, user agent and accepted path", async () => {
  await withServer(
    (req, res) => {
      assert.equal(req.method, "GET");
      assert.equal(req.url, "/products");
      assert.equal(req.headers["x-api-key"], "test-key");
      assert.equal(req.headers["user-agent"], `zelnum-node/${VERSION}`);
      assert.equal(req.headers["accept"], "application/json");
      json(res, 200, { data: [{ id: 1, slug: "wa-check" }] });
    },
    async (baseUrl) => {
      const client = new Zelnum("test-key", { baseUrl });
      const result = await client.listProducts();
      assert.deepEqual(result, { data: [{ id: 1, slug: "wa-check" }] });
    },
  );
});

test("quoteRealtime puts the series in the path and drops null country", async () => {
  await withServer(
    (req, res, body) => {
      assert.equal(req.url, "/realtime/quote/email");
      const parsed = JSON.parse(body.toString("utf8"));
      assert.deepEqual(parsed, { identifier: "a@example.com", product_ids: [3] });
      assert.equal("country" in parsed, false);
      json(res, 200, { quote: { total: "0.006", currency: "USD", quote_token: "qt" } });
    },
    async (baseUrl) => {
      const client = new Zelnum("k", { baseUrl });
      const result = await client.quoteRealtime("a@example.com", [3], { series: "email" });
      assert.equal(result.quote.total, "0.006");
    },
  );
});

test("checkRealtime generates an idempotency key and sends quote headers", async () => {
  await withServer(
    (req, res) => {
      assert.equal(req.url, "/realtime/check/phone");
      assert.match(
        req.headers["idempotency-key"],
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
      assert.equal(req.headers["x-zelnum-quote"], "qt-123");
      assert.equal(req.headers["x-zelnum-quote-amount"], "0.012");
      json(res, 200, { results: [] });
    },
    async (baseUrl) => {
      const client = new Zelnum("k", { baseUrl });
      await client.checkRealtime("+14155550123", [1, 2], {
        country: "US",
        quoteToken: "qt-123",
        quotedTotal: 0.012,
      });
    },
  );
});

test("createBulkTaskFromFile uploads multipart form data", async () => {
  await withServer(
    (req, res, body) => {
      assert.equal(req.url, "/detect/file");
      assert.match(req.headers["content-type"], /^multipart\/form-data; boundary=/);
      const text = body.toString("utf8");
      assert.match(text, /name="product"/);
      assert.match(text, /whatsapp-bulk/);
      assert.match(text, /name="country"/);
      assert.match(text, /BR/);
      assert.match(text, /name="file"; filename="ids.txt"/);
      assert.match(text, /\+5511999999999/);
      assert.match(
        req.headers["idempotency-key"],
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
      json(res, 200, { task_id: "t-1" });
    },
    async (baseUrl) => {
      const { writeFile, mkdtemp } = await import("node:fs/promises");
      const { tmpdir } = await import("node:os");
      const { join } = await import("node:path");
      const dir = await mkdtemp(join(tmpdir(), "zelnum-node-"));
      const file = join(dir, "ids.txt");
      await writeFile(file, "+5511999999999\n+5511888888888\n", "utf8");

      const client = new Zelnum("k", { baseUrl });
      const task = await client.createBulkTaskFromFile("whatsapp-bulk", file, {
        country: "BR",
      });
      assert.equal(task.task_id, "t-1");
    },
  );
});

test("downloadTaskResult returns bytes", async () => {
  await withServer(
    (req, res) => {
      assert.equal(req.url, "/tasks/t-9/download");
      res.writeHead(200, { "content-type": "application/zip" });
      res.end(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    },
    async (baseUrl) => {
      const client = new Zelnum("k", { baseUrl });
      const bytes = await client.downloadTaskResult("t-9");
      assert.ok(bytes instanceof Uint8Array);
      assert.deepEqual([...bytes], [0x50, 0x4b, 0x03, 0x04]);
    },
  );
});

test("status codes map to the documented error classes", async () => {
  const cases = [
    [400, ValidationError, "invalid_request"],
    [401, AuthenticationError, "unauthorized"],
    [402, InsufficientBalanceError, "insufficient_balance"],
    [404, NotFoundError, "not_found"],
    [409, ConflictError, "idempotency_conflict"],
    [422, ValidationError, "validation_error"],
    [429, RateLimitError, "rate_limited"],
    [500, ServerError, "server_error"],
    [503, ServerError, "unavailable"],
    [418, ZelnumError, "teapot"],
  ];

  for (const [status, Expected, code] of cases) {
    await withServer(
      (req, res) => {
        const headers = status === 429 ? { "retry-after": "30" } : {};
        json(res, status, { code, message: `boom ${status}` }, headers);
      },
      async (baseUrl) => {
        const client = new Zelnum("k", { baseUrl });
        await assert.rejects(
          () => client.getBalance(),
          (error) => {
            assert.ok(error instanceof Expected, `${status} should map to ${Expected.name}`);
            assert.equal(error.status, status);
            assert.equal(error.code, code);
            assert.equal(error.message, `boom ${status}`);
            if (status === 429) assert.equal(error.retryAfter, "30");
            return true;
          },
        );
      },
    );
  }
});

test("getTaskResult splits 422 by structured code", async () => {
  const cases = [
    [{ code: "result_not_ready" }, ResultNotReadyError],
    [{ code: "result_expired" }, ResultExpiredError],
    [{ code: "something_else" }, ResultUnavailableError],
  ];
  for (const [payload, Expected] of cases) {
    await withServer(
      (req, res) => json(res, 422, payload),
      async (baseUrl) => {
        const client = new Zelnum("k", { baseUrl });
        await assert.rejects(() => client.getTaskResult("t-1"), Expected);
      },
    );
  }
});

test("getTaskResult splits 422 by message when no code is present", async () => {
  const cases = [
    ["Task is not yet completed.", ResultNotReadyError],
    ["Result file has not been generated.", ResultNotReadyError],
    ["Result file has expired.", ResultExpiredError],
    ["Something unprecedented happened.", ResultUnavailableError],
  ];
  for (const [message, Expected] of cases) {
    await withServer(
      (req, res) => json(res, 422, { message }),
      async (baseUrl) => {
        const client = new Zelnum("k", { baseUrl });
        await assert.rejects(() => client.getTaskResult("t-1"), Expected);
      },
    );
  }
});

test("a 422 on a non-result endpoint stays a ValidationError", async () => {
  await withServer(
    (req, res) => json(res, 422, { message: "Result file has expired." }),
    async (baseUrl) => {
      const client = new Zelnum("k", { baseUrl });
      await assert.rejects(() => client.getBalance(), ValidationError);
    },
  );
});

test("redirects are refused instead of followed", async () => {
  await withServer(
    (req, res) => {
      res.writeHead(302, { location: "https://evil.example/collect" });
      res.end();
    },
    async (baseUrl) => {
      const client = new Zelnum("k", { baseUrl });
      await assert.rejects(() => client.getBalance(), ProtocolError);
    },
  );
});

test("non-object and non-JSON responses raise ProtocolError", async () => {
  for (const payload of ["[1,2,3]", "\"just a string\"", "not json at all", ""]) {
    await withServer(
      (req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(payload);
      },
      async (baseUrl) => {
        const client = new Zelnum("k", { baseUrl });
        await assert.rejects(() => client.getBalance(), ProtocolError);
      },
    );
  }
});

test("a slow endpoint surfaces as NetworkError on timeout", async () => {
  await withServer(
    (req, res) => {
      setTimeout(() => json(res, 200, { ok: true }), 400);
    },
    async (baseUrl) => {
      const client = new Zelnum("k", { baseUrl, timeout: 60 });
      await assert.rejects(
        () => client.getBalance(),
        (error) => {
          assert.ok(error instanceof NetworkError);
          assert.match(error.message, /timed out after 60ms/);
          return true;
        },
      );
    },
  );
});

test("a refused connection surfaces as NetworkError", async () => {
  const client = new Zelnum("k", { baseUrl: "http://127.0.0.1:1" });
  await assert.rejects(() => client.getBalance(), NetworkError);
});

test("local argument validation happens before any request", async () => {
  const client = new Zelnum("k", { baseUrl: "http://127.0.0.1:1" });

  assert.throws(() => new Zelnum(""), TypeError);
  assert.throws(() => new Zelnum("k", { timeout: 0 }), TypeError);
  assert.throws(() => new Zelnum("k", { baseUrl: "" }), TypeError);

  await assert.rejects(() => client.quoteRealtime("+1", []), TypeError);
  await assert.rejects(() => client.quoteRealtime("+1", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), TypeError);
  await assert.rejects(() => client.quoteRealtime("+1", [1, 1]), TypeError);
  await assert.rejects(() => client.quoteRealtime("+1", [0]), TypeError);
  await assert.rejects(() => client.quoteRealtime("+1", [1.5]), TypeError);
  await assert.rejects(() => client.quoteRealtime("+1", [1], { series: "fax" }), TypeError);
  await assert.rejects(() => client.quoteBulk("p", []), TypeError);
  await assert.rejects(() => client.quoteBulk("p", ["ok", "  "]), TypeError);
  await assert.rejects(
    () => client.checkRealtime("+1", [1], { idempotencyKey: "bad key!" }),
    TypeError,
  );
  await assert.rejects(
    () => client.checkRealtime("+1", [1], { quoteToken: "qt" }),
    TypeError,
  );
  await assert.rejects(
    () => client.checkRealtime("+1", [1], { quotedTotal: 1 }),
    TypeError,
  );
});

test("bulk quotes reject lists above 10,000 identifiers", async () => {
  const client = new Zelnum("k", { baseUrl: "http://127.0.0.1:1" });
  const tooMany = Array.from({ length: 10_001 }, (_, index) => `+1${index}`);
  await assert.rejects(() => client.quoteBulk("p", tooMany), RangeError);
});
