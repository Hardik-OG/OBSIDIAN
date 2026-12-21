import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { StravaActivitySource } from "@prisma/client";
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

type OAuthTarget = { platform: "mobile" } | { platform: "web"; origin: string };

function configuredWebOrigins(): Set<string> {
  const origins = new Set<string>();
  const configured = [process.env.CORS_ORIGIN ?? "", process.env.CORS_ORIGIN_ADDITIONAL ?? ""]
    .join(",");
  for (const entry of configured.split(",").map((item) => item.trim()).filter(Boolean)) {
    if (entry === "*") continue;
    try {
      const url = new URL(entry);
      if ((url.protocol === "http:" || url.protocol === "https:") && url.origin === entry.replace(/\/$/, "")) {
        origins.add(url.origin);
      }
    } catch {
      // Invalid CORS entries are not valid OAuth redirect targets.
    }
  }
  return origins;
}

function createOAuthState(target: OAuthTarget): string {
  const nonce = randomBytes(32).toString("base64url");
  return target.platform === "mobile"
    ? `m.${nonce}`
    : `w.${Buffer.from(target.origin, "utf8").toString("base64url")}.${nonce}`;
}

function oauthTargetFromState(value: string): OAuthTarget | null {
  const parts = value.split(".");
  if (parts[0] === "m" && parts.length === 2 && /^[A-Za-z0-9_-]{43}$/.test(parts[1])) {
    return { platform: "mobile" };
  }
  if (parts[0] !== "w" || parts.length !== 3 || !/^[A-Za-z0-9_-]{43}$/.test(parts[2])) return null;

  try {
    const origin = Buffer.from(parts[1], "base64url").toString("utf8");
    if (Buffer.from(origin, "utf8").toString("base64url") !== parts[1]) return null;
    const parsed = new URL(origin);
    if (parsed.origin !== origin || !configuredWebOrigins().has(origin)) return null;
    return { platform: "web", origin };
  } catch {
    return null;
  }
}

function callbackRedirect(target: OAuthTarget, status: string): string {
  if (target.platform === "mobile") {
    const url = new URL("obsidian://strava-connected");
    url.searchParams.set("status", status);
    return url.toString();
  }
  const url = new URL("/", target.origin);
  url.searchParams.set("strava", status);
  return url.toString();
}

function isUniqueConflict(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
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
  const isRefresh = body.grant_type === "refresh_token";
  let response: Response;
  try {
    response = await fetch("https://www.strava.com/api/v3/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: STRAVA_CLIENT_ID,
        client_secret: STRAVA_CLIENT_SECRET,
        ...body,
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new Error(isRefresh ? "STRAVA_REFRESH_TEMPORARY" : "STRAVA_TOKEN_EXCHANGE_FAILED");
  }
  const payload = await response.json().catch(() => ({}));
  if (
    !response.ok ||
    typeof payload.access_token !== "string" ||
    typeof payload.refresh_token !== "string" ||
    typeof payload.expires_at !== "number"
  ) {
    if (isRefresh && response.status === 429) throw new Error("STRAVA_RATE_LIMITED");
    if (isRefresh && isRejectedRefreshToken(payload)) throw new Error("STRAVA_REFRESH_REJECTED");
    throw new Error(isRefresh ? "STRAVA_REFRESH_TEMPORARY" : "STRAVA_TOKEN_EXCHANGE_FAILED");
  }
  return payload as StravaTokenResponse;
}

function isRejectedRefreshToken(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null) return false;
  const record = payload as Record<string, unknown>;
  if (record.error === "invalid_grant") return true;
  const description = [record.message, record.error_description]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  if (/refresh(?:_token| token).*(?:invalid|expired|revoked)|(?:invalid|expired|revoked).*refresh(?:_token| token)/i.test(description)) {
    return true;
  }
  if (!Array.isArray(record.errors)) return false;
  return record.errors.some((item) => {
    if (typeof item !== "object" || item === null) return false;
    const error = item as Record<string, unknown>;
    const target = `${String(error.resource ?? "")} ${String(error.field ?? "")}`.toLowerCase();
    return target.includes("refresh") && ["invalid", "expired", "revoked"].includes(String(error.code).toLowerCase());
  });
}

async function getFreshConnection(userId: string) {
  const current = await prisma.stravaConnection.findUnique({ where: { userId } });
  if (!current) throw new Error("STRAVA_NOT_CONNECTED");
  if (current.requiresReconnect) throw new Error("STRAVA_RECONNECT_REQUIRED");
  if (current.expiresAt.getTime() > Date.now() + 60_000) return current;

  const result = await prisma.$transaction(async (tx) => {
      // The row lock is shared by every API process using PostgreSQL. Keep the
      // external call bounded so a slow provider cannot pin the connection long.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "StravaConnection" WHERE "userId" = ${userId} FOR UPDATE
      `;
      const connection = locked[0]
        ? await tx.stravaConnection.findUnique({ where: { id: locked[0].id } })
        : null;
      if (!connection) throw new Error("STRAVA_NOT_CONNECTED");
      if (connection.requiresReconnect) throw new Error("STRAVA_RECONNECT_REQUIRED");
      if (connection.expiresAt.getTime() > Date.now() + 60_000) {
        return { kind: "connection" as const, connection };
      }

      let refreshed: StravaTokenResponse;
      try {
        refreshed = await exchangeToken({
          grant_type: "refresh_token",
          refresh_token: decryptStravaToken(connection.refreshTokenEncrypted),
        });
      } catch (error) {
        if (error instanceof Error && error.message === "STRAVA_REFRESH_REJECTED") {
          await tx.stravaConnection.updateMany({
            where: {
              id: connection.id,
              userId,
              refreshTokenEncrypted: connection.refreshTokenEncrypted,
              requiresReconnect: false,
            },
            data: { requiresReconnect: true },
          });
          return { kind: "reconnect-required" as const };
        }
        throw error;
      }

      const saved = await tx.stravaConnection.updateMany({
        where: {
          id: connection.id,
          userId,
          refreshTokenEncrypted: connection.refreshTokenEncrypted,
          requiresReconnect: false,
        },
        data: {
          accessTokenEncrypted: encryptStravaToken(refreshed.access_token),
          refreshTokenEncrypted: encryptStravaToken(refreshed.refresh_token),
          expiresAt: new Date(refreshed.expires_at * 1000),
          scope: refreshed.scope ?? connection.scope,
        },
      });
      if (saved.count !== 1) throw new Error("STRAVA_REFRESH_STATE_CHANGED");
      return {
        kind: "connection" as const,
        connection: await tx.stravaConnection.findUniqueOrThrow({ where: { id: connection.id } }),
      };
    }, { maxWait: 5_000, timeout: 15_000 });
  if (result.kind === "reconnect-required") throw new Error("STRAVA_RECONNECT_REQUIRED");
  return result.connection;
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
    create: { userId, connectionId, source: StravaActivitySource.STRAVA_API, ...data },
    update: { connectionId, source: StravaActivitySource.STRAVA_API, ...data, importedAt: new Date() },
  });
}

function handleStravaError(error: unknown, res: import("express").Response) {
  const code = error instanceof Error ? error.message : "STRAVA_UNKNOWN_ERROR";
  const databaseCode = typeof error === "object" && error !== null && "code" in error
    ? String(error.code)
    : "";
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
  } else if (code === "STRAVA_RECONNECT_REQUIRED") {
    res.status(401).json({ error: "Strava authorization needs to be reconnected. Please connect your account again." });
  } else if (code === "STRAVA_REFRESH_TEMPORARY" || code === "STRAVA_REFRESH_STATE_CHANGED" || databaseCode === "P2028") {
    res.status(503).json({ error: "Strava token refresh is temporarily unavailable. Please try again." });
  } else if (code === "STRAVA_ACCOUNT_CONFLICT") {
    res.status(409).json({ error: "This Strava account is already connected to another OBSIDIAN account." });
  } else if (code === "STRAVA_ACTIVITY_DATA_INCOMPLETE") {
    res.status(422).json({ error: "Strava did not return the required activity metrics." });
  } else {
    res.status(502).json({ error: "Strava service request failed. Please try again later." });
  }
}

stravaRouter.get("/connect-url", requireAuth, async (req, res) => {
  try {
    assertStravaConfigured();
    const client = z.enum(["mobile", "web"]).default("mobile").safeParse(req.query.client);
    if (!client.success) {
      res.status(400).json({ error: "Unsupported Strava authorization client." });
      return;
    }
    let target: OAuthTarget = { platform: "mobile" };
    if (client.data === "web") {
      const origin = req.header("x-obsidian-web-origin") ?? req.header("origin");
      if (!origin || !configuredWebOrigins().has(origin)) {
        res.status(400).json({ error: "This web origin is not configured for Strava authorization." });
        return;
      }
      target = { platform: "web", origin };
    }
    const state = createOAuthState(target);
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
    code: z.string().max(2000).optional(),
    state: z.string().min(20).max(400),
    scope: z.string().max(500).optional(),
    error: z.string().max(100).optional(),
  }).safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid Strava callback parameters." });
    return;
  }

  const target = oauthTargetFromState(parsed.data.state);
  if (!target) {
    res.status(400).json({ error: "Invalid Strava authorization state." });
    return;
  }

  try {
    const hashed = stateHash(parsed.data.state);
    const state = await prisma.stravaOAuthState.findUnique({ where: { stateHash: hashed } });
    if (!state || state.expiresAt <= new Date()) {
      res.redirect(302, callbackRedirect(target, "invalid-state"));
      return;
    }
    const consumed = await prisma.stravaOAuthState.deleteMany({
      where: { id: state.id, stateHash: hashed, expiresAt: { gt: new Date() } },
    });
    if (consumed.count !== 1) {
      res.redirect(302, callbackRedirect(target, "invalid-state"));
      return;
    }

    if (parsed.data.error) {
      res.redirect(302, callbackRedirect(target, "denied"));
      return;
    }
    if (!parsed.data.code?.trim()) {
      res.redirect(302, callbackRedirect(target, "invalid-code"));
      return;
    }

    assertStravaConfigured();
    const token = await exchangeToken({ grant_type: "authorization_code", code: parsed.data.code });
    const granted = token.scope ?? parsed.data.scope ?? "";
    if (!granted.split(",").map((item) => item.trim()).includes(REQUIRED_SCOPE)) {
      res.redirect(302, callbackRedirect(target, "missing-scope"));
      return;
    }
    if (!token.athlete?.id) throw new Error("STRAVA_TOKEN_EXCHANGE_FAILED");

    const athleteId = String(token.athlete.id);
    const connectionData = {
      userId: state.userId,
      athleteId,
      athleteUsername: token.athlete.username ?? null,
      accessTokenEncrypted: encryptStravaToken(token.access_token),
      refreshTokenEncrypted: encryptStravaToken(token.refresh_token),
      expiresAt: new Date(token.expires_at * 1000),
      scope: granted,
    };
    try {
      await prisma.$transaction(async (tx) => {
        const owner = await tx.stravaConnection.findUnique({ where: { athleteId }, select: { userId: true } });
        if (owner && owner.userId !== state.userId) throw new Error("STRAVA_ACCOUNT_CONFLICT");
        const current = await tx.stravaConnection.findUnique({ where: { userId: state.userId } });
        if (current && current.athleteId !== athleteId) {
          await tx.stravaConnection.delete({ where: { userId: state.userId } });
          await tx.stravaConnection.create({ data: connectionData });
          return;
        }
        await tx.stravaConnection.upsert({
          where: { userId: state.userId },
          create: connectionData,
          update: {
            athleteId,
            athleteUsername: connectionData.athleteUsername,
            accessTokenEncrypted: connectionData.accessTokenEncrypted,
            refreshTokenEncrypted: connectionData.refreshTokenEncrypted,
            expiresAt: connectionData.expiresAt,
            scope: granted,
            requiresReconnect: false,
          },
        });
      });
    } catch (error) {
      if (error instanceof Error && error.message === "STRAVA_ACCOUNT_CONFLICT") throw error;
      if (isUniqueConflict(error)) throw new Error("STRAVA_ACCOUNT_CONFLICT");
      throw error;
    }

    res.redirect(302, callbackRedirect(target, "connected"));
  } catch (error) {
    if (error instanceof Error && error.message === "STRAVA_NOT_CONFIGURED") {
      res.redirect(302, callbackRedirect(target, "not-configured"));
      return;
    }
    if (error instanceof Error && error.message === "STRAVA_ACCOUNT_CONFLICT") {
      res.redirect(302, callbackRedirect(target, "account-conflict"));
      return;
    }
    res.redirect(302, callbackRedirect(target, "failed"));
  }
});

stravaRouter.get("/status", requireAuth, async (req, res) => {
  const connection = await prisma.stravaConnection.findUnique({
    where: { userId: req.userId! },
    select: { athleteId: true, athleteUsername: true, connectedAt: true, scope: true, expiresAt: true, requiresReconnect: true },
  });
  res.json({ connected: Boolean(connection), connection });
});

stravaRouter.get("/activities", requireAuth, async (req, res) => {
  const activities = await prisma.stravaActivity.findMany({
    where: { userId: req.userId! },
    orderBy: [{ startDate: { sort: "desc", nulls: "last" } }, { importedAt: "desc" }],
    take: 50,
    select: {
      id: true, userId: true, connectionId: true, stravaActivityId: true, source: true, sourceUrl: true,
      name: true, sportType: true, startDate: true, distanceMeters: true, movingTimeSeconds: true,
      elapsedTimeSeconds: true, averageSpeedMps: true, maxSpeedMps: true, totalElevationGainM: true,
      averageHeartrateBpm: true, maxHeartrateBpm: true, caloriesKcal: true, routePoints: true,
      imageMimeType: true, importedAt: true,
    },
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
