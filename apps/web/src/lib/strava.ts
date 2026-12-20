export type StravaActivityViewState = "loading" | "error" | "disconnected" | "empty" | "activities";

export type StravaCallbackMessage = { kind: "success" | "error"; message: string };

export function stravaCallbackMessage(status: string): StravaCallbackMessage {
  switch (status) {
    case "connected":
      return { kind: "success", message: "Strava is connected. Your activities are ready to sync." };
    case "denied":
      return { kind: "error", message: "Strava authorization was cancelled. You can connect whenever you’re ready." };
    case "invalid-state":
      return { kind: "error", message: "This Strava authorization expired or was already used. Please try connecting again." };
    case "invalid-code":
      return { kind: "error", message: "Strava did not return an authorization code. Please try again." };
    case "missing-scope":
      return { kind: "error", message: "Activity access was not approved. Reconnect and allow activity read access." };
    case "account-conflict":
      return { kind: "error", message: "That Strava account is already connected to another OBSIDIAN account." };
    case "not-configured":
      return { kind: "error", message: "Strava is not configured for this OBSIDIAN deployment yet." };
    default:
      return { kind: "error", message: "Strava could not complete authorization. Please try again." };
  }
}

export function stravaActivityViewState(input: {
  loading: boolean;
  error: string;
  connected: boolean;
  activityCount: number;
}): StravaActivityViewState {
  if (input.loading) return "loading";
  if (input.error) return "error";
  if (!input.connected) return "disconnected";
  return input.activityCount > 0 ? "activities" : "empty";
}

export function formatStravaDistance(distanceMeters: number): string {
  return Number.isFinite(distanceMeters) && distanceMeters >= 0
    ? `${(distanceMeters / 1000).toFixed(2)} km`
    : "—";
}

export function formatStravaDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "—";
  const seconds = Math.floor(totalSeconds);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return hours > 0
    ? `${hours}h ${String(minutes).padStart(2, "0")}m`
    : `${minutes}m ${String(remainingSeconds).padStart(2, "0")}s`;
}

export function formatStravaPace(averageSpeedMps?: number | null): string {
  if (!averageSpeedMps || !Number.isFinite(averageSpeedMps) || averageSpeedMps <= 0) return "—";
  const secondsPerKm = Math.round(1000 / averageSpeedMps);
  return `${Math.floor(secondsPerKm / 60)}:${String(secondsPerKm % 60).padStart(2, "0")} /km`;
}

export function formatStravaDate(value: string, locale?: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  return date.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
}

export function runSingleFlight<T>(
  current: { current: Promise<T> | null },
  task: () => Promise<T>,
): Promise<T> {
  if (current.current) return current.current;
  const pending = task();
  current.current = pending;
  void pending.finally(() => {
    if (current.current === pending) current.current = null;
  }).catch(() => undefined);
  return pending;
}
