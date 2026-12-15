import assert from "node:assert/strict";
import test from "node:test";

import * as sdk from "../dist/index.js";

const {
  AuthenticationError,
  DEFAULT_BASE_URL,
  InsufficientBalanceError,
  NetworkError,
  NotFoundError,
  ProtocolError,
  RateLimitError,
  ResultExpiredError,
  ResultNotReadyError,
  ResultUnavailableError,
  SERIES,
  ServerError,
  ValidationError,
  VERSION,
  Zelnum,
  ZelnumError,
  ConflictError,
  errorForStatus,
} = sdk;

test("every documented symbol is exported", () => {
  const expected = [
    "Zelnum",
    "ZelnumError",
    "NetworkError",
    "ProtocolError",
    "AuthenticationError",
    "InsufficientBalanceError",
    "ValidationError",
    "NotFoundError",
    "ConflictError",
    "RateLimitError",
    "ResultNotReadyError",
    "ResultUnavailableError",
    "ResultExpiredError",
    "ServerError",
    "errorForStatus",
    "VERSION",
    "DEFAULT_BASE_URL",
    "SERIES",
  ];
  const missing = expected.filter((name) => sdk[name] === undefined);
  assert.deepEqual(missing, [], `missing exports: ${missing.join(", ")}`);
});

test("constants carry the documented values", () => {
  assert.equal(VERSION, "0.1.1");
  assert.equal(DEFAULT_BASE_URL, "https://api.zelnum.com/api/v1");
  assert.deepEqual([...SERIES], ["phone", "email"]);
});

test("every error class extends ZelnumError and sets its own name", () => {
  const classes = [
    NetworkError,
    ProtocolError,
    AuthenticationError,
    InsufficientBalanceError,
    ValidationError,
    NotFoundError,
    ConflictError,
    RateLimitError,
    ResultNotReadyError,
    ResultUnavailableError,
    ResultExpiredError,
    ServerError,
  ];
  for (const ErrorClass of classes) {
    const error = new ErrorClass("boom", { status: 401, code: "x" });
    assert.ok(error instanceof ZelnumError, `${ErrorClass.name} must extend ZelnumError`);
    assert.ok(error instanceof Error);
    assert.equal(error.name, ErrorClass.name);
    assert.equal(error.message, "boom");
    assert.equal(error.status, 401);
    assert.equal(error.code, "x");
    assert.equal(error.retryAfter, null);
  }
});

test("ResultExpiredError derives from ResultUnavailableError, not ResultNotReadyError", () => {
  assert.ok(new ResultExpiredError("x") instanceof ResultUnavailableError);
  assert.ok(!(new ResultExpiredError("x") instanceof ResultNotReadyError));
});

test("toJSON exposes the diagnostic fields", () => {
  const error = new ValidationError("bad input", {
    status: 422,
    code: "validation_error",
    errors: { identifier: ["required"] },
    body: { code: "validation_error" },
  });
  error.retryAfter = "12";
  const json = error.toJSON();
  assert.equal(json.name, "ValidationError");
  assert.equal(json.status, 422);
  assert.equal(json.code, "validation_error");
  assert.deepEqual(json.errors, { identifier: ["required"] });
  assert.equal(json.retryAfter, "12");
});

test("errorForStatus keeps the API message and tolerates odd bodies", () => {
  const fromBody = errorForStatus(400, { message: "identifier is required" });
  assert.equal(fromBody.message, "identifier is required");

  const noMessage = errorForStatus(404, "not an object");
  assert.ok(noMessage instanceof NotFoundError);
  assert.equal(noMessage.message, "Zelnum API returned HTTP 404");
  assert.equal(noMessage.body, "not an object");

  const nullBody = errorForStatus(500, null);
  assert.ok(nullBody instanceof ServerError);
  assert.equal(nullBody.message, "Zelnum API returned HTTP 500");
});

test("errorForStatus only treats result endpoints as retryable", () => {
  const structured = errorForStatus(422, { code: "result_not_ready" }, { resultNotReady: true });
  assert.ok(structured instanceof ResultNotReadyError);

  const byMessage = errorForStatus(
    422,
    { message: "Result file has expired." },
    { resultNotReady: true },
  );
  assert.ok(byMessage instanceof ResultExpiredError);

  const unknown = errorForStatus(
    422,
    { message: "Result endpoint exploded." },
    { resultNotReady: true },
  );
  assert.ok(unknown instanceof ResultUnavailableError);

  const notResultEndpoint = errorForStatus(
    422,
    { message: "Result file has expired." },
    { resultNotReady: false },
  );
  assert.ok(notResultEndpoint instanceof ValidationError);
});
