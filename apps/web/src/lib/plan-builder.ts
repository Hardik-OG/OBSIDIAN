export type PlanExerciseDraft = {
  exerciseSlug: string;
  targetSets: number;
  repMin: number;
  repMax: number;
  restSeconds: number;
};

export type PlanDayDraft = {
  weekday: number;
  title: string;
  exercises: PlanExerciseDraft[];
};

export type PlanCreatePayload = {
  name: string;
  days: Array<PlanDayDraft & { exercises: Array<PlanExerciseDraft & { order: number }> }>;
};

export function buildPlanPayload(name: string, days: PlanDayDraft[]): { payload?: PlanCreatePayload; error?: string } {
  const trimmedName = name.trim();
  if (trimmedName.length < 2 || trimmedName.length > 80) return { error: "Plan name must be between 2 and 80 characters." };
  if (!days.length || days.length > 7) return { error: "Add between one and seven training or recovery days." };

  const weekdays = new Set<number>();
  for (const day of days) {
    if (!Number.isInteger(day.weekday) || day.weekday < 0 || day.weekday > 6 || weekdays.has(day.weekday)) {
      return { error: "Each day must use a different weekday." };
    }
    weekdays.add(day.weekday);
    if (day.title.trim().length < 2 || day.title.trim().length > 80) return { error: "Each day needs a name between 2 and 80 characters." };
    if (day.exercises.length > 30) return { error: "A training day can contain at most 30 exercises." };
    for (const exercise of day.exercises) {
      if (!exercise.exerciseSlug || !Number.isInteger(exercise.targetSets) || exercise.targetSets < 1 || exercise.targetSets > 12 ||
        !Number.isInteger(exercise.repMin) || exercise.repMin < 1 || exercise.repMin > 50 ||
        !Number.isInteger(exercise.repMax) || exercise.repMax < exercise.repMin || exercise.repMax > 100 ||
        !Number.isInteger(exercise.restSeconds) || exercise.restSeconds < 15 || exercise.restSeconds > 600) {
        return { error: "Check each exercise's set, repetition and rest targets." };
      }
    }
  }

  return {
    payload: {
      name: trimmedName,
      days: days.map((day) => ({
        weekday: day.weekday,
        title: day.title.trim(),
        exercises: day.exercises.map((exercise, order) => ({ ...exercise, order })),
      })),
    },
  };
}

export function selectPlanId(planIds: string[], selectedPlanId: string): string {
  return planIds.includes(selectedPlanId) ? selectedPlanId : planIds[0] ?? "";
}
