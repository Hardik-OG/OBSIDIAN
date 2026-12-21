import test from "node:test";
import assert from "node:assert/strict";
import { ApiError, fetchJson } from "./http.ts";
import { createSubmissionGate, runWithSubmissionState } from "./submission-gate.ts";

test("returns a valid successful JSON response", async () => {
  const result = await fetchJson("https://api.obsidian.test/login", {}, 100, async () =>
    new Response(JSON.stringify({ user: { id: "user-1" } }), { status: 200 }));
  assert.deepEqual(result, { user: { id: "user-1" } });
});

test("preserves a safe API error for an incorrect password", async () => {
  await assert.rejects(
    fetchJson("https://api.obsidian.test/login", {}, 100, async () =>
      new Response(JSON.stringify({ error: "Invalid email or password" }), { status: 401 })),
    (error) => error instanceof ApiError && error.status === 401 && error.message === "Invalid email or password",
  );
});

test("shows a safe message when the API cannot be reached", async () => {
  await assert.rejects(
    fetchJson("https://api.obsidian.test/login", {}, 100, async () => { throw new TypeError("socket internals"); }),
    (error) => error instanceof ApiError && error.status === 503 && /Could not reach the OBSIDIAN service/.test(error.message),
  );
});

test("aborts requests that exceed the timeout", async () => {
  const neverResponds = (_input, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  });
  await assert.rejects(
    fetchJson("https://api.obsidian.test/login", {}, 10, neverResponds),
    (error) => error instanceof ApiError && error.status === 408 && /took too long/.test(error.message),
  );
});

test("shows a generic server failure without returning internal details", async () => {
  await assert.rejects(
    fetchJson("https://api.obsidian.test/register", {}, 100, async () =>
      new Response("not-json", { status: 500 })),
    (error) => error instanceof ApiError && error.status === 500 && /temporarily unavailable/.test(error.message),
  );
});

test("rejects malformed successful API responses", async () => {
  await assert.rejects(
    fetchJson("https://api.obsidian.test/login", {}, 100, async () =>
      new Response("not-json", { status: 200 })),
    (error) => error instanceof ApiError && error.status === 502 && /unexpected response/.test(error.message),
  );
});

test("prevents overlapping auth submissions and releases the gate after failure", async () => {
  const run = createSubmissionGate();
  let calls = 0;
  let release;
  const first = run(() => new Promise((resolve) => { calls += 1; release = resolve; }));
  const duplicate = await run(async () => { calls += 1; return "duplicate"; });
  assert.equal(duplicate, undefined);
  assert.equal(calls, 1);
  release("done");
  assert.equal(await first, "done");

  await assert.rejects(run(async () => { throw new Error("expected failure"); }), /expected failure/);
  assert.equal(await run(async () => "retry"), "retry");
});

test("resets loading state when an auth request fails", async () => {
  const states = [];
  await assert.rejects(
    runWithSubmissionState((busy) => states.push(busy), async () => { throw new Error("offline"); }),
    /offline/,
  );
  assert.deepEqual(states, [true, false]);
});
