export type FeedbackPreferences = {
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  workoutFeedbackEnabled: boolean;
  hydrationFeedbackEnabled: boolean;
  notificationSoundEnabled: boolean;
};

export const DEFAULT_FEEDBACK_PREFERENCES: FeedbackPreferences = {
  soundEnabled: true,
  hapticsEnabled: true,
  workoutFeedbackEnabled: true,
  hydrationFeedbackEnabled: true,
  notificationSoundEnabled: true,
};

export function parseFeedbackPreferences(value: unknown): FeedbackPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_FEEDBACK_PREFERENCES };
  const candidate = value as Partial<FeedbackPreferences>;
  return {
    soundEnabled: candidate.soundEnabled !== false,
    hapticsEnabled: candidate.hapticsEnabled !== false,
    workoutFeedbackEnabled: candidate.workoutFeedbackEnabled !== false,
    hydrationFeedbackEnabled: candidate.hydrationFeedbackEnabled !== false,
    notificationSoundEnabled: candidate.notificationSoundEnabled !== false,
  };
}

export function shouldPlayFeedback(preferences: FeedbackPreferences, category: "workout" | "hydration") {
  return preferences.soundEnabled && (category === "workout" ? preferences.workoutFeedbackEnabled : preferences.hydrationFeedbackEnabled);
}
