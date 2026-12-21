import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_FEEDBACK_PREFERENCES,
  parseFeedbackPreferences,
  shouldPlayFeedback,
} from "./feedback-settings.ts";

test("feedback settings default on and independently gate sound categories", () => {
  assert.equal(parseFeedbackPreferences(null).soundEnabled, true);
  assert.equal(shouldPlayFeedback(DEFAULT_FEEDBACK_PREFERENCES, "workout"), true);
  assert.equal(shouldPlayFeedback({ ...DEFAULT_FEEDBACK_PREFERENCES, hydrationFeedbackEnabled: false }, "hydration"), false);
  assert.equal(shouldPlayFeedback({ ...DEFAULT_FEEDBACK_PREFERENCES, soundEnabled: false }, "workout"), false);
});

test("malformed stored feedback settings fall back to safe defaults", () => {
  assert.deepEqual(parseFeedbackPreferences({ soundEnabled: "off", hapticsEnabled: 0 }), DEFAULT_FEEDBACK_PREFERENCES);
});
