/**
 * Official Node.js SDK for the Zelnum phone & email verification API.
 *
 * Zelnum — https://zelnum.com — tells you whether a phone number or email
 * address is registered on messaging platforms and services, synchronously in
 * realtime or as an asynchronous bulk task for large lists.
 *
 * - Official website: https://zelnum.com
 * - Full API reference: https://docs.zelnum.com
 */

export { Zelnum, DEFAULT_BASE_URL, SERIES } from "./client.js";
export type {
  BulkFileSubmitOptions,
  BulkQuoteOptions,
  BulkSubmitOptions,
  FetchLike,
  JsonObject,
  RealtimeCheckOptions,
  RealtimeQuoteOptions,
  Series,
  ZelnumOptions,
} from "./client.js";

export {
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
  ZelnumError,
  errorForStatus,
} from "./errors.js";
export type { ZelnumErrorConstructor, ZelnumErrorOptions } from "./errors.js";

export { VERSION } from "./version.js";
