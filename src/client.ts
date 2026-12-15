import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { basename } from "node:path";

import { NetworkError, ProtocolError, errorForStatus } from "./errors.js";
import type { ZelnumError } from "./errors.js";
import { VERSION } from "./version.js";

/** Default API base URL. */
export const DEFAULT_BASE_URL = "https://api.zelnum.com/api/v1";

/** Detection families accepted by the realtime endpoints. */
export const SERIES = ["phone", "email"] as const;

/** Detection family accepted by the realtime endpoints. */
export type Series = (typeof SERIES)[number];

/** A decoded JSON object, as returned by every JSON endpoint. */
export type JsonObject = Record<string, unknown>;

/** Minimal `fetch` signature, so a custom transport can be injected. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ZelnumOptions {
  /** Override the API base URL. Defaults to `https://api.zelnum.com/api/v1`. */
  baseUrl?: string;
  /** Request timeout in milliseconds. Defaults to `30000`. */
  timeout?: number;
  /** Custom `fetch` implementation. Defaults to the global `fetch`. */
  fetch?: FetchLike;
}

export interface RealtimeQuoteOptions {
  /** Detection family; defaults to `"phone"`. */
  series?: Series;
  /** ISO 3166-1 alpha-2 country code (for example `"US"`). Phone series only. */
  country?: string | null;
}

export interface RealtimeCheckOptions extends RealtimeQuoteOptions {
  /**
   * Client-generated idempotency key. When omitted the SDK generates a UUID.
   * Reuse a saved key to retry safely; use a different key for a different
   * logical request.
   */
  idempotencyKey?: string;
  /** Quote token returned by `quoteRealtime`. Must be sent with `quotedTotal`. */
  quoteToken?: string;
  /** Quoted total returned by `quoteRealtime`. Must be sent with `quoteToken`. */
  quotedTotal?: string | number;
}

export interface BulkQuoteOptions {
  /** ISO 3166-1 alpha-2 country code. Phone products only; omit for email. */
  country?: string | null;
}

export interface BulkSubmitOptions extends BulkQuoteOptions {
  /** Client-generated idempotency key. When omitted the SDK generates a UUID. */
  idempotencyKey?: string;
  /** Quote token returned by `quoteBulk`. Must be sent with `quotedTotal`. */
  quoteToken?: string;
  /** Quoted total returned by `quoteBulk`. Must be sent with `quoteToken`. */
  quotedTotal?: string | number;
}

export interface BulkFileSubmitOptions extends BulkQuoteOptions {
  /** Client-generated idempotency key. When omitted the SDK generates a UUID. */
  idempotencyKey?: string;
}

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const IDEMPOTENCY_KEY_RULE =
  "idempotencyKey must be 1-128 letters, digits, '.', '_', ':', or '-'";
const MAX_REALTIME_PRODUCT_IDS = 10;
const MAX_BULK_QUOTE_IDENTIFIERS = 10_000;

/**
 * Client for the Zelnum detection API.
 *
 * ```js
 * import { Zelnum } from "zelnum";
 *
 * const client = new Zelnum(process.env.ZELNUM_API_KEY);
 * const products = await client.listProducts();
 * ```
 */
export class Zelnum {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #timeout: number;
  readonly #fetch: FetchLike;

  constructor(apiKey: string, options: ZelnumOptions = {}) {
    if (typeof apiKey !== "string" || apiKey.length === 0) {
      throw new TypeError("apiKey must be a nonempty string");
    }
    const { baseUrl = DEFAULT_BASE_URL, timeout = 30_000, fetch: customFetch } = options;
    if (typeof baseUrl !== "string" || baseUrl.length === 0) {
      throw new TypeError("baseUrl must be a nonempty string");
    }
    if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0) {
      throw new TypeError("timeout must be a positive number of milliseconds");
    }
    this.#apiKey = apiKey;
    this.#baseUrl = baseUrl.replace(/\/+$/, "");
    this.#timeout = timeout;
    this.#fetch = customFetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  /** The SDK version this client was built from. */
  get version(): string {
    return VERSION;
  }

  // ---------------------------------------------------------------- common

  /** List active products. Returns `{ data: Product[] }`. */
  async listProducts(): Promise<JsonObject> {
    return this.#request("GET", "/products");
  }

  /** Get the current account balance (for example `{ balance: "5.230000" }`). */
  async getBalance(): Promise<JsonObject> {
    return this.#request("GET", "/balance");
  }

  /** Get the account's latest API key metadata (not its secret). */
  async getApiKey(): Promise<JsonObject> {
    return this.#request("GET", "/api-key");
  }

  // -------------------------------------------------------------- realtime

  /** Get a price quote for a realtime check without executing it. */
  async quoteRealtime(
    identifier: string,
    productIds: readonly number[],
    options: RealtimeQuoteOptions = {},
  ): Promise<JsonObject> {
    const { series = "phone", country = null } = options;
    validateSeries(series);
    validateProductIds(productIds);
    return this.#request("POST", `/realtime/quote/${series}`, {
      jsonBody: { identifier, country, product_ids: [...productIds] },
    });
  }

  /**
   * Check one identifier against up to 10 realtime products.
   *
   * The API requires an `Idempotency-Key`; when `idempotencyKey` is omitted the
   * SDK generates a fresh UUID. Pass a stable key to make retries safe.
   */
  async checkRealtime(
    identifier: string,
    productIds: readonly number[],
    options: RealtimeCheckOptions = {},
  ): Promise<JsonObject> {
    const { series = "phone", country = null } = options;
    validateSeries(series);
    validateProductIds(productIds);
    return this.#request("POST", `/realtime/check/${series}`, {
      jsonBody: { identifier, country, product_ids: [...productIds] },
      idempotencyKey: options.idempotencyKey ?? randomUUID(),
      quoteToken: options.quoteToken,
      quotedTotal: options.quotedTotal,
    });
  }

  // ------------------------------------------------------------------ bulk

  /** Quote up to 10,000 phone/email identifiers without submitting them. */
  async quoteBulk(
    product: string,
    phones: readonly string[],
    options: BulkQuoteOptions = {},
  ): Promise<JsonObject> {
    const { country = null } = options;
    validateIdentifiers(phones);
    if (phones.length > MAX_BULK_QUOTE_IDENTIFIERS) {
      throw new RangeError(
        `bulk quotes accept at most ${MAX_BULK_QUOTE_IDENTIFIERS.toLocaleString("en-US")} identifiers`,
      );
    }
    return this.#request("POST", "/quotes/bulk", {
      jsonBody: { product, phones: [...phones], country },
    });
  }

  /**
   * Submit a bulk detection task for phone numbers or email addresses.
   *
   * Phone products require `country` (ISO 3166-1 alpha-2, for example `"BR"`).
   * Email products must omit it. Returns `{ task_id, ... }`.
   */
  async createBulkTask(
    product: string,
    phones: readonly string[],
    options: BulkSubmitOptions = {},
  ): Promise<JsonObject> {
    const { country = null } = options;
    validateIdentifiers(phones);
    return this.#request("POST", "/detect", {
      jsonBody: { product, phones: [...phones], country },
      idempotencyKey: options.idempotencyKey ?? randomUUID(),
      quoteToken: options.quoteToken,
      quotedTotal: options.quotedTotal,
    });
  }

  /**
   * Submit a bulk detection task from a file (one identifier per line).
   *
   * Uploads are billable and do not support the quote-token parameters.
   */
  async createBulkTaskFromFile(
    product: string,
    filePath: string,
    options: BulkFileSubmitOptions = {},
  ): Promise<JsonObject> {
    const { country = null } = options;
    if (typeof product !== "string" || product.length === 0) {
      throw new TypeError("product must be a nonempty string");
    }
    if (typeof filePath !== "string" || filePath.length === 0) {
      throw new TypeError("filePath must be a nonempty string");
    }
    const blob = await openAsBlob(filePath);
    const form = new FormData();
    form.append("product", product);
    if (country !== null) form.append("country", country);
    form.append("file", blob, basename(filePath));
    return this.#request("POST", "/detect/file", {
      formData: form,
      idempotencyKey: options.idempotencyKey ?? randomUUID(),
    });
  }

  /** Get progress and counters for a bulk task. */
  async getTaskStatus(taskId: string): Promise<JsonObject> {
    return this.#request("GET", `/tasks/${encodeURIComponent(taskId)}`);
  }

  /**
   * Get result metadata (including a download URL) for a finished task.
   *
   * Throws {@link ResultNotReadyError} when the API reports a pending result,
   * {@link ResultExpiredError} for an expired file, or
   * {@link ResultUnavailableError} for other result-unavailable responses.
   * Check task status before polling again: failed tasks cannot complete.
   */
  async getTaskResult(taskId: string): Promise<JsonObject> {
    return this.#request("GET", `/tasks/${encodeURIComponent(taskId)}/result`, {
      resultEndpoint: true,
    });
  }

  /** Download the finished task result (a ZIP archive or CSV) as bytes. */
  async downloadTaskResult(taskId: string): Promise<Uint8Array> {
    const response = await this.#send(
      "GET",
      `/tasks/${encodeURIComponent(taskId)}/download`,
      {},
    );
    return new Uint8Array(await response.arrayBuffer());
  }

  // ------------------------------------------------------------- internals

  async #request(
    method: "GET" | "POST",
    path: string,
    options: {
      jsonBody?: Record<string, unknown>;
      formData?: FormData;
      idempotencyKey?: string;
      quoteToken?: string;
      quotedTotal?: string | number;
      resultEndpoint?: boolean;
    } = {},
  ): Promise<JsonObject> {
    const response = await this.#send(method, path, options);
    return await decodeJsonObject(response);
  }

  async #send(
    method: "GET" | "POST",
    path: string,
    options: {
      jsonBody?: Record<string, unknown>;
      formData?: FormData;
      idempotencyKey?: string;
      quoteToken?: string;
      quotedTotal?: string | number;
      resultEndpoint?: boolean;
    },
  ): Promise<Response> {
    const headers: Record<string, string> = {
      "X-API-Key": this.#apiKey,
      Accept: "application/json",
      "User-Agent": `zelnum-node/${VERSION}`,
    };

    const { idempotencyKey, quoteToken, quotedTotal } = options;
    if (idempotencyKey !== undefined) {
      if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
        throw new TypeError(IDEMPOTENCY_KEY_RULE);
      }
      headers["Idempotency-Key"] = idempotencyKey;
    }
    if ((quoteToken === undefined) !== (quotedTotal === undefined)) {
      throw new TypeError("quoteToken and quotedTotal must be supplied together");
    }
    if (quoteToken !== undefined) headers["X-ZelNum-Quote"] = quoteToken;
    if (quoteToken !== undefined && quotedTotal !== undefined) {
      headers["X-ZelNum-Quote-Amount"] = String(quotedTotal);
    }

    const init: RequestInit = {
      method,
      headers,
      // Never forward credentials to a redirect destination.
      redirect: "manual",
      signal: AbortSignal.timeout(this.#timeout),
    };

    if (options.formData !== undefined) {
      init.body = options.formData;
    } else if (options.jsonBody !== undefined) {
      const body: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(options.jsonBody)) {
        if (value !== null && value !== undefined) body[key] = value;
      }
      init.body = JSON.stringify(body);
      headers["Content-Type"] = "application/json";
    }

    const url = this.#baseUrl + path;
    let response: Response;
    try {
      response = await this.#fetch(url, init);
    } catch (error) {
      if (isTimeout(error)) {
        throw new NetworkError(
          `Zelnum API request timed out after ${this.#timeout}ms`,
        );
      }
      throw new NetworkError(`Zelnum API request failed: ${describe(error)}`);
    }

    if (isRedirect(response)) {
      throw new ProtocolError("Unexpected API redirect", {
        status: response.status > 0 ? response.status : undefined,
      });
    }
    if (response.status >= 400) {
      const body = await readErrorBody(response);
      const failure: ZelnumError = errorForStatus(response.status, body, {
        resultNotReady: options.resultEndpoint === true,
      });
      failure.retryAfter = response.headers.get("retry-after");
      throw failure;
    }
    return response;
  }
}

function isTimeout(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isRedirect(response: Response): boolean {
  if (response.type === "opaqueredirect") return true;
  return response.status >= 300 && response.status < 400;
}

async function readErrorBody(response: Response): Promise<unknown> {
  const text = await safeText(response);
  if (text.length === 0) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text.slice(0, 1000) };
  }
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

async function decodeJsonObject(response: Response): Promise<JsonObject> {
  const text = await safeText(response);
  if (text.length === 0) {
    throw new ProtocolError("Expected a JSON object from the API", {
      status: response.status,
    });
  }
  let body: unknown;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    throw new ProtocolError("Expected a JSON object from the API", {
      status: response.status,
    });
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new ProtocolError("Expected a JSON object from the API", {
      status: response.status,
    });
  }
  return body as JsonObject;
}

function validateSeries(series: string): asserts series is Series {
  if (!(SERIES as readonly string[]).includes(series)) {
    throw new TypeError(`series must be one of ${SERIES.join(", ")}, got ${JSON.stringify(series)}`);
  }
}

function validateProductIds(productIds: readonly number[]): void {
  if (!Array.isArray(productIds)) {
    throw new TypeError("productIds must be an array of 1-10 product IDs");
  }
  if (productIds.length < 1 || productIds.length > MAX_REALTIME_PRODUCT_IDS) {
    throw new TypeError(
      `productIds must contain 1-${MAX_REALTIME_PRODUCT_IDS} product IDs`,
    );
  }
  if (productIds.some((value) => !Number.isInteger(value) || value <= 0)) {
    throw new TypeError("productIds must be positive integers");
  }
  if (new Set(productIds).size !== productIds.length) {
    throw new TypeError("productIds must be unique");
  }
}

function validateIdentifiers(identifiers: readonly string[]): void {
  if (typeof identifiers === "string" || !Array.isArray(identifiers) || identifiers.length === 0) {
    throw new TypeError("phones must be a nonempty array of phone/email identifiers");
  }
  if (identifiers.some((value) => typeof value !== "string" || value.trim().length === 0)) {
    throw new TypeError("each phone/email identifier must be a nonempty string");
  }
}
