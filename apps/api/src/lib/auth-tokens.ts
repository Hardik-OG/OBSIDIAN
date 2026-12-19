import { createHash, randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import { prisma } from "./prisma.js";

const ACCESS_TOKEN_TTL = "15m";
const REFRESH_TOKEN_DAYS = 30;

function accessSecret(): string {
  const value = process.env.AUTH_ACCESS_SECRET;
  if (!value || value.length < 32) {
    throw new Error("AUTH_ACCESS_SECRET must be set to at least 32 characters");
  }
  return value;
}

export function createAccessToken(userId: string): string {
  return jwt.sign({}, accessSecret(), {
    subject: userId,
    issuer: "obsidian-api",
    audience: "obsidian-mobile",
    expiresIn: ACCESS_TOKEN_TTL,
  });
}

export function verifyAccessToken(token: string): string {
  const payload = jwt.verify(token, accessSecret(), {
    issuer: "obsidian-api",
    audience: "obsidian-mobile",
  });
  if (typeof payload === "string" || !payload.sub) {
    throw new Error("Invalid access token payload");
  }
  return payload.sub;
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createRefreshSession(userId: string) {
  const refreshToken = randomBytes(48).toString("base64url");
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000);
  await prisma.authSession.create({
    data: { userId, refreshTokenHash: hashRefreshToken(refreshToken), expiresAt },
  });
  return { refreshToken, refreshExpiresAt: expiresAt };
}

export async function issueTokenPair(userId: string) {
  const accessToken = createAccessToken(userId);
  const session = await createRefreshSession(userId);
  return { accessToken, ...session, tokenType: "Bearer" as const, expiresIn: 900 };
}

export async function rotateRefreshSession(sessionId: string, userId: string) {
  const refreshToken = randomBytes(48).toString("base64url");
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000);
  const now = new Date();

  const rotated = await prisma.$transaction(async (tx) => {
    const claimed = await tx.authSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    if (claimed.count !== 1) return false;

    await tx.authSession.create({
      data: { userId, refreshTokenHash: hashRefreshToken(refreshToken), expiresAt },
    });
    return true;
  });

  return rotated ? { refreshToken, refreshExpiresAt: expiresAt } : null;
}
