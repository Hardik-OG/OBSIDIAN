import type { WorkoutDraft } from "./workout-plan";

type JsonRecord = Record<string, unknown>;
function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseWorkoutDraft(value: unknown): WorkoutDraft | null {
  if (!isRecord(value) || typeof value.requestKey !== "string" || !value.requestKey ||
    typeof value.planId !== "string" || !value.planId || typeof value.planName !== "string" ||
    typeof value.dayId !== "string" || typeof value.title !== "string" || typeof value.startedAt !== "string" ||
    !Number.isFinite(new Date(value.startedAt).getTime()) || !Array.isArray(value.exercises) || value.exercises.length > 50) return null;

  const validExercises = value.exercises.every((item) => {
    if (!isRecord(item) || !isRecord(item.planned) || !Array.isArray(item.sets)) return false;
    const planned = item.planned;
    const exercise = planned.exercise;
    return typeof planned.id === "string" && Number.isInteger(planned.order) &&
      Number.isInteger(planned.targetSets) && Number.isInteger(planned.repMin) && Number.isInteger(planned.repMax) &&
      Number.isInteger(planned.restSeconds) && isRecord(exercise) && typeof exercise.id === "string" &&
      typeof exercise.slug === "string" && typeof exercise.name === "string" &&
      item.sets.length > 0 && item.sets.length <= 30 && item.sets.every((set) => isRecord(set) &&
        typeof set.reps === "string" && typeof set.weightKg === "string" && typeof set.completed === "boolean");
  });
  return validExercises ? value as unknown as WorkoutDraft : null;
}
