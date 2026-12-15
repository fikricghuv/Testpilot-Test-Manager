import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatApiError, getUserErrorMessage, sanitizeUserErrorMessage } from "../lib/api/client";

describe("error masking & contextual messages", () => {
  it("maps backend snake_case auth codes to contextual user messages", () => {
    assert.equal(
      formatApiError(401, { error: "invalid_email_or_password" }),
      "Incorrect email or password. Please check your credentials and try again."
    );
    assert.equal(
      formatApiError(401, { error: "invalid_or_expired_otp" }),
      "That verification code is invalid or has expired. Please request a new one."
    );
    assert.equal(
      formatApiError(429, { error: "otp_rate_limited" }),
      "Too many verification attempts. Please wait a moment before requesting another code."
    );
  });

  it("masks unmapped snake_case error codes and bare HTTP status strings", () => {
    assert.equal(
      sanitizeUserErrorMessage("some_internal_machine_code", 500),
      "Something went wrong on our end. Please try again."
    );
    assert.equal(
      sanitizeUserErrorMessage("502", 502),
      "Something went wrong on our end. Please try again."
    );
  });

  it("masks raw network, env, HTML proxy, and JSON parse errors", () => {
    assert.equal(
      getUserErrorMessage(new Error("Failed to fetch (api.example.com)")),
      "Unable to connect to the server. Please check your internet connection and try again."
    );
    assert.equal(
      getUserErrorMessage(new Error("Confirm NEXT_PUBLIC_API_URL and CORS_ALLOWED_ORIGINS")),
      "Something went wrong. Please try again."
    );
    assert.equal(
      getUserErrorMessage(new Error("<!DOCTYPE html><html>502 Bad Gateway</html>")),
      "Something went wrong. Please try again."
    );
    assert.equal(
      getUserErrorMessage(new SyntaxError("Unexpected token '<', \"<!DOCTYPE \" is not valid JSON")),
      "Something went wrong. Please try again."
    );
  });

  it("preserves clean user-facing messages", () => {
    assert.equal(
      formatApiError(400, { error: "Test case title is required." }),
      "Test case title is required."
    );
  });
});
