import assert from "node:assert/strict";
import { test } from "node:test";

const webOrigin = "https://obsidian.example";
const additionalWebOrigin = "https://obsidian-k2erm6ewe-hardik-ogs-projects.vercel.app";
const mobileScheme = "obsidian://strava-connected";
const apiEmailPrefix = `strava-ci-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const emailA = `${apiEmailPrefix}-a@obsidian.test`;
const emailB = `${apiEmailPrefix}-b@obsidian.test`;

process.env.STRAVA_CLIENT_ID = "strava-ci-client";
process.env.STRAVA_CLIENT_SECRET = "strava-ci-client-secret";
process.env.STRAVA_REDIRECT_URI = "https://api.obsidian.example/api/v1/strava/callback";
process.env.STRAVA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.CORS_ORIGIN = `${webOrigin},http://localhost:5173`;
process.env.CORS_ORIGIN_ADDITIONAL = additionalWebOrigin;
process.env.AUTH_ACCESS_SECRET ??= "obsidian-strava-ci-only-secret-2026-0123456789";

test("Strava OAuth, sync, ownership, disconnect, and reconnect", async () => {
  const [{ createApp }, { prisma }, { decryptStravaToken }] = await Promise.all([
    import("../dist/app.js"),
    import("../dist/lib/prisma.js"),
    import("../dist/lib/strava-crypto.js"),
  ]);
  const originalFetch = globalThis.fetch;
  let refreshCount = 0;
  let rejectRefresh = false;
  let temporaryRefreshFailure = false;
  let refreshRateLimited = false;
  let refreshBarrier = null;
  let authTokenCounter = 0;
  const validRefreshTokens = new Set();
  const usedRefreshTokens = new Set();
  const issuedAccessTokens = new Set();
  const authTokensByCode = new Map();
  const refreshRequestTokens = [];
  const activityAccessTokens = [];
  const stravaActivities = [
    { id: 8001, name: "Evening Run", sport_type: "Run", start_date: "2026-12-01T10:00:00Z", distance: 5200, moving_time: 1700, elapsed_time: 1800, average_speed: 3.05, total_elevation_gain: 41 },
    { id: 8002, name: "Recovery Ride", sport_type: "Ride", start_date: "2026-11-30T10:00:00Z", distance: 12000, moving_time: 2400, elapsed_time: 2550, average_speed: 5, total_elevation_gain: 85 },
  ];

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url);
    if (url.origin !== "https://www.strava.com") return originalFetch(input, init);
    if (url.pathname === "/api/v3/oauth/token") {
      const body = JSON.parse(init.body ?? "{}");
      if (body.grant_type === "refresh_token") {
        refreshRequestTokens.push(body.refresh_token);
        if (refreshRateLimited) return new Response(JSON.stringify({ message: "rate limit exceeded" }), { status: 429 });
        if (temporaryRefreshFailure) return new Response(JSON.stringify({ message: "provider temporarily unavailable" }), { status: 503 });
        if (rejectRefresh || !validRefreshTokens.has(body.refresh_token) || usedRefreshTokens.has(body.refresh_token)) {
          return new Response(JSON.stringify({ message: "invalid refresh token" }), { status: 400 });
        }
        usedRefreshTokens.add(body.refresh_token);
        refreshCount += 1;
        if (refreshBarrier) {
          refreshBarrier.started.resolve();
          await refreshBarrier.response.promise;
        }
        const accessToken = `test-refreshed-access-${refreshCount}`;
        const refreshToken = `test-refreshed-refresh-${refreshCount}`;
        validRefreshTokens.add(refreshToken);
        issuedAccessTokens.add(accessToken);
        return Response.json({
          token_type: "Bearer",
          access_token: accessToken,
          refresh_token: refreshToken,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          scope: "read,activity:read_all",
        });
      }
      if (body.code === "exchange-fail") return new Response(JSON.stringify({ message: "invalid code" }), { status: 400 });
      if (body.code === "missing-scope") {
        return Response.json({ token_type: "Bearer", access_token: "test-access", refresh_token: "test-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, scope: "read", athlete: { id: 3003 } });
      }
      const athleteId = body.code === "mobile-athlete" || body.code === "conflict-athlete"
        ? 2002
        : body.code === "other-athlete"
          ? 4004
          : body.code === "reconnect-different"
            ? 5005
            : 1001;
      const authAccessToken = `test-auth-access-${++authTokenCounter}`;
      const authRefreshToken = `test-auth-refresh-${authTokenCounter}`;
      validRefreshTokens.add(authRefreshToken);
      issuedAccessTokens.add(authAccessToken);
      authTokensByCode.set(body.code, { accessToken: authAccessToken, refreshToken: authRefreshToken });
      return Response.json({
        token_type: "Bearer",
        access_token: authAccessToken,
        refresh_token: authRefreshToken,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        scope: "read,activity:read_all",
        athlete: { id: athleteId, username: `athlete-${athleteId}` },
      });
    }
    if (url.pathname === "/api/v3/athlete/activities") {
      const accessToken = new Headers(init.headers).get("Authorization")?.replace(/^Bearer /, "");
      assert.ok(issuedAccessTokens.has(accessToken));
      activityAccessTokens.push(accessToken);
      return Response.json(stravaActivities);
    }
    return new Response("Not found", { status: 404 });
  };

  const server = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const secondServer = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => secondServer.once("listening", resolve));
  const secondAddress = secondServer.address();
  const secondBase = `http://127.0.0.1:${secondAddress.port}`;
  const createdEmails = [emailA, emailB];

  async function apiAt(apiBase, path, { method = "GET", token, body, headers = {}, redirect } = {}) {
    return fetch(`${apiBase}${path}`, {
      method,
      redirect,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  const api = (path, options) => apiAt(base, path, options);
  const api2 = (path, options) => apiAt(secondBase, path, options);

  function makeRefreshBarrier() {
    let resolveStarted;
    let resolveResponse;
    return {
      started: { promise: new Promise((resolve) => { resolveStarted = resolve; }), resolve: () => resolveStarted() },
      response: { promise: new Promise((resolve) => { resolveResponse = resolve; }), resolve: () => resolveResponse() },
    };
  }

  const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

  async function register(email) {
    const response = await api("/api/v1/auth/register", {
      method: "POST",
      body: { email, password: "Strava-CI-Password-2026!", displayName: "Strava CI" },
    });
    assert.equal(response.status, 201);
    return (await response.json()).accessToken;
  }

  async function startWeb(token, origin = webOrigin) {
    const response = await api("/api/v1/strava/connect-url?client=web", {
      token,
      headers: { "X-OBSIDIAN-Web-Origin": origin },
    });
    return response;
  }

  async function callback(query) {
    const params = new URLSearchParams(query);
    return api(`/api/v1/strava/callback?${params}`, { redirect: "manual" });
  }

  try {
    const tokenA = await register(emailA);
    const tokenB = await register(emailB);
    assert.equal((await api("/api/v1/strava/connect-url?client=web")).status, 401);
    assert.equal((await startWeb(tokenA, "https://attacker.example")).status, 400);

    const webConnectResponse = await startWeb(tokenA);
    assert.equal(webConnectResponse.status, 200);
    const authorizationUrl = new URL((await webConnectResponse.json()).authorizationUrl);
    assert.equal(authorizationUrl.origin, "https://www.strava.com");
    assert.equal(authorizationUrl.searchParams.get("redirect_uri"), process.env.STRAVA_REDIRECT_URI);
    const firstState = authorizationUrl.searchParams.get("state");
    assert.ok(firstState?.startsWith("w."));
    assert.equal(authorizationUrl.searchParams.has("client_secret"), false);

    const additionalOriginStart = await startWeb(tokenA, additionalWebOrigin);
    assert.equal(additionalOriginStart.status, 200, "web OAuth must accept origins from CORS_ORIGIN_ADDITIONAL");
    const additionalOriginUrl = new URL((await additionalOriginStart.json()).authorizationUrl);
    const additionalOriginCallback = await callback({
      state: additionalOriginUrl.searchParams.get("state"),
      code: "primary-athlete",
      scope: "activity:read_all",
    });
    assert.equal(additionalOriginCallback.headers.get("location"), `${additionalWebOrigin}/?strava=connected`);

    const success = await callback({ state: firstState, code: "primary-athlete", scope: "read,activity:read_all", redirect: "https://attacker.example" });
    assert.equal(success.status, 302);
    assert.equal(success.headers.get("location"), `${webOrigin}/?strava=connected`);
    const replay = await callback({ state: firstState, code: "primary-athlete", scope: "read,activity:read_all" });
    assert.equal(replay.headers.get("location"), `${webOrigin}/?strava=invalid-state`);

    const concurrentStart = new URL((await (await startWeb(tokenA)).json()).authorizationUrl);
    const concurrentState = concurrentStart.searchParams.get("state");
    const concurrentCallbacks = await Promise.all([
      callback({ state: concurrentState, code: "primary-athlete", scope: "activity:read_all" }),
      callback({ state: concurrentState, code: "primary-athlete", scope: "activity:read_all" }),
    ]);
    assert.deepEqual(
      concurrentCallbacks.map((response) => response.headers.get("location")).sort(),
      [`${webOrigin}/?strava=connected`, `${webOrigin}/?strava=invalid-state`].sort(),
    );

    const statusResponse = await api("/api/v1/strava/status", { token: tokenA });
    const status = await statusResponse.json();
    assert.equal(status.connected, true);
    assert.equal(status.connection.athleteId, "1001");
    assert.ok(!JSON.stringify(status).includes("test-access-secret"));
    assert.ok(!JSON.stringify(status).includes("test-refresh-secret"));

    const sync = await api("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    assert.equal(sync.status, 200);
    assert.equal((await sync.json()).importedCount, 2);

    // Two separately mounted API instances use the PostgreSQL row lock, not route-instance state.
    await prisma.stravaConnection.update({ where: { athleteId: "1001" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const refreshesBeforeRace = refreshCount;
    const accessTokenRequestsBeforeRace = activityAccessTokens.length;
    const firstRefreshToken = decryptStravaToken((await prisma.stravaConnection.findUnique({ where: { athleteId: "1001" } })).refreshTokenEncrypted);
    const raceBarrier = makeRefreshBarrier();
    refreshBarrier = raceBarrier;
    const syncA = api("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    await raceBarrier.started.promise;
    const syncB = api2("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    await pause(100);
    assert.equal(refreshCount, refreshesBeforeRace + 1, "the second API server must wait instead of consuming the old refresh token");
    raceBarrier.response.resolve();
    const raceResponses = await Promise.all([syncA, syncB]);
    refreshBarrier = null;
    assert.deepEqual(raceResponses.map((response) => response.status), [200, 200]);
    assert.deepEqual(await Promise.all(raceResponses.map(async (response) => (await response.json()).importedCount)), [2, 2]);
    assert.equal(refreshCount, refreshesBeforeRace + 1);
    assert.deepEqual(activityAccessTokens.slice(accessTokenRequestsBeforeRace).sort(), [
      `test-refreshed-access-${refreshesBeforeRace + 1}`,
      `test-refreshed-access-${refreshesBeforeRace + 1}`,
    ]);
    assert.equal(refreshRequestTokens.filter((token) => token === firstRefreshToken).length, 1);
    let connectionA = await prisma.stravaConnection.findUnique({ where: { userId: (await prisma.user.findUnique({ where: { email: emailA }, select: { id: true } })).id } });
    assert.equal(decryptStravaToken(connectionA.refreshTokenEncrypted), `test-refreshed-refresh-${refreshesBeforeRace + 1}`);
    assert.equal(decryptStravaToken(connectionA.accessTokenEncrypted), `test-refreshed-access-${refreshesBeforeRace + 1}`);
    assert.ok(connectionA.expiresAt.getTime() > Date.now() + 3_500_000);

    // A rolled-back transaction releases its row lock; there is no expiring lease to strand.
    await prisma.stravaConnection.update({ where: { athleteId: "1001" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await assert.rejects(prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "StravaConnection" WHERE "userId" = ${connectionA.userId} FOR UPDATE`;
      throw new Error("simulated refresh worker failure");
    }), /simulated refresh worker failure/);
    const recoveredAfterRollback = await api2("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    assert.equal(recoveredAfterRollback.status, 200);

    // Another account's refresh is scoped to that account and does not change A.
    const otherStart = new URL((await (await startWeb(tokenB)).json()).authorizationUrl);
    const otherConnected = await callback({ state: otherStart.searchParams.get("state"), code: "other-athlete", scope: "activity:read_all" });
    assert.equal(otherConnected.headers.get("location"), `${webOrigin}/?strava=connected`);
    const userARefreshBeforeOther = await prisma.stravaConnection.findUnique({ where: { athleteId: "1001" } });
    await prisma.stravaConnection.update({ where: { athleteId: "4004" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const beforeOtherRefresh = refreshCount;
    const otherSync = await api2("/api/v1/strava/sync", { method: "POST", token: tokenB, body: {} });
    assert.equal(otherSync.status, 200);
    assert.equal(refreshCount, beforeOtherRefresh + 1);
    const userARefreshAfterOther = await prisma.stravaConnection.findUnique({ where: { athleteId: "1001" } });
    assert.equal(userARefreshAfterOther.refreshTokenEncrypted, userARefreshBeforeOther.refreshTokenEncrypted);

    // Temporary provider failure is retryable and does not mark the connection.
    await prisma.stravaConnection.update({ where: { athleteId: "1001" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    temporaryRefreshFailure = true;
    const temporaryFailure = await api("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    assert.equal(temporaryFailure.status, 503);
    assert.equal((await (await api("/api/v1/strava/status", { token: tokenA })).json()).connection.requiresReconnect, false);
    temporaryRefreshFailure = false;
    const retryAfterTemporaryFailure = await api2("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    assert.equal(retryAfterTemporaryFailure.status, 200);

    // An explicit provider rate limit must not invalidate the saved connection.
    await prisma.stravaConnection.update({ where: { athleteId: "1001" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const beforeRateLimitedRefresh = await prisma.stravaConnection.findUnique({ where: { athleteId: "1001" } });
    refreshRateLimited = true;
    const rateLimitedRefresh = await api("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    assert.equal(rateLimitedRefresh.status, 429);
    assert.match((await rateLimitedRefresh.json()).error, /rate limit/i);
    const afterRateLimitedRefresh = await prisma.stravaConnection.findUnique({ where: { athleteId: "1001" } });
    assert.equal(afterRateLimitedRefresh.requiresReconnect, false);
    assert.equal(afterRateLimitedRefresh.refreshTokenEncrypted, beforeRateLimitedRefresh.refreshTokenEncrypted);
    refreshRateLimited = false;
    const retryAfterRateLimit = await api2("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    assert.equal(retryAfterRateLimit.status, 200);

    await prisma.stravaConnection.update({ where: { athleteId: "1001" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    rejectRefresh = true;
    const refreshRejected = await api("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    assert.equal(refreshRejected.status, 401);
    assert.match((await refreshRejected.json()).error, /needs to be reconnected/i);
    assert.equal((await (await api("/api/v1/strava/status", { token: tokenA })).json()).connection.requiresReconnect, true);
    const rejectedRefreshRequests = refreshRequestTokens.length;
    const repeatedRejectedRefresh = await api2("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    assert.equal(repeatedRejectedRefresh.status, 401);
    assert.equal(refreshRequestTokens.length, rejectedRefreshRequests, "a rejected refresh token must not be retried repeatedly");
    rejectRefresh = false;
    const activityResponse = await api("/api/v1/strava/activities", { token: tokenA });
    const activityList = (await activityResponse.json()).data;
    assert.equal(activityList.length, 2);
    assert.equal(activityList[0].stravaActivityId, "8001");
    assert.ok(!JSON.stringify(activityList).includes("test-access-secret"));

    // A same-athlete reconnect and then a different-athlete reconnect each race an in-flight refresh.
    const reauthorizeStart = new URL((await (await startWeb(tokenA)).json()).authorizationUrl);
    const reauthorized = await callback({ state: reauthorizeStart.searchParams.get("state"), code: "primary-athlete", scope: "activity:read_all" });
    assert.equal(reauthorized.headers.get("location"), `${webOrigin}/?strava=connected`);
    await prisma.stravaConnection.update({ where: { athleteId: "1001" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const sameAthleteBarrier = makeRefreshBarrier();
    refreshBarrier = sameAthleteBarrier;
    const sameAthleteSync = api("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    await sameAthleteBarrier.started.promise;
    const sameAthleteStart = new URL((await (await startWeb(tokenA)).json()).authorizationUrl);
    const sameAthleteReconnect = callback({ state: sameAthleteStart.searchParams.get("state"), code: "primary-athlete", scope: "activity:read_all" });
    await pause(50);
    sameAthleteBarrier.response.resolve();
    const [, sameReconnectResponse] = await Promise.all([sameAthleteSync, sameAthleteReconnect]);
    refreshBarrier = null;
    assert.equal(sameReconnectResponse.headers.get("location"), `${webOrigin}/?strava=connected`);
    connectionA = await prisma.stravaConnection.findUnique({ where: { athleteId: "1001" } });
    assert.equal(decryptStravaToken(connectionA.refreshTokenEncrypted), authTokensByCode.get("primary-athlete").refreshToken);
    assert.equal((await prisma.stravaActivity.count({ where: { userId: connectionA.userId } })), 2);

    await prisma.stravaConnection.update({ where: { athleteId: "1001" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const differentAthleteBarrier = makeRefreshBarrier();
    refreshBarrier = differentAthleteBarrier;
    const differentAthleteSync = api2("/api/v1/strava/sync", { method: "POST", token: tokenA, body: {} });
    await differentAthleteBarrier.started.promise;
    const differentAthleteStart = new URL((await (await startWeb(tokenA)).json()).authorizationUrl);
    const differentAthleteReconnect = callback({ state: differentAthleteStart.searchParams.get("state"), code: "reconnect-different", scope: "activity:read_all" });
    await pause(50);
    differentAthleteBarrier.response.resolve();
    const [differentSyncResponse, differentReconnectResponse] = await Promise.all([differentAthleteSync, differentAthleteReconnect]);
    refreshBarrier = null;
    assert.ok([200, 502].includes(differentSyncResponse.status));
    assert.equal(differentReconnectResponse.headers.get("location"), `${webOrigin}/?strava=connected`);
    if (differentSyncResponse.status === 502) {
      assert.match((await differentSyncResponse.json()).error, /Strava service request failed/i);
    }
    const differentConnection = await prisma.stravaConnection.findUnique({ where: { userId: connectionA.userId } });
    assert.equal(differentConnection.athleteId, "5005");
    assert.equal(decryptStravaToken(differentConnection.refreshTokenEncrypted), authTokensByCode.get("reconnect-different").refreshToken);
    assert.equal(await prisma.stravaActivity.count({ where: { userId: connectionA.userId } }), 2, "switching athlete connections must retain existing activity history");
    const userBId = (await prisma.user.findUnique({ where: { email: emailB }, select: { id: true } })).id;
    assert.equal((await prisma.stravaConnection.findUnique({ where: { userId: userBId } })).athleteId, "4004");
    assert.equal(await prisma.stravaActivity.count({ where: { userId: userBId } }), 2);

    const denialStart = new URL((await (await startWeb(tokenA)).json()).authorizationUrl);
    const denied = await callback({ state: denialStart.searchParams.get("state"), error: "access_denied" });
    assert.equal(denied.headers.get("location"), `${webOrigin}/?strava=denied`);

    const missingCodeStart = new URL((await (await startWeb(tokenA)).json()).authorizationUrl);
    const missingCode = await callback({ state: missingCodeStart.searchParams.get("state") });
    assert.equal(missingCode.headers.get("location"), `${webOrigin}/?strava=invalid-code`);

    const failureStart = new URL((await (await startWeb(tokenA)).json()).authorizationUrl);
    const exchangeFailure = await callback({ state: failureStart.searchParams.get("state"), code: "exchange-fail" });
    assert.equal(exchangeFailure.headers.get("location"), `${webOrigin}/?strava=failed`);
    assert.equal((await (await api("/api/v1/strava/status", { token: tokenA })).json()).connection.athleteId, "5005");

    const scopeStart = new URL((await (await startWeb(tokenA)).json()).authorizationUrl);
    const missingScope = await callback({ state: scopeStart.searchParams.get("state"), code: "missing-scope", scope: "read" });
    assert.equal(missingScope.headers.get("location"), `${webOrigin}/?strava=missing-scope`);

    const badState = `${firstState.slice(0, -1)}${firstState.endsWith("A") ? "B" : "A"}`;
    const invalidState = await callback({ state: badState, code: "primary-athlete" });
    assert.equal(invalidState.headers.get("location"), `${webOrigin}/?strava=invalid-state`);

    const mobileConnect = await api("/api/v1/strava/connect-url", { token: tokenA });
    assert.equal(mobileConnect.status, 200);
    const mobileAuthorizationUrl = new URL((await mobileConnect.json()).authorizationUrl);
    assert.ok(mobileAuthorizationUrl.searchParams.get("state")?.startsWith("m."));
    const mobileCallback = await callback({ state: mobileAuthorizationUrl.searchParams.get("state"), code: "mobile-athlete", scope: "activity:read_all" });
    assert.equal(mobileCallback.headers.get("location"), `${mobileScheme}?status=connected`);
    const retainedAfterAccountSwitch = await api("/api/v1/strava/activities", { token: tokenA });
    assert.equal((await retainedAfterAccountSwitch.json()).data.length, 2);

    // Disconnect waits for an in-flight refresh and cannot be undone by its response.
    await prisma.stravaConnection.update({ where: { athleteId: "4004" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const disconnectBarrier = makeRefreshBarrier();
    refreshBarrier = disconnectBarrier;
    const userBSync = api("/api/v1/strava/sync", { method: "POST", token: tokenB, body: {} });
    await disconnectBarrier.started.promise;
    const userBDisconnect = api2("/api/v1/strava/disconnect", { method: "DELETE", token: tokenB });
    await pause(50);
    disconnectBarrier.response.resolve();
    const [userBSyncResponse, userBDisconnectResponse] = await Promise.all([userBSync, userBDisconnect]);
    refreshBarrier = null;
    assert.ok([200, 502].includes(userBSyncResponse.status));
    if (userBSyncResponse.status === 502) {
      assert.match((await userBSyncResponse.json()).error, /Strava service request failed/i);
    }
    assert.equal(userBDisconnectResponse.status, 204);
    assert.equal(await prisma.stravaConnection.findUnique({ where: { userId: (await prisma.user.findUnique({ where: { email: emailB }, select: { id: true } })).id } }), null);
    assert.equal((await prisma.stravaConnection.findUnique({ where: { athleteId: "2002" } })).userId, (await prisma.user.findUnique({ where: { email: emailA }, select: { id: true } })).id);

    const conflictStart = new URL((await (await startWeb(tokenB)).json()).authorizationUrl);
    const conflict = await callback({ state: conflictStart.searchParams.get("state"), code: "conflict-athlete", scope: "activity:read_all" });
    assert.equal(conflict.headers.get("location"), `${webOrigin}/?strava=account-conflict`);
    const otherStatus = await api("/api/v1/strava/status", { token: tokenB });
    assert.equal((await otherStatus.json()).connected, false);

    const sessionResponse = await api("/api/v1/workout-sessions", {
      method: "POST",
      token: tokenA,
      body: { title: "History remains", startedAt: new Date().toISOString(), exercises: [] },
    });
    assert.equal(sessionResponse.status, 201);
    const disconnect = await api("/api/v1/strava/disconnect", { method: "DELETE", token: tokenA });
    assert.equal(disconnect.status, 204);
    assert.equal((await (await api("/api/v1/strava/activities", { token: tokenA })).json()).data.length, 2, "disconnect must preserve private activity history");
    assert.equal((await (await api("/api/v1/strava/status", { token: tokenA })).json()).connected, false);
    assert.equal((await (await api("/api/v1/workout-sessions/recent", { token: tokenA })).json()).data.length, 1);

    const reconnectStart = new URL((await (await startWeb(tokenA)).json()).authorizationUrl);
    const reconnect = await callback({ state: reconnectStart.searchParams.get("state"), code: "reconnected-athlete", scope: "activity:read_all" });
    assert.equal(reconnect.headers.get("location"), `${webOrigin}/?strava=connected`);
    assert.equal((await (await api("/api/v1/strava/status", { token: tokenA })).json()).connected, true);
  } finally {
    refreshBarrier?.response.resolve();
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => secondServer.close(resolve));
    globalThis.fetch = originalFetch;
    await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    await prisma.$disconnect();
  }
});
