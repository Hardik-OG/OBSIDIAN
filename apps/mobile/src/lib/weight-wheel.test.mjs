import test from "node:test";
import assert from "node:assert/strict";
import {
  formatWheelWeight,
  WEIGHT_WHEEL_VALUES,
  weightAtWheelIndex,
  weightWheelIndex,
} from "./weight-wheel.ts";

test("weight wheel uses half-kilogram steps and clamps values safely", () => {
  assert.equal(WEIGHT_WHEEL_VALUES[0], 0);
  assert.equal(WEIGHT_WHEEL_VALUES.at(-1), 300);
  assert.equal(weightAtWheelIndex(weightWheelIndex(62.4)), 62.5);
  assert.equal(weightAtWheelIndex(weightWheelIndex(1_000)), 300);
  assert.equal(weightAtWheelIndex(weightWheelIndex(-1)), 0);
  assert.equal(formatWheelWeight(62), "62");
  assert.equal(formatWheelWeight(62.5), "62.5");
});
