import test from "node:test";
import assert from "node:assert/strict";
import { buildPlanPayload, selectPlanId } from "../src/lib/plan-builder.ts";

test("custom plan payload trims names, keeps rest days, and assigns exercise order", () => {
  const result = buildPlanPayload("  My plan  ", [
    { weekday: 1, title: "Strength", exercises: [
      { exerciseSlug: "squat", targetSets: 4, repMin: 5, repMax: 8, restSeconds: 120 },
    ] },
    { weekday: 4, title: "Recovery", exercises: [] },
  ]);
  assert.deepEqual(result, { payload: {
    name: "My plan",
    days: [
      { weekday: 1, title: "Strength", exercises: [{ exerciseSlug: "squat", targetSets: 4, repMin: 5, repMax: 8, restSeconds: 120, order: 0 }] },
      { weekday: 4, title: "Recovery", exercises: [] },
    ],
  } });
});

test("plan builder rejects duplicate weekdays and invalid repetition ranges", () => {
  const day = { weekday: 1, title: "Upper", exercises: [] };
  assert.match(buildPlanPayload("Plan", [day, { ...day, title: "Lower" }]).error, /different weekday/);
  assert.match(buildPlanPayload("Plan", [{ ...day, exercises: [
    { exerciseSlug: "bench", targetSets: 3, repMin: 12, repMax: 8, restSeconds: 90 },
  ] }]).error, /targets/);
});

test("selected web plan remains selected while it exists and falls back after removal", () => {
  assert.equal(selectPlanId(["first", "second"], "second"), "second");
  assert.equal(selectPlanId(["first"], "second"), "first");
  assert.equal(selectPlanId([], "second"), "");
});
