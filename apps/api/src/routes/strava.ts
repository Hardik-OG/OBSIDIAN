import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/require-auth.js";
import { decryptStravaToken, encryptStravaToken } from "../lib/strava-crypto.js";

export const stravaRouter = Router();

const CALLBACK_URI = process.env.STRAVA_REDIRECT_URI;
const STRAVA_CLIENT_ID = process.env.STRAVA_CLIENT_ID;
const STRAVA_CLIENT_SECRET = process.env.STRAVA_CLIENT_SECRET;
const REQUIRED_SCOPE = "activity:read_all";

function assertStravaConfigured(): void {
  if (!CALLBACK_URI || !STRAVA_CLIENT_ID || !STRAVA_CLIENT_SECRET || !process.env.STRAVA_TOKEN_ENCRYPTION_KEY) {
    throw new Error("STRAVA_NOT_CONFIGURED");
  }
}

function stateHash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

type StravaTokenResponse = {
  token_type: string;
  access_token: string;
  refresh_token: string;
  expires_at: number;
  expires_in: number;
  scope?: string;
  athlete?: { id: number; username?: string | null };
};

type StravaActivityPayload = {
  id: number;
  name?: string;
  sport_type?: string;
  start_date?: string;
  distance?: number;
  moving_time?: number;
  elapsed_time?: number;
  average_speed?: number | null;
  max_speed?: number | null;
  total_elevation_gain?: number | null;
  average_heartrate?: number | null;
  max_heartrate?: number | null;
  calories?: number | null;
};

async function exchangeToken(body: Record<string, string>): Promise<StravaTokenResponse> {
  const response = await fetch("https://www.strava.com/api/v3/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: STRAVA_CLIENT_ID,
      client_secret: STRAVA_CLIENT_SECRET,
      ...body,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token || !payload.refresh_token || !payload.expires_at) {
    throw new Error("STRAVA_TOKEN_EXCHANGE_FAILED");
  }
  return payload as StravaTokenResponse;
}

async function getFreshConnection(userId: string) {
  const connection = await prisma.stravaConnection.findUnique({ where: { userId } });
  if (!connection) throw new Error("STRAVA_NOT_CONNECTED");

  if (connection.expiresAt.getTime() > Date.now() + 60_000) return connection;

  const refreshToken = decryptStravaToken(connection.refreshTokenEncrypted);
  const refreshed = await exchangeToken({ grant_type: "refresh_token", refresh_token: refreshToken });

  return prisma.stravaConnection.update({
    where: { userId },
    data: {
      accessTokenEncrypted: encryptStravaToken(refreshed.access_token),
      refreshTokenEncrypted: encryptStravaToken(refreshed.refresh_token),
      expiresAt: new Date(refreshed.expires_at * 1000),
      scope: refreshed.scope ?? connection.scope,
    },
  });
}

async function stravaRequest<T>(connection: { accessTokenEncrypted: string }, path: string): Promise<T> {
  const accessToken = decryptStravaToken(connection.accessTokenEncrypted);
  const response = await fetch(`https://www.strava.com/api/v3${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (response.status === 401) throw new Error("STRAVA_TOKEN_REJECTED");
  if (response.status === 403) throw new Error("STRAVA_SCOPE_OR_ACCESS_DENIED");
  if (response.status === 429) throw new Error("STRAVA_RATE_LIMITED");
  if (!response.ok) throw new Error("STRAVA_API_REQUEST_FAILED");
  return response.json() as Promise<T>;
}

function activityData(activity: StravaActivityPayload) {
  if (!activity.id || !activity.start_date || typeof activity.distance !== "number" ||
      typeof activity.moving_time !== "number" || typeof activity.elapsed_time !== "number") {
    throw new Error("STRAVA_ACTIVITY_DATA_INCOMPLETE");
  }
  return {
    stravaActivityId: String(activity.id),
    name: activity.name?.slice(0, 120) || "Strava activity",
    sportType: activity.sport_type ?? null,
    startDate: new Date(activity.start_date),
    distanceMeters: activity.distance,
    movingTimeSeconds: activity.moving_time,
    elapsedTimeSeconds: activity.elapsed_time,
    averageSpeedMps: activity.average_speed ?? null,
    maxSpeedMps: activity.max_speed ?? null,
    totalElevationGainM: activity.total_elevation_gain ?? null,
    averageHeartrateBpm: activity.average_heartrate ?? null,
    maxHeartrateBpm: activity.max_heartrate ?? null,
    caloriesKcal: activity.calories ?? null,
  };
}

async function upsertActivity(userId: string, connectionId: string, activity: StravaActivityPayload) {
  const data = activityData(activity);
  return prisma.stravaActivity.upsert({
    where: { userId_stravaActivityId: { userId, stravaActivityId: data.stravaActivityId } },
    create: { userId, connectionId, ...data },
    update: { connectionId, ...data, importedAt: new Date() },
  });
}

function handleStravaError(error: unknown, res: import("express").Response) {
  const code = error instanceof Error ? error.message : "STRAVA_UNKNOWN_ERROR";
  if (code === "STRAVA_NOT_CONFIGURED") {
    res.status(503).json({ error: "Strava integration is not configured by the app administrator yet." });
  } else if (code === "STRAVA_NOT_CONNECTED") {
    res.status(409).json({ error: "Connect your Strava account first." });
  } else if (code === "STRAVA_SCOPE_OR_ACCESS_DENIED") {
    res.status(403).json({ error: "Strava did not grant activity access. Reconnect and approve activity read access." });
  } else if (code === "STRAVA_RATE_LIMITED") {
    res.status(429).json({ error: "Strava rate limit reached. Please try syncing later." });
  } else if (code === "STRAVA_TOKEN_REJECTED") {
    res.status(401).json({ error: "Strava authorization has expired. Please reconnect your account." });
  } else if (code === "STRAVA_ACTIVITY_DATA_INCOMPLETE") {
    res.status(422).json({ error: "Strava did not return the required activity metrics." });
  } else {
    res.status(502).json({ error: "Strava service request failed. Please try again later." });
  }
}

stravaRouter.get("/connect-url", requireAuth, async (req, res) => {
  try {
    assertStravaConfigured();
    const state = randomBytes(32).toString("base64url");
    await prisma.stravaOAuthState.create({
      data: {
        userId: req.userId!,
        stateHash: stateHash(state),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    const url = new URL("https://www.strava.com/oauth/authorize");
    url.searchParams.set("client_id", STRAVA_CLIENT_ID!);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", CALLBACK_URI!);
    url.searchParams.set("approval_prompt", "auto");
    url.searchParams.set("scope", REQUIRED_SCOPE);
    url.searchParams.set("state", state);
    res.json({ authorizationUrl: url.toString() });
  } catch (error) {
    handleStravaError(error, res);
  }
});

stravaRouter.get("/callback", async (req, res) => {
  const parsed = z.object({
    code: z.string().min(1).max(2000),
    state: z.string().min(20).max(200),
    scope: z.string().optional(),
    error: z.string().optional(),
  }).safeParse(req.query);

  const appRedirect = (status: string) => `obsidian://strava-connected?status=${encodeURIComponent(status)}`;

  if (!parsed.success || parsed.data.error) {
    res.redirect(302, appRedirect("denied"));
    return;
  }

  try {
    assertStravaConfigured();
    const hashed = stateHash(parsed.data.state);
    const state = await prisma.stravaOAuthState.findUnique({ where: { stateHash: hashed } });
    if (!state || state.expiresAt <= new Date()) {
      res.redirect(302, appRedirect("invalid-state"));
      return;
    }
    await prisma.stravaOAuthState.delete({ where: { id: state.id } });

    const token = await exchangeToken({ grant_type: "authorization_code", code: parsed.data.code });
    const granted = token.scope ?? parsed.data.scope ?? "";
    if (!granted.split(",").map((item) => item.trim()).includes(REQUIRED_SCOPE)) {
      res.redirect(302, appRedirect("missing-scope"));
      return;
    }
    if (!token.athlete?.id) throw new Error("STRAVA_TOKEN_EXCHANGE_FAILED");

    await prisma.stravaConnection.upsert({
      where: { userId: state.userId },
      create: {
        userId: state.userId,
        athleteId: String(token.athlete.id),
        athleteUsername: token.athlete.username ?? null,
        accessTokenEncrypted: encryptStravaToken(token.access_token),
        refreshTokenEncrypted: encryptStravaToken(token.refresh_token),
        expiresAt: new Date(token.expires_at * 1000),
        scope: granted,
      },
      update: {
        athleteId: String(token.athlete.id),
        athleteUsername: token.athlete.username ?? null,
        accessTokenEncrypted: encryptStravaToken(token.access_token),
        refreshTokenEncrypted: encryptStravaToken(token.refresh_token),
        expiresAt: new Date(token.expires_at * 1000),
        scope: granted,
      },
    });

    res.redirect(302, appRedirect("connected"));
  } catch (error) {
    if (error instanceof Error && error.message === "STRAVA_NOT_CONFIGURED") {
      res.redirect(302, appRedirect("not-configured"));
      return;
    }
    res.redirect(302, appRedirect("failed"));
  }
});

stravaRouter.get("/status", requireAuth, async (req, res) => {
  const connection = await prisma.stravaConnection.findUnique({
    where: { userId: req.userId! },
    select: { athleteId: true, athleteUsername: true, connectedAt: true, scope: true, expiresAt: true },
  });
  res.json({ connected: Boolean(connection), connection });
});

stravaRouter.get("/activities", requireAuth, async (req, res) => {
  const activities = await prisma.stravaActivity.findMany({
    where: { userId: req.userId! },
    orderBy: { startDate: "desc" },
    take: 50,
  });
  res.json({ data: activities });
});

stravaRouter.post("/sync", requireAuth, async (req, res) => {
  try {
    const connection = await getFreshConnection(req.userId!);
    const activities = await stravaRequest<StravaActivityPayload[]>(
      connection,
      "/athlete/activities?per_page=30&page=1",
    );
    const imported = [];
    for (const activity of activities) {
      // The summary endpoint can omit some optional detail fields, but required metrics are present.
      imported.push(await upsertActivity(req.userId!, connection.id, activity));
    }
    res.json({ importedCount: imported.length, data: imported });
  } catch (error) {
    handleStravaError(error, res);
  }
});

stravaRouter.post("/import", requireAuth, async (req, res) => {
  const parsed = z.object({ url: z.string().url().max(2000) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Share a valid Strava activity URL." });
    return;
  }

  const sharedUrl = new URL(parsed.data.url);
  if (!["strava.com", "www.strava.com", "m.strava.com"].includes(sharedUrl.hostname)) {
    res.status(400).json({ error: "Only Strava activity links are supported." });
    return;
  }
  const match = sharedUrl.pathname.match(/^\/activities\/(\d+)(?:\/|$)/);
  if (!match) {
    res.status(400).json({ error: "The shared link must point to a Strava activity." });
    return;
  }

  try {
    const connection = await getFreshConnection(req.userId!);
    const activity = await stravaRequest<StravaActivityPayload>(connection, `/activities/${match[1]}`);
    const imported = await upsertActivity(req.userId!, connection.id, activity);
    res.status(201).json({ activity: imported });
  } catch (error) {
    handleStravaError(error, res);
  }
});

stravaRouter.delete("/disconnect", requireAuth, async (req, res) => {
  await prisma.stravaConnection.deleteMany({ where: { userId: req.userId! } });
  res.status(204).send();
});
