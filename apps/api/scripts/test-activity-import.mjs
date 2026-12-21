import assert from "node:assert/strict";
import { test } from "node:test";

const runId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const emailA = `activity-import-${runId}-a@obsidian.test`;
const emailB = `activity-import-${runId}-b@obsidian.test`;
const gpx = `<?xml version="1.0"?><gpx version="1.1"><trk><name>Shared River Run</name><type>Run</type><trkseg><trkpt lat="51.5000" lon="-0.1000"><ele>12</ele><time>2026-05-04T10:00:00Z</time></trkpt><trkpt lat="51.5005" lon="-0.1000"><ele>16</ele><time>2026-05-04T10:00:30Z</time></trkpt></trkseg></trk></gpx>`;

test("authenticated activity imports persist privately and appear in shared history", async () => {
  process.env.AUTH_ACCESS_SECRET ??= "obsidian-activity-import-test-secret-2026-0123456789";
  const [{ createApp }, { prisma }] = await Promise.all([
    import("../dist/app.js"),
    import("../dist/lib/prisma.js"),
  ]);
  const server = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const createdEmails = [emailA, emailB];

  async function request(path, { method = "GET", token, body, contentType = "application/json" } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (contentType && body) headers["Content-Type"] = contentType;
    return fetch(`${base}${path}`, { method, headers, ...(body ? { body } : {}) });
  }

  async function register(email) {
    const response = await request("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password: "local-test-password-123", displayName: "Import Test" }),
    });
    assert.equal(response.status, 201);
    return (await response.json()).accessToken;
  }

  function multipart(text, track, image) {
    const data = new FormData();
    if (text) data.append("sharedText", text);
    if (track) data.append("track", new Blob([track.bytes], { type: track.mime }), track.name);
    if (image) data.append("image", new Blob([image.bytes], { type: image.mime }), image.name);
    return data;
  }

  try {
    const tokenA = await register(emailA);
    const tokenB = await register(emailB);
    assert.equal((await request("/api/v1/activity-imports/preview", {
      method: "POST", body: multipart("", { name: "run.gpx", mime: "application/gpx+xml", bytes: gpx }), contentType: null,
    })).status, 401, "uploads require authentication before parsing");

    const previewResponse = await request("/api/v1/activity-imports/preview", {
      method: "POST", token: tokenA,
      body: multipart("https://www.strava.com/activities/99887766", { name: "run.gpx", mime: "application/gpx+xml", bytes: gpx }),
      contentType: null,
    });
    assert.equal(previewResponse.status, 200);
    const preview = (await previewResponse.json()).preview;
    assert.equal(preview.source, "ACTIVITY_FILE");
    assert.equal(preview.sourceUrl, "https://www.strava.com/activities/99887766");
    assert.equal(preview.name, "Shared River Run");
    assert.equal(preview.routePoints.length, 2);
    assert.ok(preview.distanceMeters > 50);
    assert.equal(preview.duplicate, false);

    const firstImport = await request("/api/v1/activity-imports", {
      method: "POST", token: tokenA,
      body: multipart("https://www.strava.com/activities/99887766", { name: "run.gpx", mime: "application/gpx+xml", bytes: gpx }),
      contentType: null,
    });
    assert.equal(firstImport.status, 201);
    const firstPayload = await firstImport.json();
    assert.equal(firstPayload.duplicate, false);
    const duplicatePreview = await request("/api/v1/activity-imports/preview", {
      method: "POST", token: tokenA,
      body: multipart("https://www.strava.com/activities/99887766", { name: "run.gpx", mime: "application/gpx+xml", bytes: gpx }),
      contentType: null,
    });
    assert.equal((await duplicatePreview.json()).preview.duplicate, true);
    const duplicateImport = await request("/api/v1/activity-imports", {
      method: "POST", token: tokenA,
      body: multipart("https://www.strava.com/activities/99887766", { name: "run.gpx", mime: "application/gpx+xml", bytes: gpx }),
      contentType: null,
    });
    assert.equal(duplicateImport.status, 200);
    assert.equal((await duplicateImport.json()).duplicate, true);
    const simultaneousDuplicates = await Promise.all([0, 1].map(() => request("/api/v1/activity-imports", {
      method: "POST", token: tokenA,
      body: multipart("https://www.strava.com/activities/99887766", { name: "run.gpx", mime: "application/gpx+xml", bytes: gpx }),
      contentType: null,
    })));
    assert.deepEqual(simultaneousDuplicates.map((response) => response.status).sort(), [200, 200]);
    const userAId = (await prisma.user.findUnique({ where: { email: emailA }, select: { id: true } })).id;
    assert.equal(await prisma.stravaActivity.count({ where: { userId: userAId, stravaActivityId: "99887766" } }), 1);

    const historyA = await request("/api/v1/strava/activities", { token: tokenA });
    const historyPayload = await historyA.json();
    assert.equal(historyPayload.data.length, 1);
    assert.equal(historyPayload.data[0].id, firstPayload.activity.id);
    assert.equal(historyPayload.data[0].source, "ACTIVITY_FILE");
    assert.equal(historyPayload.data[0].connectionId, null);
    assert.equal(historyPayload.data[0].routePoints.length, 2);
    assert.equal(JSON.stringify(historyPayload).includes("imageData"), false);
    assert.equal((await (await request("/api/v1/strava/activities", { token: tokenB })).json()).data.length, 0);
    const sameActivityForOtherAccount = await request("/api/v1/activity-imports", {
      method: "POST", token: tokenB,
      body: multipart("https://www.strava.com/activities/99887766", { name: "run.gpx", mime: "application/gpx+xml", bytes: gpx }),
      contentType: null,
    });
    assert.equal(sameActivityForOtherAccount.status, 201);
    assert.notEqual((await sameActivityForOtherAccount.json()).activity.id, firstPayload.activity.id);
    assert.equal((await (await request("/api/v1/strava/activities", { token: tokenB })).json()).data.length, 1);

    const urlOnly = await request("/api/v1/activity-imports", {
      method: "POST", token: tokenA,
      body: multipart("A Strava activity https://www.strava.com/activities/11223344", null, null),
      contentType: null,
    });
    assert.equal(urlOnly.status, 201);
    const urlPayload = (await urlOnly.json()).activity;
    assert.equal(urlPayload.source, "STRAVA_SHARE");
    assert.equal(urlPayload.sourceUrl, "https://www.strava.com/activities/11223344");
    assert.equal(urlPayload.distanceMeters, null);
    assert.equal(urlPayload.startDate, null);

    const untrustedUrl = await request("/api/v1/activity-imports", {
      method: "POST", token: tokenA,
      body: multipart("https://example.com/activities/44", null, null), contentType: null,
    });
    assert.equal(untrustedUrl.status, 400);
    const invalidFile = await request("/api/v1/activity-imports/preview", {
      method: "POST", token: tokenA,
      body: multipart("", { name: "track.csv", mime: "text/csv", bytes: "not a track" }), contentType: null,
    });
    assert.equal(invalidFile.status, 400);
    const oversized = await request("/api/v1/activity-imports/preview", {
      method: "POST", token: tokenA,
      body: multipart("", { name: "large.fit", mime: "application/octet-stream", bytes: new Uint8Array(10 * 1024 * 1024 + 1) }), contentType: null,
    });
    assert.equal(oversized.status, 413);

    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lJ8AAAAASUVORK5CYII=", "base64");
    const imageImport = await request("/api/v1/activity-imports", {
      method: "POST", token: tokenA,
      body: multipart("https://www.strava.com/activities/55667788", null, { name: "activity.png", mime: "image/png", bytes: png }),
      contentType: null,
    });
    assert.equal(imageImport.status, 201);
    const imageActivity = (await imageImport.json()).activity;
    assert.equal(imageActivity.imageMimeType, "image/png");
    assert.equal((await request(`/api/v1/activity-imports/${imageActivity.id}/image`, { token: tokenB })).status, 404);
    assert.equal((await request(`/api/v1/activity-imports/${imageActivity.id}/image`)).status, 401);
    const ownerImage = await request(`/api/v1/activity-imports/${imageActivity.id}/image`, { token: tokenA });
    assert.equal(ownerImage.status, 200);
    assert.equal(ownerImage.headers.get("content-type"), "image/png");
    assert.equal(ownerImage.headers.get("cache-control"), "private, no-store");

    assert.equal(await prisma.stravaActivity.count({ where: { userId: firstPayload.activity.userId } }), 3);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    await prisma.$disconnect();
  }
});
