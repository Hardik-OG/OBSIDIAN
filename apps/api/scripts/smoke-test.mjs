const base = process.env.OBSIDIAN_API_URL ?? "http://127.0.0.1:4000";
const email = `ci+${Date.now()}@obsidian.test`;
const password = "OBSIDIAN-CI-Password-2026!";

async function request(path, { method = "GET", token, body, idempotencyKey } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!response.ok) {
    throw new Error(`${method} ${path} returned ${response.status}: ${JSON.stringify(data)}`);
  }
  return { status: response.status, data };
}

async function expectStatus(path, expected, options = {}) {
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? "GET",
    headers: {
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  if (response.status !== expected) {
    throw new Error(`${options.method ?? "GET"} ${path}: expected ${expected}, received ${response.status}`);
  }
  return response;
}

function responseDataArray(response, endpoint) {
  const payload = response?.data;
  if (!payload || typeof payload !== "object" || !Object.prototype.hasOwnProperty.call(payload, "data")) {
    throw new Error(`${endpoint} response is missing its data envelope.`);
  }
  if (!Array.isArray(payload.data)) {
    throw new Error(`${endpoint} response data envelope is not an array.`);
  }
  return payload.data;
}

async function main() {
  const health = await request("/health");
  if (health.data.status !== "ok") throw new Error("Health endpoint did not return ok.");

  const registration = await request("/api/v1/auth/register", {
    method: "POST",
    body: { email, password, displayName: "OBSIDIAN CI", goal: "STRENGTH" },
  });
  if (registration.status !== 201) throw new Error("Registration did not return 201.");
  const userId = registration.data.user.id;
  let accessToken = registration.data.accessToken;
  let refreshToken = registration.data.refreshToken;

  const me = await request("/api/v1/auth/me", { token: accessToken });
  if (me.data.user.id !== userId) throw new Error("Authenticated identity did not match.");

  await expectStatus("/api/v1/auth/me", 401);
  await expectStatus("/api/v1/profile", 401);
  const refresh = await request("/api/v1/auth/refresh", { method: "POST", body: { refreshToken } });
  const oldRefreshToken = refreshToken;
  accessToken = refresh.data.accessToken;
  refreshToken = refresh.data.refreshToken;
  await expectStatus("/api/v1/auth/refresh", 401, { method: "POST", body: { refreshToken: oldRefreshToken } });

  const profile = await request("/api/v1/profile", {
    method: "PUT",
    token: accessToken,
    body: { displayName: "OBSIDIAN CI", heightCm: 180, goal: "STRENGTH", trainingDays: 5, equipment: ["Dumbbell", "Cable"] },
  });
  if (profile.data.profile.goal !== "STRENGTH") throw new Error("Profile update did not persist.");

  const exercises = await request("/api/v1/exercises");
  const exerciseList = responseDataArray(exercises, "/api/v1/exercises");
  if (!exerciseList.some((exercise) => exercise.id === "lat-pulldown")) {
    throw new Error("Seeded exercise catalogue is missing lat-pulldown.");
  }

  const template = await request("/api/v1/plans/templates/ppl-6", {
    method: "POST", token: accessToken, body: {},
  });
  if (template.data.plan.days.length !== 7) throw new Error("PPL template should contain 7 days.");

  const customPlan = await request("/api/v1/plans", {
    method: "POST",
    token: accessToken,
    body: {
      name: "CI Custom Plan",
      days: [{
        weekday: 0,
        title: "Sunday Core",
        exercises: [{ exerciseSlug: "plank", order: 0, targetSets: 3, repMin: 30, repMax: 60, restSeconds: 45 }],
      }],
    },
  });
  if (customPlan.data.plan.name !== "CI Custom Plan") throw new Error("Custom plan was not saved.");

  const updatedPlan = await request(`/api/v1/plans/${customPlan.data.plan.id}`, {
    method: "PUT",
    token: accessToken,
    body: {
      name: "CI Updated Plan",
      days: [{
        weekday: 1,
        title: "Monday Push",
        exercises: [{ exerciseSlug: "bench-press", order: 0, targetSets: 4, repMin: 6, repMax: 10, restSeconds: 120 }],
      }],
    },
  });
  if (updatedPlan.data.plan.name !== "CI Updated Plan" || updatedPlan.data.plan.days[0]?.title !== "Monday Push") {
    throw new Error("Plan update did not persist.");
  }

  const workoutPayload = {
    planId: template.data.plan.id,
    title: "CI Test Workout",
    startedAt: new Date().toISOString(),
    exercises: [{
      exerciseSlug: "lat-pulldown",
      order: 0,
      sets: [
        { setNumber: 1, reps: 10, weightKg: 35, rpe: 7, completed: true },
        { setNumber: 2, reps: 9, weightKg: 35, rpe: 8, completed: true },
        { setNumber: 3, reps: 8, weightKg: 32.5, rpe: 8, completed: true },
      ],
    }],
  };
  const sessionRequestKey = `smoke-${Date.now()}-${Math.random().toString(36).slice(2)}-workout`;
  const [session, retriedSession] = await Promise.all([
    request("/api/v1/workout-sessions", {
      method: "POST",
      token: accessToken,
      body: workoutPayload,
      idempotencyKey: sessionRequestKey,
    }),
    request("/api/v1/workout-sessions", {
      method: "POST",
      token: accessToken,
      body: workoutPayload,
      idempotencyKey: sessionRequestKey,
    }),
  ]);
  if (retriedSession.data.session.id !== session.data.session.id) {
    throw new Error("Concurrent workout retries created duplicate sessions.");
  }
  if (session.data.session.planId !== workoutPayload.planId || session.data.session.userId !== userId) {
    throw new Error("The workout session did not retain its plan association and authenticated owner.");
  }

  const unassociatedPayload = { ...workoutPayload };
  delete unassociatedPayload.planId;
  const unassociatedSession = await request("/api/v1/workout-sessions", {
    method: "POST",
    token: accessToken,
    body: unassociatedPayload,
  });
  if (unassociatedSession.data.session.planId !== null || unassociatedSession.data.session.userId !== userId) {
    throw new Error("A workout without planId did not persist as an authenticated unassociated session.");
  }

  const recentBeforeInvalidPlans = await request("/api/v1/workout-sessions/recent", { token: accessToken });
  const sessionCountBeforeInvalidPlans = responseDataArray(recentBeforeInvalidPlans, "/api/v1/workout-sessions/recent").length;
  const invalidPlanIds = [
    { label: "empty", planId: "", expectedStatus: 400 },
    { label: "whitespace-only", planId: "   ", expectedStatus: 400 },
    { label: "non-string", planId: 42, expectedStatus: 400 },
    { label: "unknown identifier", planId: "unknown-plan-id", expectedStatus: 404 },
  ];
  for (const { label, planId, expectedStatus } of invalidPlanIds) {
    const response = await expectStatus("/api/v1/workout-sessions", expectedStatus, {
      method: "POST",
      token: accessToken,
      body: { ...workoutPayload, planId },
    });
    if (expectedStatus === 400) {
      const result = await response.json();
      if (result.error !== "Invalid workout session" || !result.issues?.some((issue) => issue.path[0] === "planId")) {
        throw new Error(`The ${label} planId response did not identify the invalid field.`);
      }
    }
    const currentSessions = await request("/api/v1/workout-sessions/recent", { token: accessToken });
    const currentSessionList = responseDataArray(currentSessions, "/api/v1/workout-sessions/recent");
    if (currentSessionList.length !== sessionCountBeforeInvalidPlans) {
      throw new Error(`The ${label} planId request created a workout session.`);
    }
  }

  const otherAccount = await request("/api/v1/auth/register", {
    method: "POST",
    body: { email: `ci-other+${Date.now()}@obsidian.test`, password },
  });
  await expectStatus(`/api/v1/plans/${template.data.plan.id}`, 404, { token: otherAccount.data.accessToken });
  const otherPlans = await request("/api/v1/plans", { token: otherAccount.data.accessToken });
  const otherPlanList = responseDataArray(otherPlans, "/api/v1/plans");
  if (otherPlanList.length !== 0) {
    throw new Error(`Cross-account plan isolation failed: expected no plans, received ${otherPlanList.length}.`);
  }
  await expectStatus("/api/v1/workout-sessions", 404, {
    method: "POST",
    token: otherAccount.data.accessToken,
    body: workoutPayload,
  });
  await expectStatus("/api/v1/workout-sessions", 409, {
    method: "POST",
    token: otherAccount.data.accessToken,
    body: workoutPayload,
    idempotencyKey: sessionRequestKey,
  });
  const otherRecentSessions = await request("/api/v1/workout-sessions/recent", { token: otherAccount.data.accessToken });
  const otherSessionList = responseDataArray(otherRecentSessions, "/api/v1/workout-sessions/recent");
  if (otherSessionList.length !== 0) {
    throw new Error(`Cross-account session isolation failed: expected no sessions, received ${otherSessionList.length}.`);
  }

  const duplicateSetResponse = await expectStatus("/api/v1/workout-sessions", 400, {
    method: "POST",
    token: accessToken,
    body: {
      ...workoutPayload,
      exercises: [{
        exerciseSlug: "lat-pulldown",
        order: 0,
        sets: [
          { setNumber: 1, reps: 10, weightKg: 35, completed: true },
          { setNumber: 1, reps: 9, weightKg: 35, completed: true },
        ],
      }],
    },
  });
  const duplicateSetResult = await duplicateSetResponse.json();
  if (
    duplicateSetResult.error !== "Invalid workout session" ||
    !duplicateSetResult.issues?.some((issue) => issue.path.includes("setNumber"))
  ) {
    throw new Error("Duplicate set numbers were not identified as an invalid workout field.");
  }
  const savedSets = session.data.session.exercises[0].sets;
  if (
    savedSets.length !== 3 ||
    savedSets[0].weightKg !== 35 ||
    savedSets[1].reps !== 9 ||
    savedSets[2].weightKg !== 32.5 ||
    savedSets.some((set) => !set.completed)
  ) {
    throw new Error("Multi-set workout data was not persisted correctly.");
  }

  const recentSessions = await request("/api/v1/workout-sessions/recent", { token: accessToken });
  const recentSessionList = responseDataArray(recentSessions, "/api/v1/workout-sessions/recent");
  if (recentSessionList.length !== 2) {
    throw new Error(`Expected two recent sessions after retries and rejected requests, received ${recentSessionList.length}.`);
  }
  if (!recentSessionList.some((item) => item.planId === workoutPayload.planId)) {
    throw new Error("The owned plan association was missing from recent workout history.");
  }
  if (!recentSessionList.some((item) => item.id === unassociatedSession.data.session.id && item.planId === null)) {
    throw new Error("The unassociated workout was missing from recent workout history.");
  }
  const savedRecentSets = recentSessionList[0]?.exercises[0]?.sets ?? [];
  if (savedRecentSets.length !== 3) throw new Error("Recent workout response did not return all three sets.");

  const finishedSession = await request(`/api/v1/workout-sessions/${session.data.session.id}/finish`, {
    method: "PATCH", token: accessToken, body: { finishedAt: new Date().toISOString() },
  });
  if (!finishedSession.data.session.finishedAt) throw new Error("Workout finish did not persist finishedAt.");

  const bodyWeight = await request("/api/v1/metrics/body-weight", {
    method: "POST", token: accessToken, body: { weightKg: 80.2 },
  });
  if (bodyWeight.data.entry.weightKg !== 80.2) throw new Error("Body-weight entry did not persist.");
  const hydration = await request("/api/v1/metrics/hydration", {
    method: "POST", token: accessToken, body: { amountMl: 250 },
  });
  if (hydration.data.entry.amountMl !== 250) throw new Error("Hydration entry did not persist.");
  const hydrationToday = await request("/api/v1/metrics/hydration/today?timeZone=UTC", { token: accessToken });
  if (hydrationToday.data.totalMl !== 250 || !hydrationToday.data.date) throw new Error("Time-zone-aware daily hydration did not include today's saved entry.");
  const hydrationHistory = await request("/api/v1/metrics/hydration/history?days=7&timeZone=UTC", { token: accessToken });
  if (hydrationHistory.data.data.length !== 7 || hydrationHistory.data.data.at(-1)?.totalMl !== 250) {
    throw new Error("Hydration history did not return seven local days with the saved intake.");
  }
  await expectStatus("/api/v1/metrics/hydration/history?days=365&timeZone=UTC", 400, { token: accessToken });
  await expectStatus("/api/v1/metrics/hydration/today?timeZone=Not%2FA_Real_Zone", 400, { token: accessToken });

  const summary = await request("/api/v1/metrics/summary", { token: accessToken });
  if (summary.data.sessionsLast7Days !== 2 || summary.data.latestWeightKg !== 80.2) {
    throw new Error("Metrics summary did not include the recorded workout and body weight.");
  }

  for (const range of ["7", "30", "90", "all"]) {
    const analytics = await request(`/api/v1/metrics/analytics?range=${range}`, { token: accessToken });
    if (analytics.data.range !== range || analytics.data.totalSessions !== 1 || !Array.isArray(analytics.data.weeks)) {
      throw new Error(`Analytics range ${range} did not return the authenticated user's completed workout data.`);
    }
  }
  await expectStatus("/api/v1/metrics/analytics?range=365", 400, { token: accessToken });
  const otherAnalytics = await request("/api/v1/metrics/analytics?range=all", { token: otherAccount.data.accessToken });
  if (otherAnalytics.data.totalSessions !== 0) {
    throw new Error("Cross-account analytics isolation failed: another account saw a workout session.");
  }
  const otherHydrationHistory = await request("/api/v1/metrics/hydration/history?days=7&timeZone=UTC", { token: otherAccount.data.accessToken });
  if (otherHydrationHistory.data.data.some((item) => item.totalMl !== 0 || item.entries !== 0)) {
    throw new Error("Cross-account hydration isolation failed: another account saw hydration records.");
  }

  const exported = await request("/api/v1/auth/export", { token: accessToken });
  if (exported.data.user.id !== userId || !Array.isArray(exported.data.plans) || !Array.isArray(exported.data.workoutSessions)) {
    throw new Error("Account data export did not return expected user and training collections.");
  }

  await request("/api/v1/auth/logout", { method: "POST", body: { refreshToken } });
  await expectStatus("/api/v1/auth/refresh", 401, { method: "POST", body: { refreshToken } });

  await expectStatus("/api/v1/auth/account", 400, {
    method: "DELETE",
    token: otherAccount.data.accessToken,
    body: { confirm: "NOPE" },
  });
  await expectStatus("/api/v1/auth/account", 204, {
    method: "DELETE",
    token: otherAccount.data.accessToken,
    body: { confirm: "DELETE" },
  });
  await expectStatus("/api/v1/auth/me", 404, { token: otherAccount.data.accessToken });

  console.log("OBSIDIAN API smoke tests passed: auth and refresh rotation, profile authorization, catalogue and plans, plan validation, concurrent idempotent workout creation, cross-account isolation, duplicate-set rejection, multi-set persistence, history, workout completion, metrics, and 7/30/90/all-time analytics.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
