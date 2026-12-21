import * as FileSystem from "expo-file-system/legacy";
import type { WorkoutDraft } from "./workout-plan";
import { parseWorkoutDraft } from "./workout-draft";
const pendingWrites = new Map<string, Promise<void>>();

function storagePath(userId: string): string {
  if (!FileSystem.documentDirectory) throw new Error("Workout draft storage is unavailable.");
  return `${FileSystem.documentDirectory}obsidian-active-workout-${encodeURIComponent(userId)}.json`;
}

export async function loadWorkoutDraft(userId: string): Promise<WorkoutDraft | null> {
  const path = storagePath(userId);
  try {
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists || info.size === 0 || (info.size !== undefined && info.size > 512_000)) return null;
    const raw = await FileSystem.readAsStringAsync(path);
    const draft = parseWorkoutDraft(JSON.parse(raw));
    if (!draft) await FileSystem.deleteAsync(path, { idempotent: true });
    return draft;
  } catch {
    return null;
  }
}

export async function saveWorkoutDraft(userId: string, draft: WorkoutDraft): Promise<void> {
  const path = storagePath(userId);
  const previous = pendingWrites.get(path) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => FileSystem.writeAsStringAsync(path, JSON.stringify(draft)));
  pendingWrites.set(path, next);
  try { await next; } finally { if (pendingWrites.get(path) === next) pendingWrites.delete(path); }
}

export async function clearWorkoutDraft(userId: string): Promise<void> {
  const path = storagePath(userId);
  await pendingWrites.get(path)?.catch(() => undefined);
  await FileSystem.deleteAsync(path, { idempotent: true });
}
