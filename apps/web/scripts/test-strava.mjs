import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatStravaDate,
  formatStravaDistance,
  formatStravaDuration,
  formatStravaPace,
  runSingleFlight,
  stravaActivityViewState,
  stravaCallbackMessage,
} from "../src/lib/strava.ts";

describe("web Strava presentation and request behavior", () => {
  it("maps OAuth outcomes to clear success and error messages", () => {
    assert.equal(stravaCallbackMessage("connected").kind, "success");
    assert.match(stravaCallbackMessage("denied").message, /cancelled/i);
    assert.match(stravaCallbackMessage("invalid-state").message, /expired|already used/i);
    assert.match(stravaCallbackMessage("account-conflict").message, /another OBSIDIAN account/i);
    assert.equal(stravaCallbackMessage("unexpected").kind, "error");
  });

  it("selects loading, error, disconnected, empty, and activity history states", () => {
    assert.equal(stravaActivityViewState({ loading: true, error: "failed", connected: true, activityCount: 2 }), "loading");
    assert.equal(stravaActivityViewState({ loading: false, error: "failed", connected: true, activityCount: 2 }), "error");
    assert.equal(stravaActivityViewState({ loading: false, error: "", connected: false, activityCount: 0 }), "disconnected");
    assert.equal(stravaActivityViewState({ loading: false, error: "", connected: false, activityCount: 1 }), "activities");
    assert.equal(stravaActivityViewState({ loading: false, error: "", connected: true, activityCount: 0 }), "empty");
    assert.equal(stravaActivityViewState({ loading: false, error: "", connected: true, activityCount: 1 }), "activities");
  });

  it("formats only fields supported by the Strava activity API", () => {
    assert.equal(formatStravaDistance(12345), "12.35 km");
    assert.equal(formatStravaDuration(3661), "1h 01m");
    assert.equal(formatStravaDuration(125), "2m 05s");
    assert.equal(formatStravaPace(3), "5:33 /km");
    assert.equal(formatStravaPace(null), "—");
    assert.equal(formatStravaDate("not-a-date"), "Date unavailable");
  });

  it("coalesces simultaneous sync requests and releases the lock afterward", async () => {
    const lock = { current: null };
    let calls = 0;
    let release;
    const task = () => {
      calls += 1;
      return new Promise((resolve) => { release = resolve; });
    };
    const first = runSingleFlight(lock, task);
    const second = runSingleFlight(lock, task);
    assert.equal(first, second);
    assert.equal(calls, 1);
    release("synced");
    assert.equal(await first, "synced");
    await Promise.resolve();
    assert.equal(lock.current, null);
    assert.equal(await runSingleFlight(lock, async () => { calls += 1; return "again"; }), "again");
    assert.equal(calls, 2);
  });
});
