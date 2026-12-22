import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeBackoffMs,
  flushQueueItems,
  isRetryableSyncStatus,
  parseQueuedWorkouts,
} from "./workout-sync-core.ts";

const samplePayload = {
  planId: "plan-1",
  title: "Push A",
  startedAt: "2026-12-22T10:00:00.000Z",
  finishedAt: "2026-12-22T10:45:00.000Z",
  exercises: [
    {
      exerciseSlug: "bench-press",
      order: 0,
      sets: [{ setNumber: 1, reps: 8, weightKg: 80, completed: true }],
    },
  ],
};

describe("mobile offline workout sync queue", () => {
  it("computes exponential backoff capped at 5 minutes", () => {
    assert.equal(computeBackoffMs(1), 2_000);
    assert.equal(computeBackoffMs(2), 4_000);
    assert.equal(computeBackoffMs(3), 8_000);
    assert.equal(computeBackoffMs(10), 300_000);
  });

  it("deduplicates and filters malformed persisted queue entries", () => {
    const parsed = parseQueuedWorkouts([
      { requestKey: "workout-1234567890abcdef", payload: samplePayload, queuedAt: "2026-12-22T10:45:00.000Z", attempts: 1, nextRetryAt: 0 },
      { requestKey: "workout-1234567890abcdef", payload: samplePayload, queuedAt: "2026-12-22T10:45:00.000Z", attempts: 2, nextRetryAt: 0 },
      { requestKey: "short", payload: samplePayload, queuedAt: "2026-12-22T10:45:00.000Z" },
      null,
    ]);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].attempts, 1);
  });

  it("flushes due workouts and stops with backoff on transient network failure", async () => {
    const now = 100_000;
    const items = [
      { requestKey: "workout-aaaaaaaaaaaaaaaa", payload: samplePayload, queuedAt: "2026-12-22T10:45:00.000Z", attempts: 0, nextRetryAt: 0 },
      { requestKey: "workout-bbbbbbbbbbbbbbbb", payload: samplePayload, queuedAt: "2026-12-22T10:46:00.000Z", attempts: 0, nextRetryAt: 0 },
      { requestKey: "workout-cccccccccccccccc", payload: samplePayload, queuedAt: "2026-12-22T10:47:00.000Z", attempts: 1, nextRetryAt: now + 60_000 },
    ];

    let calls = 0;
    const result = await flushQueueItems(
      items,
      async (item) => {
        calls += 1;
        if (item.requestKey === "workout-aaaaaaaaaaaaaaaa") {
          return { id: "session-a", title: "Push A", startedAt: samplePayload.startedAt, finishedAt: samplePayload.finishedAt, exercises: [] };
        }
        throw new Error("Network offline");
      },
      { now },
    );

    assert.equal(calls, 2);
    assert.equal(result.synced.length, 1);
    assert.equal(result.synced[0].id, "session-a");
    assert.equal(result.remaining.length, 2);
    assert.equal(result.remaining[0].requestKey, "workout-bbbbbbbbbbbbbbbb");
    assert.equal(result.remaining[0].attempts, 1);
    assert.equal(result.remaining[0].nextRetryAt, now + 2_000);
    assert.equal(result.remaining[1].requestKey, "workout-cccccccccccccccc");
  });

  it("classifies transient vs permanent HTTP statuses accurately", () => {
    assert.equal(isRetryableSyncStatus(undefined), true);
    assert.equal(isRetryableSyncStatus(401), true);
    assert.equal(isRetryableSyncStatus(408), true);
    assert.equal(isRetryableSyncStatus(429), true);
    assert.equal(isRetryableSyncStatus(503), true);
    assert.equal(isRetryableSyncStatus(400), false);
    assert.equal(isRetryableSyncStatus(404), false);
  });
});
