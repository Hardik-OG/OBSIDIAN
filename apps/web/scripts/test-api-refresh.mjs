import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

function createStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

globalThis.sessionStorage = createStorage();

const {
  ACCESS_KEY,
  REFRESH_KEY,
  clearTokens,
  request,
  saveTokens,
  setAuthExpiredHandler,
} = await import("../src/lib/api.ts");

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("web API single-flight token refresh", () => {
  beforeEach(() => {
    globalThis.sessionStorage.clear();
    setAuthExpiredHandler(null);
  });

  it("sends normal authenticated requests and handles 204 responses", async () => {
    saveTokens({ accessToken: "valid-access", refreshToken: "valid-refresh" });
    const seen = [];

    globalThis.fetch = async (url, init) => {
      seen.push({ url: String(url), auth: new Headers(init?.headers).get("Authorization") });
      if (String(url).endsWith("/api/v1/empty")) {
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ ok: true });
    };

    const data = await request("/api/v1/metrics/summary");
    assert.deepEqual(data, { ok: true });
    const empty = await request("/api/v1/empty", { method: "DELETE" });
    assert.equal(empty, undefined);
    assert.equal(seen[0].auth, "Bearer valid-access");
  });

  it("shares a single refresh request across simultaneous 401 responses and retries all requests", async () => {
    saveTokens({ accessToken: "expired-access", refreshToken: "refresh-1" });
    let refreshCalls = 0;
    let authExpiredCalls = 0;
    setAuthExpiredHandler(() => {
      authExpiredCalls += 1;
    });

    globalThis.fetch = async (url, init) => {
      const target = String(url);
      if (target.endsWith("/api/v1/auth/refresh")) {
        refreshCalls += 1;
        const body = JSON.parse(String(init?.body ?? "{}"));
        assert.equal(body.refreshToken, "refresh-1");
        await new Promise((resolve) => setTimeout(resolve, 20));
        return jsonResponse({ accessToken: "fresh-access", refreshToken: "refresh-2" });
      }

      const auth = new Headers(init?.headers).get("Authorization");
      if (auth === "Bearer expired-access") {
        return jsonResponse({ error: "Session expired" }, 401);
      }
      assert.equal(auth, "Bearer fresh-access");
      return jsonResponse({ path: target });
    };

    const paths = [
      "/api/v1/plans/",
      "/api/v1/workout-sessions/recent",
      "/api/v1/metrics/analytics",
      "/api/v1/metrics/summary",
      "/api/v1/metrics/body-weight",
      "/api/v1/metrics/hydration/today",
      "/api/v1/strava/status",
      "/api/v1/strava/activities",
    ];

    const results = await Promise.all(paths.map((path) => request(path)));

    assert.equal(refreshCalls, 1);
    assert.equal(authExpiredCalls, 0);
    assert.equal(sessionStorage.getItem(ACCESS_KEY), "fresh-access");
    assert.equal(sessionStorage.getItem(REFRESH_KEY), "refresh-2");
    assert.equal(results.length, 8);
    results.forEach((result, index) => {
      assert.ok(result.path.endsWith(paths[index]));
    });
  });

  it("reuses the newly refreshed access token for a staggered in-flight 401 without double-refreshing", async () => {
    saveTokens({ accessToken: "expired-access", refreshToken: "refresh-1" });
    let refreshCalls = 0;
    let releaseSecondRequest;
    const secondReady = new Promise((resolve) => {
      releaseSecondRequest = resolve;
    });

    globalThis.fetch = async (url, init) => {
      const target = String(url);
      if (target.endsWith("/api/v1/auth/refresh")) {
        refreshCalls += 1;
        return jsonResponse({ accessToken: "fresh-access", refreshToken: "refresh-2" });
      }
      const auth = new Headers(init?.headers).get("Authorization");
      if (target.endsWith("/api/v1/second") && auth === "Bearer expired-access") {
        await secondReady;
        return jsonResponse({ error: "Expired" }, 401);
      }
      if (auth === "Bearer expired-access") {
        return jsonResponse({ error: "Expired" }, 401);
      }
      return jsonResponse({ ok: target });
    };

    const firstPromise = request("/api/v1/first");
    const secondPromise = request("/api/v1/second");
    const firstResult = await firstPromise;
    releaseSecondRequest();
    const secondResult = await secondPromise;

    assert.equal(refreshCalls, 1);
    assert.ok(firstResult.ok.endsWith("/api/v1/first"));
    assert.ok(secondResult.ok.endsWith("/api/v1/second"));
  });

  it("clears tokens and triggers authExpiredHandler exactly once when refresh fails with 401", async () => {
    saveTokens({ accessToken: "expired-access", refreshToken: "revoked-refresh" });
    let refreshCalls = 0;
    let authExpiredCalls = 0;
    setAuthExpiredHandler(() => {
      authExpiredCalls += 1;
    });

    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target.endsWith("/api/v1/auth/refresh")) {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return jsonResponse({ error: "Refresh session expired or revoked" }, 401);
      }
      return jsonResponse({ error: "Session expired" }, 401);
    };

    const outcomes = await Promise.allSettled([
      request("/api/v1/plans/"),
      request("/api/v1/metrics/summary"),
      request("/api/v1/strava/status"),
      request("/api/v1/workout-sessions/recent"),
    ]);

    assert.equal(refreshCalls, 1);
    assert.equal(authExpiredCalls, 1);
    assert.equal(sessionStorage.getItem(ACCESS_KEY), null);
    assert.equal(sessionStorage.getItem(REFRESH_KEY), null);
    assert.ok(outcomes.every((item) => item.status === "rejected"));
  });

  it("preserves stored tokens and avoids logging out on a network error during refresh", async () => {
    saveTokens({ accessToken: "expired-access", refreshToken: "valid-refresh" });
    let refreshCalls = 0;
    let authExpiredCalls = 0;
    setAuthExpiredHandler(() => {
      authExpiredCalls += 1;
    });

    globalThis.fetch = async (url) => {
      if (String(url).endsWith("/api/v1/auth/refresh")) {
        refreshCalls += 1;
        throw new TypeError("NetworkError when attempting to fetch resource");
      }
      return jsonResponse({ error: "Session expired" }, 401);
    };

    await assert.rejects(() => request("/api/v1/metrics/summary"), /Session expired/);
    assert.equal(refreshCalls, 1);
    assert.equal(authExpiredCalls, 0);
    assert.equal(sessionStorage.getItem(ACCESS_KEY), "expired-access");
    assert.equal(sessionStorage.getItem(REFRESH_KEY), "valid-refresh");
  });

  it("prevents refresh loops when the retried request still returns 401", async () => {
    saveTokens({ accessToken: "expired-access", refreshToken: "refresh-1" });
    let refreshCalls = 0;

    globalThis.fetch = async (url) => {
      if (String(url).endsWith("/api/v1/auth/refresh")) {
        refreshCalls += 1;
        return jsonResponse({ accessToken: "fresh-access", refreshToken: "refresh-2" });
      }
      return jsonResponse({ error: "Unauthorized" }, 401);
    };

    await assert.rejects(() => request("/api/v1/auth/me"), /Unauthorized/);
    assert.equal(refreshCalls, 1);
    clearTokens();
  });
});
