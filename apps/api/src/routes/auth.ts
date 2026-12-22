import { Router } from "express";
import type { Provider } from "@prisma/client";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { prisma } from "../lib/prisma.js";
import { hashRefreshToken, issueTokenPair, createAccessToken, rotateRefreshSession } from "../lib/auth-tokens.js";
import { requireAuth } from "../middleware/require-auth.js";
import { verifyAppleIdentity, verifyGoogleIdentity, type VerifiedIdentity } from "../lib/oauth.js";

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many attempts. Please try again later." },
});

const registerSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128),
  displayName: z.string().trim().min(1).max(60).optional(),
  goal: z.enum(["HYPERTROPHY", "STRENGTH", "FAT_LOSS", "GENERAL_FITNESS"]).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(40).max(200),
});

authRouter.post("/register", authLimiter, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid registration details", issues: parsed.error.issues });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const exists = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (exists) {
    res.status(409).json({ error: "An account with this email already exists" });
    return;
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      profile: {
        create: {
          displayName: parsed.data.displayName,
          goal: parsed.data.goal ?? "GENERAL_FITNESS",
        },
      },
    },
    select: { id: true, email: true, createdAt: true, profile: true },
  });

  const tokens = await issueTokenPair(user.id);
  res.status(201).json({ user, ...tokens });
});

authRouter.post("/login", authLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid email or password" });
    return;
  }

  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email.toLowerCase() },
    select: { id: true, email: true, passwordHash: true, createdAt: true, profile: true },
  });

  if (!user?.passwordHash || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const tokens = await issueTokenPair(user.id);
  res.json({
    user: { id: user.id, email: user.email, createdAt: user.createdAt, profile: user.profile },
    ...tokens,
  });
});

authRouter.post("/refresh", async (req, res) => {
  const parsed = refreshSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(401).json({ error: "Invalid refresh session" });
    return;
  }

  const tokenHash = hashRefreshToken(parsed.data.refreshToken);
  const session = await prisma.authSession.findUnique({ where: { refreshTokenHash: tokenHash } });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    res.status(401).json({ error: "Refresh session expired or revoked" });
    return;
  }

  const nextRefresh = await rotateRefreshSession(session.id, session.userId);
  if (!nextRefresh) {
    res.status(401).json({ error: "Refresh session has already been used" });
    return;
  }

  res.json({
    accessToken: createAccessToken(session.userId),
    ...nextRefresh,
    tokenType: "Bearer",
    expiresIn: 900,
  });
});

authRouter.post("/logout", async (req, res) => {
  const parsed = refreshSchema.safeParse(req.body);
  if (parsed.success) {
    await prisma.authSession.updateMany({
      where: { refreshTokenHash: hashRefreshToken(parsed.data.refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  res.status(204).send();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.userId },
    select: { id: true, email: true, createdAt: true, profile: true },
  });
  if (!user) {
    res.status(404).json({ error: "Account not found" });
    return;
  }
  res.json({ user });
});


const socialSchema = z.object({
  identityToken: z.string().min(100).max(12000),
});

async function findOrCreateProviderUser(identity: VerifiedIdentity) {
  const selectUser = { id: true, email: true, createdAt: true, profile: true } as const;
  const existingIdentity = await prisma.authIdentity.findUnique({
    where: {
      provider_providerSubject: {
        provider: identity.provider as Provider,
        providerSubject: identity.subject,
      },
    },
    select: { user: { select: selectUser } },
  });
  if (existingIdentity) return existingIdentity.user;

  if (!identity.email || !identity.emailVerified) {
    throw new Error("VERIFIED_EMAIL_REQUIRED");
  }

  const existingUser = await prisma.user.findUnique({
    where: { email: identity.email },
    select: { id: true },
  });

  if (existingUser) {
    await prisma.authIdentity.create({
      data: {
        userId: existingUser.id,
        provider: identity.provider as Provider,
        providerSubject: identity.subject,
      },
    });
    return prisma.user.findUniqueOrThrow({
      where: { id: existingUser.id },
      select: selectUser,
    });
  }

  return prisma.user.create({
    data: {
      email: identity.email,
      identities: {
        create: {
          provider: identity.provider as Provider,
          providerSubject: identity.subject,
        },
      },
      profile: {
        create: {
          displayName: identity.displayName ?? undefined,
          goal: "GENERAL_FITNESS",
        },
      },
    },
    select: selectUser,
  });
}

authRouter.post("/google", authLimiter, async (req, res) => {
  const parsed = socialSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "A valid Google identity token is required" });
    return;
  }

  try {
    const identity = await verifyGoogleIdentity(parsed.data.identityToken);
    const user = await findOrCreateProviderUser(identity);
    const tokens = await issueTokenPair(user.id);
    res.json({ user, ...tokens });
  } catch (error) {
    if (error instanceof Error && error.message === "GOOGLE_SIGN_IN_NOT_CONFIGURED") {
      res.status(503).json({ error: "Google Sign-In has not been configured for this app yet" });
      return;
    }
    if (error instanceof Error && error.message === "VERIFIED_EMAIL_REQUIRED") {
      res.status(401).json({ error: "Google must provide a verified email for first-time sign-in" });
      return;
    }
    res.status(401).json({ error: "Google identity token is invalid or expired" });
  }
});

authRouter.post("/apple", authLimiter, async (req, res) => {
  const parsed = socialSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "A valid Apple identity token is required" });
    return;
  }

  try {
    const identity = await verifyAppleIdentity(parsed.data.identityToken);
    const user = await findOrCreateProviderUser(identity);
    const tokens = await issueTokenPair(user.id);
    res.json({ user, ...tokens });
  } catch (error) {
    if (error instanceof Error && error.message === "APPLE_SIGN_IN_NOT_CONFIGURED") {
      res.status(503).json({ error: "Apple Sign-In has not been configured for this app yet" });
      return;
    }
    if (error instanceof Error && error.message === "VERIFIED_EMAIL_REQUIRED") {
      res.status(401).json({ error: "Apple must provide a verified email on first-time sign-in" });
      return;
    }
    res.status(401).json({ error: "Apple identity token is invalid or expired" });
  }
});

authRouter.get("/export", requireAuth, async (req, res) => {
  const userId = req.userId!;
  const [user, plans, workoutSessions, bodyWeights, waterLogs, activities] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        createdAt: true,
        updatedAt: true,
        profile: true,
        identities: { select: { provider: true, createdAt: true } },
      },
    }),
    prisma.workoutPlan.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      include: {
        days: {
          orderBy: { weekday: "asc" },
          include: {
            exercises: {
              orderBy: { order: "asc" },
              include: { exercise: { select: { slug: true, name: true, equipment: true } } },
            },
          },
        },
      },
    }),
    prisma.workoutSession.findMany({
      where: { userId },
      orderBy: { startedAt: "asc" },
      include: {
        exercises: {
          orderBy: { order: "asc" },
          include: {
            exercise: { select: { slug: true, name: true, equipment: true } },
            sets: { orderBy: { setNumber: "asc" } },
          },
        },
      },
    }),
    prisma.bodyWeight.findMany({ where: { userId }, orderBy: { measuredAt: "asc" } }),
    prisma.waterLog.findMany({ where: { userId }, orderBy: { loggedAt: "asc" } }),
    prisma.stravaActivity.findMany({
      where: { userId },
      orderBy: { startDate: "asc" },
      select: {
        id: true,
        stravaActivityId: true,
        source: true,
        sourceUrl: true,
        name: true,
        sportType: true,
        startDate: true,
        distanceMeters: true,
        movingTimeSeconds: true,
        elapsedTimeSeconds: true,
        averageSpeedMps: true,
        maxSpeedMps: true,
        totalElevationGainM: true,
        averageHeartrateBpm: true,
        maxHeartrateBpm: true,
        caloriesKcal: true,
        importedAt: true,
      },
    }),
  ]);

  if (!user) {
    res.status(404).json({ error: "Account not found" });
    return;
  }

  res.json({
    exportedAt: new Date().toISOString(),
    user,
    plans,
    workoutSessions,
    bodyWeights,
    waterLogs,
    activities,
  });
});

const deleteAccountSchema = z.object({
  confirm: z.literal("DELETE"),
});

authRouter.delete("/account", requireAuth, async (req, res) => {
  const parsed = deleteAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Send { "confirm": "DELETE" } to permanently delete your account.' });
    return;
  }

  const deleted = await prisma.user.deleteMany({ where: { id: req.userId! } });
  if (deleted.count === 0) {
    res.status(404).json({ error: "Account not found" });
    return;
  }
  res.status(204).send();
});
