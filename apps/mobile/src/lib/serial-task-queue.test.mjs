import test from "node:test";
import assert from "node:assert/strict";
import { createSerialTaskQueue } from "./serial-task-queue.ts";

test("serial task queue prevents overlapping reminder reconciliation", async () => {
  const run = createSerialTaskQueue();
  const events = [];
  let releaseFirst;
  const first = run(async () => {
    events.push("first-start");
    await new Promise((resolve) => { releaseFirst = resolve; });
    events.push("first-end");
  });
  const second = run(async () => { events.push("second"); });

  await Promise.resolve();
  assert.deepEqual(events, ["first-start"]);
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(events, ["first-start", "first-end", "second"]);
});

test("a rejected queued task does not block later notification work", async () => {
  const run = createSerialTaskQueue();
  await assert.rejects(run(async () => { throw new Error("expected failure"); }), /expected failure/);
  assert.equal(await run(async () => "next task"), "next task");
});
