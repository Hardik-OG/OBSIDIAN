import assert from "node:assert/strict";
import { test } from "node:test";
import { localDateKey, localDayWindow, resolveTimeZone } from "../src/lib/local-day.ts";

test("local day window follows the requested time zone across daylight-saving changes", () => {
  const window = localDayWindow(new Date("2026-03-08T18:00:00.000Z"), 2, "America/Los_Angeles");
  assert.deepEqual(window.dayKeys, ["2026-03-07", "2026-03-08"]);
  assert.equal(window.start.toISOString(), "2026-03-07T08:00:00.000Z");
  assert.equal(window.end.toISOString(), "2026-03-09T07:00:00.000Z");
  assert.equal(window.end.getTime() - window.start.getTime(), 47 * 60 * 60 * 1000);
});

test("date keys represent the user's local calendar day and invalid zones are rejected", () => {
  assert.equal(localDateKey(new Date("2026-12-21T02:00:00.000Z"), "America/Los_Angeles"), "2026-12-20");
  assert.equal(resolveTimeZone("Not/A_Real_Zone"), null);
  assert.equal(resolveTimeZone(["UTC"]), null);
});
