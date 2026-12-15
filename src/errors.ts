/**
 * Zelnum error types.
 *
 * Every API and network failure derives from {@link ZelnumError}. Invalid local
 * arguments throw `TypeError` / `RangeError`; file operations can throw the usual
 * `node:fs` errors. Subclasses mirror the HTTP status codes documented at
 * https://docs.zelnum.com
 */

export interface ZelnumErrorOptions {
  /** HTTP status code, when the failure came from a response. */
  status?: number;
  /** Machine-readable `code` from the API error body, when present. */
  code?: string;
  /** Validation details from the API error body, when present. */
  errors?: unknown;
  /** Raw decoded error body, for logging. */
  body?: unknown;
}

export type ZelnumErrorConstructor = new (
  message: string,
  options?: ZelnumErrorOptions,
) => ZelnumError;

/** Base class for all Zelnum SDK errors. */
export class ZelnumError extends Error {
  /** HTTP status code, when the failure came from a response. */
  readonly status: number | undefined;
  /** Machine-readable `code` from the API error body, when present. */
  readonly code: string | undefined;
  /** Validation details from the API error body, when present. */
  readonly errors: unknown;
  /** Raw decoded error body, for logging. */
  readonly body: unknown;
  /**
   * Value of the `Retry-After` response header on a 429, if the API sent one.
   * It can be a number of seconds or an HTTP date string.
   */
  retryAfter: string | null = null;

  constructor(message: string, options: ZelnumErrorOptions = {}) {
    super(message);
    // Keep `instanceof` working when the output is transpiled down.
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = new.target.name;
    this.status = options.status;
    this.code = options.code;
    this.errors = options.errors;
    this.body = options.body;
  }

  /** Stable, log-friendly view of the error. */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      message: this.message,
      status: this.status,
      code: this.code,
      errors: this.errors,
      retryAfter: this.retryAfter,
    };
  }
}

/** The request could not reach the API (connection failure or timeout). */
export class NetworkError extends ZelnumError {}

/** The API returned an unexpected redirect or a non-object JSON response. */
export class ProtocolError extends ZelnumError {}

/** HTTP 401 - the API key is missing, malformed or revoked. */
export class AuthenticationError extends ZelnumError {}

/** HTTP 402 - the account balance cannot cover this request. */
export class InsufficientBalanceError extends ZelnumError {}

/** HTTP 400/422 - the request was rejected by input validation. */
export class ValidationError extends ZelnumError {}

/** HTTP 404 - the task or resource does not exist. */
export class NotFoundError extends ZelnumError {}

/** HTTP 409 - idempotency conflict or the request is still in flight. */
export class ConflictError extends ZelnumError {}

/** HTTP 429 - too many requests; retry after the advertised window. */
export class RateLimitError extends ZelnumError {}

/** The result is not ready; check task status before polling again. */
export class ResultNotReadyError extends ZelnumError {}

/** The result is unavailable; waiting alone may not resolve the failure. */
export class ResultUnavailableError extends ZelnumError {}

/** The result file has expired; polling will not restore it. */
export class ResultExpiredError extends ResultUnavailableError {}

/** HTTP 5xx - the API or an upstream detection route failed. */
export class ServerError extends ZelnumError {}

const STATUS_MAP: Readonly<Record<number, ZelnumErrorConstructor>> = {
  400: ValidationError,
  401: AuthenticationError,
  402: InsufficientBalanceError,
  404: NotFoundError,
  409: ConflictError,
  422: ValidationError,
  429: RateLimitError,
};

const RESULT_CODE_MAP: Readonly<Record<string, ZelnumErrorConstructor>> = {
  result_not_ready: ResultNotReadyError,
  result_expired: ResultExpiredError,
};

/** Current TaskController responses contain only a message, no `code`. */
const RESULT_MESSAGE_MAP: Readonly<Record<string, ZelnumErrorConstructor>> = {
  "Task is not yet completed.": ResultNotReadyError,
  "Result file has not been generated.": ResultNotReadyError,
  "Result file has expired.": ResultExpiredError,
};

function pickString(value: unknown, key: string): string | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "string" ? candidate : undefined;
}

function pickErrors(value: unknown): unknown {
  if (value === null || typeof value !== "object") return undefined;
  return (value as Record<string, unknown>)["errors"];
}

/**
 * Map an HTTP status + decoded JSON body to the matching error type.
 *
 * A 422 on a task-result endpoint is split further: known `code` values and the
 * error messages the API currently returns map to {@link ResultNotReadyError} /
 * {@link ResultExpiredError}, and anything else becomes
 * {@link ResultUnavailableError}. Not every 422 is retryable.
 */
export function errorForStatus(
  status: number,
  body: unknown,
  options: { resultNotReady?: boolean } = {},
): ZelnumError {
  const code = pickString(body, "code");
  const message = pickString(body, "message");
  const errors = pickErrors(body);

  let ErrorClass: ZelnumErrorConstructor | undefined;

  if (options.resultNotReady === true && status === 422) {
    // Prefer a structured code when present, including unknown codes.
    ErrorClass =
      code !== undefined
        ? (RESULT_CODE_MAP[code] ?? ResultUnavailableError)
        : message !== undefined
          ? (RESULT_MESSAGE_MAP[message] ?? ResultUnavailableError)
          : ResultUnavailableError;
  } else {
    ErrorClass = STATUS_MAP[status];
  }

  if (ErrorClass === undefined) {
    ErrorClass = status >= 500 ? ServerError : ZelnumError;
  }

  return new ErrorClass(message ?? `Zelnum API returned HTTP ${status}`, {
    status,
    code,
    errors,
    body,
  });
}
