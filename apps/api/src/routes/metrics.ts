import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/require-auth.js";

export const metricsRouter = Router();

const weightSchema = z.object({
  weightKg: z.number().min(20).max(400),
  measuredAt: z.string().datetime().optional(),
});

const waterSchema = z.object({
  amountMl: z.number().int().min(50).max(3000),
  loggedAt: z.string().datetime().optional(),
});

metricsRouter.get("/body-weight", requireAuth, async (req, res) => {
  const entries = await prisma.bodyWeight.findMany({
    where: { userId: req.userId! },
    orderBy: { measuredAt: "desc" },
    take: 120,
  });
  res.json({ data: entries });
});

metricsRouter.post("/body-weight", requireAuth, async (req, res) => {
  const parsed = weightSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body-weight entry", issues: parsed.error.issues });
    return;
  }
  const entry = await prisma.bodyWeight.create({
    data: {
      userId: req.userId!,
      weightKg: parsed.data.weightKg,
      measuredAt: parsed.data.measuredAt ? new Date(parsed.data.measuredAt) : new Date(),
    },
  });
  res.status(201).json({ entry });
});

metricsRouter.get("/hydration/today", requireAuth, async (req, res) => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const logs = await prisma.waterLog.findMany({
    where: { userId: req.userId!, loggedAt: { gte: start, lte: now } },
    orderBy: { loggedAt: "asc" },
  });
  res.json({ totalMl: logs.reduce((sum, log) => sum + log.amountMl, 0), data: logs });
});

metricsRouter.post("/hydration", requireAuth, async (req, res) => {
  const parsed = waterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid hydration entry", issues: parsed.error.issues });
    return;
  }
  const entry = await prisma.waterLog.create({
    data: {
      userId: req.userId!,
      amountMl: parsed.data.amountMl,
      loggedAt: parsed.data.loggedAt ? new Date(parsed.data.loggedAt) : new Date(),
    },
  });
  res.status(201).json({ entry });
});

metricsRouter.get("/summary", requireAuth, async (req, res) => {
  const weekStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [sessions, bodyWeight, water] = await Promise.all([
    prisma.workoutSession.count({ where: { userId: req.userId!, startedAt: { gte: weekStart } } }),
    prisma.bodyWeight.findFirst({ where: { userId: req.userId! }, orderBy: { measuredAt: "desc" } }),
    prisma.waterLog.findMany({ where: { userId: req.userId!, loggedAt: { gte: weekStart } }, select: { amountMl: true } }),
  ]);
  res.json({
    sessionsLast7Days: sessions,
    latestWeightKg: bodyWeight?.weightKg ?? null,
    waterMlLast7Days: water.reduce((sum, entry) => sum + entry.amountMl, 0),
  });
});
