import * as Audio from "expo-audio";
import * as Haptics from "expo-haptics";
import * as SecureStore from "expo-secure-store";
import {
  DEFAULT_FEEDBACK_PREFERENCES,
  parseFeedbackPreferences,
  shouldPlayFeedback,
  type FeedbackPreferences,
} from "./feedback-settings";

const STORAGE_PREFIX = "obsidian.feedback.";
let preferences = { ...DEFAULT_FEEDBACK_PREFERENCES };
let player: Audio.AudioPlayer | null = null;
let preferenceLoadSequence = 0;

export async function loadFeedbackPreferences(userId: string): Promise<FeedbackPreferences> {
  const loadSequence = ++preferenceLoadSequence;
  let loaded: FeedbackPreferences;
  try {
    const raw = await SecureStore.getItemAsync(`${STORAGE_PREFIX}${userId}`);
    loaded = raw ? parseFeedbackPreferences(JSON.parse(raw)) : { ...DEFAULT_FEEDBACK_PREFERENCES };
  } catch {
    loaded = { ...DEFAULT_FEEDBACK_PREFERENCES };
  }
  if (loadSequence === preferenceLoadSequence) preferences = loaded;
  return loaded;
}

export async function saveFeedbackPreferences(userId: string, value: FeedbackPreferences): Promise<FeedbackPreferences> {
  const saveSequence = ++preferenceLoadSequence;
  const validated = parseFeedbackPreferences(value);
  await SecureStore.setItemAsync(`${STORAGE_PREFIX}${userId}`, JSON.stringify(validated));
  if (saveSequence === preferenceLoadSequence) preferences = validated;
  return validated;
}

export async function playFeedback(category: "workout" | "hydration", event: "success" | "complete" | "rest" = "success") {
  if (shouldPlayFeedback(preferences, category)) {
    try {
      if (!player) {
        player = Audio.createAudioPlayer(require("../../assets/sounds/obsidian-water-drop.wav"), { keepAudioSessionActive: false });
        player.volume = event === "rest" ? 0.22 : 0.3;
      }
      if (!player.playing) {
        await player.seekTo(0).catch(() => undefined);
        player.play();
      }
    } catch {
      // Audio failure must not interrupt workout or hydration logging.
    }
  }
  const hapticsAllowed = preferences.hapticsEnabled && (category === "workout" ? preferences.workoutFeedbackEnabled : preferences.hydrationFeedbackEnabled);
  if (hapticsAllowed) {
    try {
      if (event === "complete") await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      else await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      // Haptic hardware is optional and may be unavailable.
    }
  }
}

export async function testSound() {
  if (!preferences.soundEnabled) return;
  await playFeedback("hydration");
}

export async function testHaptics() {
  if (!preferences.hapticsEnabled) return;
  try { await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); } catch { /* Optional hardware. */ }
}

export async function playSelectionFeedback() {
  if (!preferences.hapticsEnabled || !preferences.workoutFeedbackEnabled) return;
  try { await Haptics.selectionAsync(); } catch { /* Optional device haptics. */ }
}

export function releaseFeedbackPlayer() {
  player?.remove();
  player = null;
}
