import "dotenv/config";
import cors from "cors";
import express from "express";
import { z } from "zod";
import { authRouter } from "./routes/auth.js";
import { profileRouter } from "./routes/profile.js";
import { plansRouter } from "./routes/plans.js";
import { workoutsRouter } from "./routes/workouts.js";
import { metricsRouter } from "./routes/metrics.js";
import { stravaRouter } from "./routes/strava.js";

const app = express();
const port = Number(process.env.PORT ?? 4000);

const allowedOrigins = (process.env.CORS_ORIGIN ?? "http://localhost:8081,http://localhost:5173,http://127.0.0.1:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: "100kb" }));

const exercises = [
  { id: "lat-pulldown", name: "Lat Pulldown", muscles: ["Lats", "Upper back"], equipment: "Cable" },
  { id: "seated-row", name: "Seated Cable Row", muscles: ["Mid back", "Rhomboids"], equipment: "Cable" },
  { id: "face-pull", name: "Face Pull", muscles: ["Rear delts", "Traps"], equipment: "Cable" },
  { id: "db-curl", name: "Dumbbell Curl", muscles: ["Biceps"], equipment: "Dumbbell" },
  { id: "bench-press", name: "Barbell Bench Press", muscles: ["Chest", "Triceps", "Front delts"], equipment: "Barbell" },
  { id: "squat", name: "Barbell Back Squat", muscles: ["Quads", "Glutes"], equipment: "Barbell" },
];

app.get("/health", (_req, res) => res.json({ status: "ok", service: "obsidian-api", version: "0.1.0" }));
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/profile", profileRouter);
app.use("/api/v1/plans", plansRouter);
app.use("/api/v1/workout-sessions", workoutsRouter);
app.use("/api/v1/metrics", metricsRouter);
app.use("/api/v1/strava", stravaRouter);
app.get("/api/v1/exercises", (_req, res) => res.json({ data: exercises }));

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

app.listen(port, () => {
  console.log(`OBSIDIAN API listening on port ${port}`);
});
