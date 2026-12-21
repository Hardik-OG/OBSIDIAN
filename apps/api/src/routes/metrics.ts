import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/require-auth.js";
import { localDateKey, localDayWindow, resolveTimeZone } from "../lib/local-day.js";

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
  const timeZone = resolveTimeZone(req.query.timeZone);
  if (!timeZone) {
    res.status(400).json({ error: "Invalid time zone" });
    return;
  }
  const window = localDayWindow(new Date(), 1, timeZone);
  const logs = await prisma.waterLog.findMany({
    where: { userId: req.userId!, loggedAt: { gte: window.start, lt: window.end } },
    orderBy: { loggedAt: "asc" },
  });
  res.json({ totalMl: logs.reduce((sum, log) => sum + log.amountMl, 0), data: logs, date: window.dayKeys[0] });
});

metricsRouter.get("/hydration/history", requireAuth, async (req, res) => {
  const parsedDays = z.enum(["7", "30", "90"]).safeParse(req.query.days ?? "7");
  const timeZone = resolveTimeZone(req.query.timeZone);
  if (!parsedDays.success) {
    res.status(400).json({ error: "Invalid hydration history range", allowed: ["7", "30", "90"] });
    return;
  }
  if (!timeZone) {
    res.status(400).json({ error: "Invalid time zone" });
    return;
  }
  const days = Number(parsedDays.data);
  const window = localDayWindow(new Date(), days, timeZone);
  const logs = await prisma.waterLog.findMany({
    where: { userId: req.userId!, loggedAt: { gte: window.start, lt: window.end } },
    orderBy: { loggedAt: "asc" },
    select: { amountMl: true, loggedAt: true },
  });
  const totals = new Map(window.dayKeys.map((date) => [date, { totalMl: 0, entries: 0 }]));
  for (const log of logs) {
    const date = localDateKey(log.loggedAt, timeZone);
    const current = totals.get(date);
    if (current) {
      current.totalMl += log.amountMl;
      current.entries += 1;
    }
  }
  res.json({
    range: days,
    timeZone,
    data: window.dayKeys.map((date) => ({ date, ...(totals.get(date) ?? { totalMl: 0, entries: 0 }) })),
  });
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


metricsRouter.get("/analytics", requireAuth, async (req, res) => {
  const requestedRange = req.query.range;
  const allowedRanges = z.enum(["7", "30", "90", "all"]);
  let range: "7" | "30" | "90" | "all" | "84" = "84";
  if (requestedRange !== undefined) {
    const parsedRange = allowedRanges.safeParse(requestedRange);
    if (!parsedRange.success) {
      res.status(400).json({ error: "Invalid analytics range", allowed: ["7", "30", "90", "all"] });
      return;
    }
    range = parsedRange.data;
  }
  const days = range === "all" ? null : Number(range);
  const since = days === null ? null : new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const sessions = await prisma.workoutSession.findMany({
    where: {
      userId: req.userId!,
      ...(since ? { startedAt: { gte: since } } : {}),
      finishedAt: { not: null },
    },
    orderBy: { startedAt: "asc" },
    select: {
      startedAt: true,
      exercises: {
        select: {
          exercise: { select: { slug: true, name: true } },
          sets: {
            where: { completed: true },
            select: { reps: true, weightKg: true, completed: true },
          },
        },
      },
    },
  });

  const weekly = new Map<string, { weekStart: string; totalVolumeKg: number; workingSets: number; sessions: number }>();
  const records = new Map<string, {
    exerciseSlug: string;
    exerciseName: string;
    bestWeightKg: number;
    bestEstimated1RmKg: number;
    reps: number;
    date: string;
  }>();

  for (const session of sessions) {
    const date = new Date(session.startedAt);
    const mondayOffset = (date.getDay() + 6) % 7;
    date.setDate(date.getDate() - mondayOffset);
    date.setHours(0, 0, 0, 0);
    const weekStart = date.toISOString().slice(0, 10);
    const bucket = weekly.get(weekStart) ?? {
      weekStart,
      totalVolumeKg: 0,
      workingSets: 0,
      sessions: 0,
    };
    bucket.sessions += 1;

    for (const exerciseLog of session.exercises) {
      const slug = exerciseLog.exercise.slug;
      for (const set of exerciseLog.sets) {
        if (!set.completed || !set.reps || !set.weightKg || set.weightKg <= 0) continue;
        bucket.totalVolumeKg += set.reps * set.weightKg;
        bucket.workingSets += 1;

        // Epley estimate is shown as a training estimate, not a tested one-rep maximum.
        const estimated1Rm = set.reps <= 12 ? set.weightKg * (1 + set.reps / 30) : set.weightKg;
        const previous = records.get(slug);
        if (!previous || estimated1Rm > previous.bestEstimated1RmKg) {
          records.set(slug, {
            exerciseSlug: slug,
            exerciseName: exerciseLog.exercise.name,
            bestWeightKg: set.weightKg,
            bestEstimated1RmKg: Math.round(estimated1Rm * 10) / 10,
            reps: set.reps,
            date: session.startedAt.toISOString(),
          });
        }
      }
    }
    weekly.set(weekStart, bucket);
  }

  res.json({
    range,
    weeks: [...weekly.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
    personalRecords: [...records.values()].sort((a, b) => b.bestEstimated1RmKg - a.bestEstimated1RmKg),
    totalSessions: sessions.length,
  });
});
