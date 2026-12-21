export type PlannedExercise = {
  id: string;
  order: number;
  targetSets: number;
  repMin: number;
  repMax: number;
  restSeconds: number;
  notes?: string | null;
  exercise: {
    id: string;
    slug: string;
    name: string;
    primaryMuscles?: string[];
    secondaryMuscles?: string[];
    equipment?: string | null;
  };
};

export type PlanDay = {
  id: string;
  weekday: number;
  title: string;
  exercises: PlannedExercise[];
};

export type SavedPlan = {
  id: string;
  name: string;
  days: PlanDay[];
};

export type DraftSet = {
  reps: string;
  weightKg: string;
  completed: boolean;
};

export type DraftExercise = {
  planned: PlannedExercise;
  sets: DraftSet[];
};

export type WorkoutDraft = {
  requestKey: string;
  planId: string;
  planName: string;
  dayId: string;
  title: string;
  startedAt: string;
  exercises: DraftExercise[];
};

export type WorkoutSession = {
  id: string;
  title: string;
  startedAt: string;
  finishedAt: string | null;
  exercises: Array<{
    exercise: { slug: string; name: string };
    sets: Array<{
      setNumber: number;
      reps: number | null;
      weightKg: number | null;
      completed: boolean;
    }>;
  }>;
};

export type WorkoutPayload = {
  planId: string;
  title: string;
  startedAt: string;
  finishedAt: string;
  exercises: Array<{
    exerciseSlug: string;
    order: number;
    sets: Array<{
      setNumber: number;
      reps: number | null;
      weightKg: number | null;
      completed: boolean;
    }>;
  }>;
};

export function nextScheduledWorkout(
  plan: SavedPlan,
  weekday: number,
): { day: PlanDay; daysAway: number } | null {
  for (let offset = 0; offset < 7; offset += 1) {
    const targetWeekday = (weekday + offset) % 7;
    const day = plan.days.find((item) => item.weekday === targetWeekday && item.exercises.length > 0);
    if (day) return { day, daysAway: offset };
  }
  return null;
}

function makeRequestKey(): string {
  return `workout-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

export function createWorkoutDraft(
  plan: SavedPlan,
  day: PlanDay,
  startedAt = new Date().toISOString(),
  requestKey = makeRequestKey(),
  history: WorkoutSession[] = [],
): WorkoutDraft {
  const sessions = [...history].sort((left, right) => new Date(right.startedAt).getTime() - new Date(left.startedAt).getTime());
  return {
    requestKey,
    planId: plan.id,
    planName: plan.name,
    dayId: day.id,
    title: day.title.slice(0, 100),
    startedAt,
    exercises: [...day.exercises]
      .sort((left, right) => left.order - right.order)
      .map((planned) => ({
        planned,
        sets: Array.from({ length: planned.targetSets }, () => ({
          reps: String(planned.repMin),
          weightKg: String(lastExercisePerformance(sessions, planned.exercise.slug)?.weightKg ?? ""),
          completed: false,
        })),
      })),
  };
}

export function lastExercisePerformance(
  history: WorkoutSession[],
  exerciseSlug: string,
): { weightKg: number; reps: number | null; sessionStartedAt: string } | null {
  const sessions = [...history].sort((left, right) => new Date(right.startedAt).getTime() - new Date(left.startedAt).getTime());
  for (const session of sessions) {
    const exercise = session.exercises.find((item) => item.exercise.slug === exerciseSlug);
    if (!exercise) continue;
    const sets = [...exercise.sets].sort((left, right) => right.setNumber - left.setNumber);
    const set = sets.find((item) => item.completed && item.weightKg !== null && Number.isFinite(item.weightKg));
    if (set && set.weightKg !== null) return { weightKg: set.weightKg, reps: set.reps, sessionStartedAt: session.startedAt };
  }
  return null;
}

export function validateWorkoutDraft(draft: WorkoutDraft): string | null {
  if (!draft.exercises.length) return "This training day has no exercises to log.";

  for (const exercise of draft.exercises) {
    if (!exercise.sets.length) return `${exercise.planned.exercise.name} needs at least one set.`;
    if (exercise.sets.length > 30) return `${exercise.planned.exercise.name} has more than 30 sets.`;
    for (const [index, set] of exercise.sets.entries()) {
      const repsText = set.reps.trim();
      const weightText = set.weightKg.trim();
      const reps = repsText ? Number(repsText) : null;
      const weightKg = weightText ? Number(weightText) : null;
      if (set.completed && (reps === null || !Number.isInteger(reps) || reps < 1 || reps > 100)) {
        return `Enter 1–100 reps for completed set ${index + 1} of ${exercise.planned.exercise.name}.`;
      }
      if (reps !== null && (!Number.isInteger(reps) || reps < 0 || reps > 100)) {
        return `Reps for ${exercise.planned.exercise.name}, set ${index + 1}, must be a whole number from 0 to 100.`;
      }
      if (weightKg !== null && (!Number.isFinite(weightKg) || weightKg < 0 || weightKg > 1000)) {
        return `Weight for ${exercise.planned.exercise.name}, set ${index + 1}, must be between 0 and 1000 kg.`;
      }
    }
  }
  return null;
}

export function buildWorkoutPayload(draft: WorkoutDraft, finishedAt: string): WorkoutPayload {
  const validationError = validateWorkoutDraft(draft);
  if (validationError) throw new Error(validationError);

  return {
    planId: draft.planId,
    title: draft.title,
    startedAt: draft.startedAt,
    finishedAt,
    exercises: draft.exercises.map(({ planned, sets }, order) => ({
      exerciseSlug: planned.exercise.slug,
      order,
      sets: sets.map((set, index) => ({
        setNumber: index + 1,
        reps: set.reps.trim() ? Number(set.reps) : null,
        weightKg: set.weightKg.trim() ? Number(set.weightKg) : null,
        completed: set.completed,
      })),
    })),
  };
}

export function summarizeWorkout(session: WorkoutSession) {
  const completedSets = session.exercises.flatMap((exercise) => exercise.sets).filter((set) => set.completed);
  const startedAt = new Date(session.startedAt).getTime();
  const finishedAt = session.finishedAt ? new Date(session.finishedAt).getTime() : startedAt;
  return {
    exercisesCompleted: session.exercises.filter((exercise) => exercise.sets.some((set) => set.completed)).length,
    setsCompleted: completedSets.length,
    repetitions: completedSets.reduce((total, set) => total + (set.reps ?? 0), 0),
    volumeKg: completedSets.reduce((total, set) => total + (set.reps ?? 0) * (set.weightKg ?? 0), 0),
    durationSeconds: Math.max(0, Math.floor((finishedAt - startedAt) / 1000)),
  };
}
