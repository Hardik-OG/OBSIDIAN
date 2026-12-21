export type HydrationPreferences = {
  dailyGoalMl: number;
  remindersEnabled: boolean;
  reminderIntervalHours: number;
  reminderStartHour: number;
  reminderEndHour: number;
  stopRemindersAtGoal: boolean;
};

export const DEFAULT_HYDRATION_PREFERENCES: HydrationPreferences = {
  dailyGoalMl: 2_500,
  remindersEnabled: false,
  reminderIntervalHours: 2,
  reminderStartHour: 9,
  reminderEndHour: 21,
  stopRemindersAtGoal: true,
};

export function currentTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function parseHydrationPreferences(value: unknown): HydrationPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_HYDRATION_PREFERENCES };
  const candidate = value as Partial<HydrationPreferences>;
  const validGoal = Number.isInteger(candidate.dailyGoalMl) && candidate.dailyGoalMl! >= 500 && candidate.dailyGoalMl! <= 7_000;
  const validInterval = [1, 2, 3, 4, 6].includes(candidate.reminderIntervalHours ?? 0);
  const validWindow = Number.isInteger(candidate.reminderStartHour) && Number.isInteger(candidate.reminderEndHour)
    && candidate.reminderStartHour! >= 0 && candidate.reminderStartHour! < candidate.reminderEndHour!
    && candidate.reminderEndHour! <= 23;
  return {
    dailyGoalMl: validGoal ? candidate.dailyGoalMl! : DEFAULT_HYDRATION_PREFERENCES.dailyGoalMl,
    remindersEnabled: candidate.remindersEnabled === true,
    reminderIntervalHours: validInterval ? candidate.reminderIntervalHours! : DEFAULT_HYDRATION_PREFERENCES.reminderIntervalHours,
    reminderStartHour: validWindow ? candidate.reminderStartHour! : DEFAULT_HYDRATION_PREFERENCES.reminderStartHour,
    reminderEndHour: validWindow ? candidate.reminderEndHour! : DEFAULT_HYDRATION_PREFERENCES.reminderEndHour,
    stopRemindersAtGoal: candidate.stopRemindersAtGoal !== false,
  };
}

export function hydrationProgress(totalMl: number, goalMl: number) {
  const safeTotal = Number.isFinite(totalMl) ? Math.max(0, Math.round(totalMl)) : 0;
  const safeGoal = Number.isFinite(goalMl) ? Math.max(1, Math.round(goalMl)) : DEFAULT_HYDRATION_PREFERENCES.dailyGoalMl;
  return {
    totalMl: safeTotal,
    goalMl: safeGoal,
    remainingMl: Math.max(0, safeGoal - safeTotal),
    percent: Math.min(100, Math.round((safeTotal / safeGoal) * 100)),
    goalReached: safeTotal >= safeGoal,
  };
}

export function reminderHours(preferences: HydrationPreferences, totalMl: number): number[] {
  if (!preferences.remindersEnabled || (preferences.stopRemindersAtGoal && totalMl >= preferences.dailyGoalMl)) return [];
  const hours: number[] = [];
  for (let hour = preferences.reminderStartHour; hour <= preferences.reminderEndHour; hour += preferences.reminderIntervalHours) {
    hours.push(hour);
  }
  return hours;
}
