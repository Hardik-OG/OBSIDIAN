import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../dist/app.js";

const seededCatalogue = [
  { slug: "bench-press", name: "Barbell Bench Press", primaryMuscles: ["Chest"], secondaryMuscles: ["Triceps", "Front delts"], equipment: "Barbell" },
  { slug: "squat", name: "Barbell Back Squat", primaryMuscles: ["Quads"], secondaryMuscles: ["Glutes", "Core"], equipment: "Barbell" },
  { slug: "db-curl", name: "Dumbbell Curl", primaryMuscles: ["Biceps"], secondaryMuscles: ["Forearms"], equipment: "Dumbbell" },
  { slug: "face-pull", name: "Face Pull", primaryMuscles: ["Rear delts"], secondaryMuscles: ["Traps", "Rotator cuff"], equipment: "Cable" },
  { slug: "incline-db-press", name: "Incline Dumbbell Press", primaryMuscles: ["Upper chest"], secondaryMuscles: ["Triceps", "Front delts"], equipment: "Dumbbell" },
  { slug: "lat-pulldown", name: "Lat Pulldown", primaryMuscles: ["Lats"], secondaryMuscles: ["Biceps", "Upper back"], equipment: "Cable" },
  { slug: "leg-press", name: "Leg Press", primaryMuscles: ["Quads"], secondaryMuscles: ["Glutes"], equipment: "Machine" },
  { slug: "overhead-press", name: "Overhead Press", primaryMuscles: ["Shoulders"], secondaryMuscles: ["Triceps", "Core"], equipment: "Barbell" },
  { slug: "plank", name: "Plank", primaryMuscles: ["Core"], secondaryMuscles: ["Shoulders"], equipment: "Bodyweight" },
  { slug: "rdl", name: "Romanian Deadlift", primaryMuscles: ["Hamstrings"], secondaryMuscles: ["Glutes", "Back"], equipment: "Barbell" },
  { slug: "seated-row", name: "Seated Cable Row", primaryMuscles: ["Mid back"], secondaryMuscles: ["Lats", "Biceps"], equipment: "Cable" },
  { slug: "calf-raise", name: "Standing Calf Raise", primaryMuscles: ["Calves"], secondaryMuscles: [], equipment: "Machine" },
];
const productionWebOrigin = "https://obsidian-n4pzs1aii-hardik-ogs-projects.vercel.app";
const retainedWebOrigin = "https://previous-web.example";

async function startTestServer(app) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
}

describe("OBSIDIAN API reliability", () => {
  let server;
  let baseUrl;
  let shouldFailExercises = false;

  before(async () => {
    const originalCorsOrigin = process.env.CORS_ORIGIN;
    const originalAdditionalCorsOrigin = process.env.CORS_ORIGIN_ADDITIONAL;
    process.env.CORS_ORIGIN = `http://localhost:5173/, ${retainedWebOrigin}/,  `;
    process.env.CORS_ORIGIN_ADDITIONAL = `${productionWebOrigin}/,  `;
    const app = createApp({
      listExercises: async () => {
        if (shouldFailExercises) {
          throw new Error("Simulated Prisma connection failure: secret-dsn");
        }
        return seededCatalogue;
      },
    });
    if (originalCorsOrigin === undefined) delete process.env.CORS_ORIGIN;
    else process.env.CORS_ORIGIN = originalCorsOrigin;
    if (originalAdditionalCorsOrigin === undefined) delete process.env.CORS_ORIGIN_ADDITIONAL;
    else process.env.CORS_ORIGIN_ADDITIONAL = originalAdditionalCorsOrigin;
    assert.equal(app.get("trust proxy"), 1);
    ({ server, baseUrl } = await startTestServer(app));
  });

  after(async () => {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it("GET /api/v1/exercises returns all 12 exercises with compatible fields and deterministic order", async () => {
    shouldFailExercises = false;
    const response = await fetch(`${baseUrl}/api/v1/exercises`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.length, 12);

    const first = body.data[0];
    assert.equal(first.id, "bench-press");
    assert.equal(first.name, "Barbell Bench Press");
    assert.deepEqual(first.muscles, ["Chest", "Triceps", "Front delts"]);
    assert.equal(first.equipment, "Barbell");

    const slugs = body.data.map((item) => item.id);
    assert.ok(slugs.includes("lat-pulldown"));
    assert.ok(slugs.includes("plank"));
    assert.ok(slugs.includes("rdl"));
  });

  it("allows the production web origin on login and registration preflight requests", async () => {
    for (const path of ["/api/v1/auth/login", "/api/v1/auth/register"]) {
      const response = await fetch(`${baseUrl}${path}`, {
        method: "OPTIONS",
        headers: {
          Origin: productionWebOrigin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "authorization,content-type",
        },
      });
      assert.equal(response.status, 204);
      assert.equal(response.headers.get("access-control-allow-origin"), productionWebOrigin);
      assert.match(response.headers.get("access-control-allow-methods") ?? "", /POST/i);
      const allowedHeaders = (response.headers.get("access-control-allow-headers") ?? "")
        .toLowerCase().split(",").map((header) => header.trim());
      assert.ok(allowedHeaders.includes("authorization"));
      assert.ok(allowedHeaders.includes("content-type"));
    }

    const retained = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "OPTIONS",
      headers: {
        Origin: retainedWebOrigin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.equal(retained.headers.get("access-control-allow-origin"), retainedWebOrigin);
  });

  it("does not grant CORS access to an unknown origin", async () => {
    const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://unknown.example",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  });

  it("returns centralized 500 JSON without leaking internal error details or stack traces", async () => {
    shouldFailExercises = true;
    const response = await fetch(`${baseUrl}/api/v1/exercises`);
    shouldFailExercises = false;
    assert.equal(response.status, 500);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    const text = await response.text();
    assert.equal(text, JSON.stringify({ error: "Internal server error" }));
    assert.ok(!text.includes("secret-dsn"));
    assert.ok(!text.includes("at "));
  });

  it("returns 400 JSON for malformed JSON bodies", async () => {
    const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "198.51.100.5",
      },
      body: "{bad json",
    });
    assert.equal(response.status, 400);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    const body = await response.json();
    assert.deepEqual(body, { error: "Invalid JSON request body" });
  });

  it("returns 413 JSON for payloads exceeding 100kb", async () => {
    const oversized = JSON.stringify({ email: "a@b.com", password: "x".repeat(120 * 1024) });
    const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "198.51.100.6",
      },
      body: oversized,
    });
    assert.equal(response.status, 413);
    const body = await response.json();
    assert.deepEqual(body, { error: "Request payload is too large" });
  });

  it("keys auth rate limiting by forwarded client IP when trust proxy is 1", async () => {
    const ipA = "203.0.113.10";
    const ipB = "203.0.113.11";

    for (let i = 0; i < 10; i += 1) {
      const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": ipA,
        },
        body: JSON.stringify({ email: "invalid", password: "" }),
      });
      assert.equal(res.status, 400);
    }

    const blocked = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": ipA,
      },
      body: JSON.stringify({ email: "invalid", password: "" }),
    });
    assert.equal(blocked.status, 429);

    const otherClient = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": ipB,
      },
      body: JSON.stringify({ email: "invalid", password: "" }),
    });
    assert.equal(otherClient.status, 400);
  });
});
