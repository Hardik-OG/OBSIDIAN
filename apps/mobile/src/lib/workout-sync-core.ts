import type { WorkoutPayload, WorkoutSession } from "./workout-plan";

export type QueuedWorkout = {
  requestKey: string;
  payload: WorkoutPayload;
  queuedAt: string;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
};

export type QueueFlushResult = {
  synced: WorkoutSession[];
  remaining: QueuedWorkout[];
};

export type SyncSender = (item: QueuedWorkout) => Promise<WorkoutSession>;

export const MAX_BACKOFF_MS = 300_000;
const BASE_BACKOFF_MS = 2_000;

export function computeBackoffMs(attempts: number): number {
  const exponent = Math.max(0, Math.min(8, attempts - 1));
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, exponent));
}

export function isRetryableSyncStatus(status: number | undefined): boolean {
  if (status === undefined) return true;
  if (status === 401 || status === 408 || status === 429) return true;
  return status >= 500;
}

export function parseQueuedWorkouts(value: unknown): QueuedWorkout[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const valid: QueuedWorkout[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.requestKey !== "string" ||
      candidate.requestKey.length < 16 ||
      seen.has(candidate.requestKey) ||
      !candidate.payload ||
      typeof candidate.payload !== "object" ||
      typeof candidate.queuedAt !== "string"
    ) {
      continue;
    }
    seen.add(candidate.requestKey);
    valid.push({
      requestKey: candidate.requestKey,
      payload: candidate.payload as WorkoutPayload,
      queuedAt: candidate.queuedAt,
      attempts: typeof candidate.attempts === "number" && candidate.attempts >= 0 ? candidate.attempts : 0,
      nextRetryAt: typeof candidate.nextRetryAt === "number" && candidate.nextRetryAt >= 0 ? candidate.nextRetryAt : 0,
      ...(typeof candidate.lastError === "string" ? { lastError: candidate.lastError } : {}),
    });
  }
  return valid;
}

export async function flushQueueItems(
  items: QueuedWorkout[],
  sender: SyncSender,
  options: { force?: boolean; now?: number } = {},
): Promise<QueueFlushResult> {
  const now = options.now ?? Date.now();
  const force = options.force ?? false;
  const synced: WorkoutSession[] = [];
  const remaining: QueuedWorkout[] = [];

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!force && item.nextRetryAt > now) {
      remaining.push(item);
      continue;
    }

    try {
      const session = await sender(item);
      synced.push(session);
    } catch (error) {
      const status = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number"
        ? error.status
        : undefined;
      const message = error instanceof Error ? error.message : "Sync failed";
      if (!isRetryableSyncStatus(status)) {
        remaining.push({
          ...item,
          attempts: item.attempts + 1,
          nextRetryAt: now + MAX_BACKOFF_MS,
          lastError: message,
        });
        continue;
      }

      const nextAttempts = item.attempts + 1;
      remaining.push({
        ...item,
        attempts: nextAttempts,
        nextRetryAt: now + computeBackoffMs(nextAttempts),
        lastError: message,
      });
      remaining.push(...items.slice(index + 1));
      break;
    }
  }

  return { synced, remaining };
}
