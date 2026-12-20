const base = process.env.OBSIDIAN_API_URL ?? "http://127.0.0.1:4000";
const email = `ci+${Date.now()}@obsidian.test`;
const password = "OBSIDIAN-CI-Password-2026!";

async function request(path, { method = "GET", token, body } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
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
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  if (response.status !== expected) {
    throw new Error(`${options.method ?? "GET"} ${path}: expected ${expected}, received ${response.status}`);
  }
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
  if (!exercises.data.data.some((exercise) => exercise.id === "lat-pulldown")) {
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

  const session = await request("/api/v1/workout-sessions", {
    method: "POST",
    token: accessToken,
    body: {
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
    },
  });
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
  const savedRecentSets = recentSessions.data.data[0]?.exercises[0]?.sets ?? [];
  if (savedRecentSets.length !== 3) throw new Error("Recent workout response did not return all three sets.");

  await request(`/api/v1/workout-sessions/${session.data.session.id}/finish`, {
    method: "PATCH", token: accessToken, body: { finishedAt: new Date().toISOString() },
  });

  await request("/api/v1/metrics/body-weight", {
    method: "POST", token: accessToken, body: { weightKg: 80.2 },
  });
  await request("/api/v1/metrics/hydration", {
    method: "POST", token: accessToken, body: { amountMl: 250 },
  });

  const summary = await request("/api/v1/metrics/summary", { token: accessToken });
  if (summary.data.sessionsLast7Days !== 1 || summary.data.latestWeightKg !== 80.2) {
    throw new Error("Metrics summary did not include the recorded workout and body weight.");
  }

  await request("/api/v1/auth/logout", { method: "POST", body: { refreshToken } });
  await expectStatus("/api/v1/auth/refresh", 401, { method: "POST", body: { refreshToken } });

  console.log("OBSIDIAN API smoke tests passed: auth, rotation, profile, catalogue, templates, custom plans, multi-set workout persistence, hydration and body-weight metrics.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
