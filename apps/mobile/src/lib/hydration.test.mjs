import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HYDRATION_PREFERENCES,
  currentTimeZone,
  hydrationProgress,
  parseHydrationPreferences,
  reminderHours,
} from "./hydration.ts";

test("hydration progress clamps remaining intake and completed percentages", () => {
  assert.deepEqual(hydrationProgress(1_000, 2_500), {
    totalMl: 1_000, goalMl: 2_500, remainingMl: 1_500, percent: 40, goalReached: false,
  });
  assert.equal(hydrationProgress(3_000, 2_500).percent, 100);
  assert.equal(hydrationProgress(3_000, 2_500).remainingMl, 0);
  assert.equal(hydrationProgress(Number.NaN, 2_500).totalMl, 0);
});

test("reminders follow the configured local-hour window and stop at the daily goal", () => {
  const preferences = { ...DEFAULT_HYDRATION_PREFERENCES, remindersEnabled: true, reminderIntervalHours: 3 };
  assert.deepEqual(reminderHours(preferences, 0), [9, 12, 15, 18, 21]);
  assert.deepEqual(reminderHours({ ...preferences, stopRemindersAtGoal: false }, 2_500), [9, 12, 15, 18, 21]);
  assert.deepEqual(reminderHours(preferences, 2_500), []);
});

test("invalid persisted preferences fall back safely without enabling reminders", () => {
  assert.deepEqual(parseHydrationPreferences({ dailyGoalMl: 500_000, remindersEnabled: true, reminderStartHour: 20, reminderEndHour: 8 }), {
    ...DEFAULT_HYDRATION_PREFERENCES,
    remindersEnabled: true,
  });
  assert.deepEqual(parseHydrationPreferences(null), DEFAULT_HYDRATION_PREFERENCES);
});

test("current time zone returns a usable IANA zone or UTC fallback", () => {
  assert.equal(currentTimeZone(), Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
});
