import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSubmissionGate, submitAuthRequest } from "../src/lib/auth.ts";

const apiUrl = "https://api.example.com/";
const validPayload = {
  user: { id: "user-1", email: "person@example.com" },
  accessToken: "test-access-token",
  refreshToken: "test-refresh-token",
};

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

describe("web authentication request handling", () => {
  it("sends a successful login request and returns validated tokens and user", async () => {
    let captured;
    const result = await submitAuthRequest({
      apiUrl,
      mode: "login",
      email: "person@example.com",
      password: "safe-test-password",
      fetchImpl: async (url, init) => {
        captured = { url, init, body: JSON.parse(init.body) };
        return jsonResponse(200, validPayload);
      },
    });
    assert.equal(captured.url, "https://api.example.com/api/v1/auth/login");
    assert.equal(captured.init.method, "POST");
    assert.equal(captured.init.headers["Content-Type"], "application/json");
    assert.deepEqual(captured.body, { email: "person@example.com", password: "safe-test-password" });
    assert.equal(result.user.id, "user-1");
    assert.equal(result.accessToken, "test-access-token");
  });

  it("sends registration fields and surfaces an incorrect-password response", async () => {
    let registrationBody;
    const registered = await submitAuthRequest({
      apiUrl,
      mode: "register",
      email: "new@example.com",
      password: "safe-test-password",
      displayName: "New user",
      goal: "STRENGTH",
      fetchImpl: async (_url, init) => {
        registrationBody = JSON.parse(init.body);
        return jsonResponse(201, validPayload);
      },
    });
    assert.deepEqual(registrationBody, {
      email: "new@example.com",
      password: "safe-test-password",
      displayName: "New user",
      goal: "STRENGTH",
    });
    assert.equal(registered.user.email, "person@example.com");

    await assert.rejects(submitAuthRequest({
      apiUrl,
      mode: "login",
      email: "person@example.com",
      password: "wrong",
      fetchImpl: async () => jsonResponse(401, { error: "Invalid email or password" }),
    }), /Invalid email or password/);
  });

  it("shows a clear error when the API cannot be reached", async () => {
    await assert.rejects(submitAuthRequest({
      apiUrl,
      mode: "login",
      email: "person@example.com",
      password: "test",
      fetchImpl: async () => { throw new TypeError("Failed to fetch"); },
    }), /Unable to reach the OBSIDIAN API/);
  });

  it("aborts a request that exceeds the timeout", async () => {
    await assert.rejects(submitAuthRequest({
      apiUrl,
      mode: "login",
      email: "person@example.com",
      password: "test",
      timeoutMs: 10,
      fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      }),
    }), /request timed out/i);
  });

  it("surfaces a safe database/server error without credentials or internal detail", async () => {
    await assert.rejects(submitAuthRequest({
      apiUrl,
      mode: "login",
      email: "person@example.com",
      password: "test",
      fetchImpl: async () => jsonResponse(500, { error: "Internal server error" }),
    }), /Internal server error/);
  });

  it("rejects malformed successful API responses", async () => {
    await assert.rejects(submitAuthRequest({
      apiUrl,
      mode: "login",
      email: "person@example.com",
      password: "test",
      fetchImpl: async () => jsonResponse(200, { user: { id: "user-1" }, accessToken: "only-one-token" }),
    }), /invalid authentication response/i);
  });

  it("rejects duplicate submissions until the active request completes", () => {
    const gate = createSubmissionGate();
    assert.equal(gate.enter(), true);
    assert.equal(gate.enter(), false);
    gate.leave();
    assert.equal(gate.enter(), true);
  });
});
