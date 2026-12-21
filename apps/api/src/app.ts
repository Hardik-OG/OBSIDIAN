import cors from "cors";
import express from "express";
import { z } from "zod";
import { prisma } from "./lib/prisma.js";
import { errorHandler } from "./middleware/error-handler.js";
import { authRouter } from "./routes/auth.js";
import { activityImportsRouter } from "./routes/activity-imports.js";
import { metricsRouter } from "./routes/metrics.js";
import { plansRouter } from "./routes/plans.js";
import { profileRouter } from "./routes/profile.js";
import { stravaRouter } from "./routes/strava.js";
import { workoutsRouter } from "./routes/workouts.js";

export type ExerciseRecord = {
  slug: string;
  name: string;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  equipment: string | null;
};

export type AppOptions = {
  listExercises?: () => Promise<ExerciseRecord[]>;
};

const defaultListExercises = (): Promise<ExerciseRecord[]> =>
  prisma.exercise.findMany({
    orderBy: [{ name: "asc" }, { slug: "asc" }],
    select: {
      slug: true,
      name: true,
      primaryMuscles: true,
      secondaryMuscles: true,
      equipment: true,
    },
  });

const setSchema = z.object({
  exerciseId: z.string().min(1),
  setNumber: z.number().int().positive(),
  reps: z.number().int().positive(),
  weightKg: z.number().min(0),
  completed: z.boolean().default(false),
});

const sessionSchema = z.object({
  planDayId: z.string().optional(),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().optional(),
  sets: z.array(setSchema).max(200),
});

export function createApp(options: AppOptions = {}) {
  const app = express();
  const listExercises = options.listExercises ?? defaultListExercises;

  // Render terminates TLS at a single reverse proxy hop; trust 1 hop so
  // express-rate-limit keys by the forwarded client IP without trusting arbitrary chains.
  app.set("trust proxy", 1);

  const allowedOrigins = [
    process.env.CORS_ORIGIN ?? "http://localhost:8081,http://localhost:5173,http://127.0.0.1:5173",
    process.env.CORS_ORIGIN_ADDITIONAL ?? "",
  ]
    .join(",")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  app.use(cors({ origin: allowedOrigins }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req, res) =>
    res.json({ status: "ok", service: "obsidian-api", version: "0.1.0" }),
  );
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/profile", profileRouter);
  app.use("/api/v1/plans", plansRouter);
  app.use("/api/v1/workout-sessions", workoutsRouter);
  app.use("/api/v1/metrics", metricsRouter);
  app.use("/api/v1/strava", stravaRouter);
  app.use("/api/v1/activity-imports", activityImportsRouter);

  app.get("/api/v1/exercises", async (_req, res) => {
    const records = await listExercises();
    res.json({
      data: records.map((exercise) => ({
        id: exercise.slug,
        name: exercise.name,
        muscles: [...exercise.primaryMuscles, ...exercise.secondaryMuscles],
        equipment: exercise.equipment ?? null,
      })),
    });
  });

  // Validation-only endpoint for the mobile workout prototype. Persisted, user-owned
  // workout routes are introduced after database migrations and auth are deployed.
  app.post("/api/v1/workout-sessions/validate", (req, res) => {
    const result = sessionSchema.safeParse(req.body);
    if (!result.success) {
      res.status(400).json({ error: "Invalid workout session", issues: result.error.issues });
      return;
    }
    res.status(200).json({ valid: true, setCount: result.data.sets.length });
  });

  app.use((req, res) => res.status(404).json({ error: "Route not found", path: req.path }));
  app.use(errorHandler);

  return app;
}
