import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/require-auth.js";

export const workoutsRouter = Router();

const workoutSchema = z.object({
  planId: z.string().optional(),
  title: z.string().trim().min(2).max(100),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().optional(),
  notes: z.string().max(2000).optional(),
  exercises: z.array(z.object({
    exerciseSlug: z.string().min(2).max(80),
    order: z.number().int().min(0).max(50),
    sets: z.array(z.object({
      setNumber: z.number().int().min(1).max(30),
      reps: z.number().int().min(0).max(100).nullable().optional(),
      weightKg: z.number().min(0).max(1000).nullable().optional(),
      rpe: z.number().min(1).max(10).nullable().optional(),
      completed: z.boolean().default(false),
    })).max(30),
  })).max(50),
});

workoutsRouter.get("/recent", requireAuth, async (req, res) => {
  const sessions = await prisma.workoutSession.findMany({
    where: { userId: req.userId! },
    orderBy: { startedAt: "desc" },
    take: 20,
    include: {
      exercises: {
        orderBy: { order: "asc" },
        include: { exercise: true, sets: { orderBy: { setNumber: "asc" } } },
      },
    },
  });
  res.json({ data: sessions });
});

workoutsRouter.post("/", requireAuth, async (req, res) => {
  const parsed = workoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid workout session", issues: parsed.error.issues });
    return;
  }

  if (parsed.data.planId) {
    const ownedPlan = await prisma.workoutPlan.findFirst({
      where: { id: parsed.data.planId, userId: req.userId! },
      select: { id: true },
    });
    if (!ownedPlan) {
      res.status(404).json({ error: "Workout plan not found" });
      return;
    }
  }

  const slugs = [...new Set(parsed.data.exercises.map((exercise) => exercise.exerciseSlug))];
  const catalogue = await prisma.exercise.findMany({ where: { slug: { in: slugs } }, select: { id: true, slug: true } });
  const bySlug = new Map(catalogue.map((exercise) => [exercise.slug, exercise.id]));
  const missing = slugs.filter((slug) => !bySlug.has(slug));
  if (missing.length) {
    res.status(400).json({ error: "Unknown exercises", missingSlugs: missing });
    return;
  }

  const session = await prisma.workoutSession.create({
    data: {
      userId: req.userId!,
      planId: parsed.data.planId,
      title: parsed.data.title,
      startedAt: new Date(parsed.data.startedAt),
      finishedAt: parsed.data.finishedAt ? new Date(parsed.data.finishedAt) : null,
      notes: parsed.data.notes,
      exercises: {
        create: parsed.data.exercises.map((exercise) => ({
          exerciseId: bySlug.get(exercise.exerciseSlug)!,
          order: exercise.order,
          sets: {
            create: exercise.sets.map((set) => ({
              setNumber: set.setNumber,
              reps: set.reps,
              weightKg: set.weightKg,
              rpe: set.rpe,
              completed: set.completed,
            })),
          },
        })),
      },
    },
    include: {
      exercises: {
        orderBy: { order: "asc" },
        include: { exercise: true, sets: { orderBy: { setNumber: "asc" } } },
      },
    },
  });
  res.status(201).json({ session });
});

workoutsRouter.patch("/:id/finish", requireAuth, async (req, res) => {
  const sessionId = Array.isArray(req.params.id) ? req.params.id.join("") : req.params.id;
  const parsed = z.object({
    finishedAt: z.string().datetime().optional(),
    notes: z.string().max(2000).optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid finish details", issues: parsed.error.issues });
    return;
  }

  const result = await prisma.workoutSession.updateMany({
    where: { id: sessionId, userId: req.userId!, finishedAt: null },
    data: { finishedAt: parsed.data.finishedAt ? new Date(parsed.data.finishedAt) : new Date(), notes: parsed.data.notes },
  });
  if (!result.count) {
    res.status(404).json({ error: "Active workout session not found" });
    return;
  }
  const session = await prisma.workoutSession.findUnique({ where: { id: sessionId } });
  res.json({ session });
});
