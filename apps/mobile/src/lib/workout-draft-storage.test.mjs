import test from "node:test";
import assert from "node:assert/strict";
import { parseWorkoutDraft } from "./workout-draft.ts";

const valid = {
  requestKey: "retry-key-123456789",
  planId: "plan-1",
  planName: "Strength Plan",
  dayId: "day-1",
  title: "Upper",
  startedAt: "2026-12-20T10:00:00.000Z",
  exercises: [{
    planned: { id: "planned-1", order: 0, targetSets: 2, repMin: 8, repMax: 12, restSeconds: 90, exercise: { id: "bench", slug: "bench-press", name: "Bench press" } },
    sets: [{ reps: "8", weightKg: "60", completed: true }],
  }],
};

test("restores a well-formed authenticated workout draft", () => {
  assert.deepEqual(parseWorkoutDraft(valid), valid);
});

test("rejects corrupt, oversized, or malformed workout drafts", () => {
  assert.equal(parseWorkoutDraft(null), null);
  assert.equal(parseWorkoutDraft({ ...valid, startedAt: "not-a-date" }), null);
  assert.equal(parseWorkoutDraft({ ...valid, exercises: [{ planned: {}, sets: [] }] }), null);
  assert.equal(parseWorkoutDraft({ ...valid, exercises: Array.from({ length: 51 }, () => valid.exercises[0]) }), null);
});
