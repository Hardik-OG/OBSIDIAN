import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/require-auth.js";

export const profileRouter = Router();

const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  birthDate: z.string().datetime().nullable().optional(),
  heightCm: z.number().min(80).max(250).nullable().optional(),
  goal: z.enum(["HYPERTROPHY", "STRENGTH", "FAT_LOSS", "GENERAL_FITNESS"]).optional(),
  experience: z.string().trim().max(40).nullable().optional(),
  trainingDays: z.number().int().min(1).max(7).optional(),
  equipment: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  limitations: z.string().trim().max(1000).nullable().optional(),
  hydrationGoalMl: z.number().int().min(500).max(7000).optional(),
});

profileRouter.get("/", requireAuth, async (req, res) => {
  const profile = await prisma.fitnessProfile.findUnique({ where: { userId: req.userId! } });
  if (!profile) {
    res.status(404).json({ error: "Fitness profile not found" });
    return;
  }
  res.json({ profile });
});

profileRouter.put("/", requireAuth, async (req, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid fitness profile", issues: parsed.error.issues });
    return;
  }

  const data = {
    ...parsed.data,
    ...(parsed.data.birthDate !== undefined
      ? { birthDate: parsed.data.birthDate ? new Date(parsed.data.birthDate) : null }
      : {}),
  };

  const profile = await prisma.fitnessProfile.upsert({
    where: { userId: req.userId! },
    create: { userId: req.userId!, ...data },
    update: data,
  });
  res.json({ profile });
});
