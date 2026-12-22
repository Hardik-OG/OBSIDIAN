import * as FileSystem from "expo-file-system/legacy";
import { createSerialTaskQueue } from "./serial-task-queue";
import type { WorkoutPayload } from "./workout-plan";
import {
  computeBackoffMs,
  flushQueueItems,
  parseQueuedWorkouts,
  type QueueFlushResult,
  type QueuedWorkout,
  type SyncSender,
} from "./workout-sync-core";

export type { QueuedWorkout, QueueFlushResult, SyncSender };
export { isRetryableSyncStatus } from "./workout-sync-core";

const userQueues = new Map<string, ReturnType<typeof createSerialTaskQueue>>();

function getUserTaskQueue(userId: string) {
  let run = userQueues.get(userId);
  if (!run) {
    run = createSerialTaskQueue();
    userQueues.set(userId, run);
  }
  return run;
}

function queuePath(userId: string): string {
  if (!FileSystem.documentDirectory) throw new Error("Offline sync queue storage is unavailable.");
  return `${FileSystem.documentDirectory}obsidian-sync-queue-${encodeURIComponent(userId)}.json`;
}

export async function loadWorkoutSyncQueue(userId: string): Promise<QueuedWorkout[]> {
  const path = queuePath(userId);
  try {
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists || info.size === 0 || (info.size !== undefined && info.size > 1_048_576)) return [];
    const raw = await FileSystem.readAsStringAsync(path);
    return parseQueuedWorkouts(JSON.parse(raw));
  } catch {
    return [];
  }
}

async function writeWorkoutSyncQueue(userId: string, items: QueuedWorkout[]): Promise<void> {
  const path = queuePath(userId);
  if (!items.length) {
    await FileSystem.deleteAsync(path, { idempotent: true });
    return;
  }
  await FileSystem.writeAsStringAsync(path, JSON.stringify(items));
}

export async function enqueueWorkoutSync(
  userId: string,
  requestKey: string,
  payload: WorkoutPayload,
  now = Date.now(),
  initialError?: string,
): Promise<QueuedWorkout[]> {
  return getUserTaskQueue(userId)(async () => {
    const existing = await loadWorkoutSyncQueue(userId);
    if (existing.some((item) => item.requestKey === requestKey)) {
      return existing;
    }
    const next: QueuedWorkout[] = [
      ...existing,
      {
        requestKey,
        payload,
        queuedAt: new Date(now).toISOString(),
        attempts: 1,
        nextRetryAt: now + computeBackoffMs(1),
        ...(initialError ? { lastError: initialError } : {}),
      },
    ];
    await writeWorkoutSyncQueue(userId, next);
    return next;
  });
}

export async function flushWorkoutSyncQueue(
  userId: string,
  sender: SyncSender,
  options: { force?: boolean; now?: number } = {},
): Promise<QueueFlushResult> {
  return getUserTaskQueue(userId)(async () => {
    const items = await loadWorkoutSyncQueue(userId);
    if (!items.length) return { synced: [], remaining: [] };
    const result = await flushQueueItems(items, sender, options);
    await writeWorkoutSyncQueue(userId, result.remaining);
    return result;
  });
}
