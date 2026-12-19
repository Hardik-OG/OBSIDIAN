import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { prisma } from "../lib/prisma.js";
import { hashRefreshToken, issueTokenPair, createAccessToken, createRefreshSession } from "../lib/auth-tokens.js";
import { requireAuth } from "../middleware/require-auth.js";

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

  const nextRefresh = await createRefreshSession(session.userId);
  await prisma.authSession.update({
    where: { id: session.id },
    data: { revokedAt: new Date() },
  });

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
