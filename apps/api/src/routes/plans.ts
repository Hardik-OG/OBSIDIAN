import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/require-auth.js";

export const plansRouter = Router();

const planSchema = z.object({
  name: z.string().trim().min(2).max(80),
  days: z.array(z.object({
    weekday: z.number().int().min(0).max(6),
    title: z.string().trim().min(2).max(80),
    exercises: z.array(z.object({
      exerciseSlug: z.string().min(2).max(80),
      order: z.number().int().min(0).max(40),
      targetSets: z.number().int().min(1).max(12).default(3),
      repMin: z.number().int().min(1).max(50).default(8),
      repMax: z.number().int().min(1).max(100).default(12),
      restSeconds: z.number().int().min(15).max(600).default(90),
      supersetKey: z.string().max(20).optional(),
      notes: z.string().max(500).optional(),
    })).max(30),
  })).max(7),
});

plansRouter.get("/", requireAuth, async (req, res) => {
  const plans = await prisma.workoutPlan.findMany({
    where: { userId: req.userId! },
    orderBy: { updatedAt: "desc" },
    include: {
      days: {
        orderBy: { weekday: "asc" },
        include: {
          exercises: {
            orderBy: { order: "asc" },
            include: { exercise: true },
          },
        },
      },
    },
  });
  res.json({ data: plans });
});

plansRouter.post("/", requireAuth, async (req, res) => {
  const parsed = planSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid workout plan", issues: parsed.error.issues });
    return;
  }

  const slugs = [...new Set(parsed.data.days.flatMap((day) => day.exercises.map((exercise) => exercise.exerciseSlug)))];
  const catalogue = await prisma.exercise.findMany({ where: { slug: { in: slugs } }, select: { id: true, slug: true } });
  const bySlug = new Map(catalogue.map((exercise) => [exercise.slug, exercise.id]));
  const missing = slugs.filter((slug) => !bySlug.has(slug));
  if (missing.length) {
    res.status(400).json({ error: "Unknown exercises", missingSlugs: missing });
    return;
  }

  const plan = await prisma.workoutPlan.create({
    data: {
      userId: req.userId!,
      name: parsed.data.name,
      isTemplate: false,
      days: {
        create: parsed.data.days.map((day) => ({
          weekday: day.weekday,
          title: day.title,
          exercises: {
            create: day.exercises.map((exercise) => ({
              exerciseId: bySlug.get(exercise.exerciseSlug)!,
              order: exercise.order,
              targetSets: exercise.targetSets,
              repMin: exercise.repMin,
              repMax: exercise.repMax,
              restSeconds: exercise.restSeconds,
              supersetKey: exercise.supersetKey,
              notes: exercise.notes,
            })),
          },
        })),
      },
    },
    include: {
      days: {
        orderBy: { weekday: "asc" },
        include: { exercises: { orderBy: { order: "asc" }, include: { exercise: true } } },
      },
    },
  });
  res.status(201).json({ plan });
});

plansRouter.post("/templates/ppl-6", requireAuth, async (req, res) => {
  const template = [
    { weekday: 1, title: "Push A", exercises: [
      ["bench-press", 3, 6, 10, 120], ["incline-db-press", 3, 8, 12, 90], ["overhead-press", 3, 8, 10, 120],
    ] },
    { weekday: 2, title: "Pull A", exercises: [
      ["lat-pulldown", 3, 8, 12, 90], ["seated-row", 3, 10, 12, 90], ["face-pull", 3, 12, 15, 60], ["db-curl", 3, 10, 12, 60],
    ] },
    { weekday: 3, title: "Legs A", exercises: [
      ["squat", 3, 6, 10, 150], ["rdl", 3, 8, 12, 120], ["leg-press", 3, 10, 15, 90], ["calf-raise", 3, 12, 15, 60],
    ] },
    { weekday: 4, title: "Push B", exercises: [
      ["incline-db-press", 3, 8, 12, 90], ["bench-press", 3, 8, 12, 120], ["overhead-press", 3, 10, 12, 90],
    ] },
    { weekday: 5, title: "Pull B", exercises: [
      ["seated-row", 3, 8, 12, 90], ["lat-pulldown", 3, 10, 12, 90], ["face-pull", 3, 12, 15, 60], ["db-curl", 3, 10, 12, 60],
    ] },
    { weekday: 6, title: "Legs B + Core", exercises: [
      ["squat", 3, 8, 12, 120], ["rdl", 3, 10, 12, 120], ["leg-press", 3, 12, 15, 90], ["calf-raise", 3, 12, 15, 60], ["plank", 3, 30, 60, 45],
    ] },
    { weekday: 0, title: "Run / Recovery", exercises: [] },
  ] as const;

  const slugs = [...new Set(template.flatMap((day) => day.exercises.map((exercise) => exercise[0])))];
  const catalogue = await prisma.exercise.findMany({ where: { slug: { in: slugs } }, select: { id: true, slug: true } });
  const bySlug = new Map(catalogue.map((exercise) => [exercise.slug, exercise.id]));
  const missing = slugs.filter((slug) => !bySlug.has(slug));
  if (missing.length) {
    res.status(503).json({ error: "Exercise library is not seeded yet", missingSlugs: missing });
    return;
  }

  const plan = await prisma.workoutPlan.create({
    data: {
      userId: req.userId!,
      name: "OBSIDIAN PPL 6-Day + Run",
      isTemplate: true,
      days: {
        create: template.map((day) => ({
          weekday: day.weekday,
          title: day.title,
          exercises: {
            create: day.exercises.map((exercise, order) => ({
              exerciseId: bySlug.get(exercise[0])!,
              order,
              targetSets: exercise[1],
              repMin: exercise[2],
              repMax: exercise[3],
              restSeconds: exercise[4],
            })),
          },
        })),
      },
    },
    include: { days: { orderBy: { weekday: "asc" }, include: { exercises: { orderBy: { order: "asc" }, include: { exercise: true } } } } },
  });
  res.status(201).json({ plan });
});

plansRouter.get("/:id", requireAuth, async (req, res) => {
  const planId = Array.isArray(req.params.id) ? req.params.id.join("") : req.params.id;
  const plan = await prisma.workoutPlan.findFirst({
    where: { id: planId, userId: req.userId! },
    include: {
      days: {
        orderBy: { weekday: "asc" },
        include: { exercises: { orderBy: { order: "asc" }, include: { exercise: true } } },
      },
    },
  });
  if (!plan) {
    res.status(404).json({ error: "Workout plan not found" });
    return;
  }
  res.json({ plan });
});

plansRouter.put("/:id", requireAuth, async (req, res) => {
  const planId = Array.isArray(req.params.id) ? req.params.id.join("") : req.params.id;
  const parsed = planSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid workout plan", issues: parsed.error.issues });
    return;
  }

  const existing = await prisma.workoutPlan.findFirst({
    where: { id: planId, userId: req.userId! },
    select: { id: true },
  });
  if (!existing) {
    res.status(404).json({ error: "Workout plan not found" });
    return;
  }

  const slugs = [...new Set(parsed.data.days.flatMap((day) => day.exercises.map((exercise) => exercise.exerciseSlug)))];
  const catalogue = await prisma.exercise.findMany({ where: { slug: { in: slugs } }, select: { id: true, slug: true } });
  const bySlug = new Map(catalogue.map((exercise) => [exercise.slug, exercise.id]));
  const missing = slugs.filter((slug) => !bySlug.has(slug));
  if (missing.length) {
    res.status(400).json({ error: "Unknown exercises", missingSlugs: missing });
    return;
  }

  const plan = await prisma.$transaction(async (tx) => {
    await tx.workoutDay.deleteMany({ where: { planId } });
    return tx.workoutPlan.update({
      where: { id: planId },
      data: {
        name: parsed.data.name,
        days: {
          create: parsed.data.days.map((day) => ({
            weekday: day.weekday,
            title: day.title,
            exercises: {
              create: day.exercises.map((exercise) => ({
                exerciseId: bySlug.get(exercise.exerciseSlug)!,
                order: exercise.order,
                targetSets: exercise.targetSets,
                repMin: exercise.repMin,
                repMax: exercise.repMax,
                restSeconds: exercise.restSeconds,
                supersetKey: exercise.supersetKey,
                notes: exercise.notes,
              })),
            },
          })),
        },
      },
      include: {
        days: {
          orderBy: { weekday: "asc" },
          include: { exercises: { orderBy: { order: "asc" }, include: { exercise: true } } },
        },
      },
    });
  });

  res.json({ plan });
});

plansRouter.delete("/:id", requireAuth, async (req, res) => {
  const planId = Array.isArray(req.params.id) ? req.params.id.join("") : req.params.id;
  const result = await prisma.workoutPlan.deleteMany({ where: { id: planId, userId: req.userId! } });
  if (result.count === 0) {
    res.status(404).json({ error: "Workout plan not found" });
    return;
  }
  res.status(204).send();
});
