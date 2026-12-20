import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "../lib/api";
import {
  formatStravaDate,
  formatStravaDistance,
  formatStravaDuration,
  formatStravaPace,
  runSingleFlight,
  stravaActivityViewState,
  stravaCallbackMessage,
} from "../lib/strava";

type StravaConnection = {
  athleteId: string;
  athleteUsername: string | null;
  connectedAt: string;
  expiresAt: string;
  scope: string;
  requiresReconnect: boolean;
};

type StravaActivity = {
  id: string;
  name: string;
  sportType: string | null;
  startDate: string;
  distanceMeters: number;
  movingTimeSeconds: number;
  elapsedTimeSeconds: number;
  averageSpeedMps: number | null;
  totalElevationGainM: number | null;
};

type Props = {
  callbackStatus: string | null;
  onCallbackHandled: () => void;
};

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Strava could not complete the request.";
  if (/authorization (has expired|needs to be reconnected)/i.test(message)) return "Strava authorization needs to be reconnected. Reconnect your account and try again.";
  if (/not configured/i.test(message)) return "Strava is not configured for this OBSIDIAN deployment yet.";
  return message;
}

export default function StravaPanel({ callbackStatus, onCallbackHandled }: Props) {
  const [connection, setConnection] = useState<StravaConnection | null>(null);
  const [activities, setActivities] = useState<StravaActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const syncFlight = useRef<Promise<void> | null>(null);

  const load = useCallback(async (): Promise<boolean> => {
    setLoading(true);
    setError("");
    try {
      const [status, result] = await Promise.all([
        request<{ connected: boolean; connection: StravaConnection | null }>("/api/v1/strava/status"),
        request<{ data: StravaActivity[] }>("/api/v1/strava/activities"),
      ]);
      setConnection(status.connected ? status.connection : null);
      setActivities(status.connected ? result.data : []);
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!callbackStatus) return;
    const message = stravaCallbackMessage(callbackStatus);
    setNotice(message.kind === "success" ? message.message : "");
    setError(message.kind === "error" ? message.message : "");
    onCallbackHandled();
  }, [callbackStatus, onCallbackHandled]);

  const connect = async (reconnecting = false) => {
    if (
      reconnecting &&
      !window.confirm("If you authorize a different Strava account, imported activities from the current Strava account will be removed. OBSIDIAN workout sessions, plans, profile, and metrics will remain intact. Continue?")
    ) return;
    setConnecting(true);
    setError("");
    setNotice("");
    try {
      const result = await request<{ authorizationUrl: string }>("/api/v1/strava/connect-url?client=web", {
        headers: { "X-OBSIDIAN-Web-Origin": window.location.origin },
      });
      const authorizationUrl = new URL(result.authorizationUrl);
      if (authorizationUrl.origin !== "https://www.strava.com" || authorizationUrl.pathname !== "/oauth/authorize") {
        throw new Error("The Strava authorization URL was invalid.");
      }
      window.location.assign(authorizationUrl.toString());
    } catch (cause) {
      setError(errorMessage(cause));
      setConnecting(false);
    }
  };

  const sync = () => runSingleFlight(syncFlight, async () => {
    setSyncing(true);
    setError("");
    setNotice("");
    try {
      const result = await request<{ importedCount: number }>("/api/v1/strava/sync", {
        method: "POST",
        body: JSON.stringify({}),
      });
      const refreshed = await load();
      if (refreshed) {
        setNotice(`Sync complete. ${result.importedCount} Strava activities were imported or updated.`);
      } else {
        setNotice(`Sync completed for ${result.importedCount} activities, but the history could not be refreshed. Try again.`);
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSyncing(false);
    }
  });

  const disconnect = async () => {
    if (!window.confirm("Disconnect Strava? Imported Strava activities will be removed from this account.")) return;
    setDisconnecting(true);
    setError("");
    setNotice("");
    try {
      await request<void>("/api/v1/strava/disconnect", { method: "DELETE" });
      setConnection(null);
      setActivities([]);
      setNotice("Strava is disconnected. Your OBSIDIAN workout history is unchanged.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setDisconnecting(false);
    }
  };

  const connected = connection !== null;
  const refreshDue = connection !== null && Number.isFinite(Date.parse(connection.expiresAt)) &&
    Date.parse(connection.expiresAt) <= Date.now() + 60_000;
  const viewState = stravaActivityViewState({ loading, error, connected, activityCount: activities.length });
  const busy = connecting || syncing || disconnecting;

  return (
    <section className="panel running-panel strava-panel" aria-labelledby="strava-heading">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">RUNNING · STRAVA</p>
          <h3 id="strava-heading">Strava activity history</h3>
          <p className="muted">Your imported activities alongside your OBSIDIAN training.</p>
        </div>
        <span className={connected ? "connected-pill" : "rest-pill"} role="status">
          {loading ? "Checking…" : connected ? connection?.requiresReconnect ? "Reconnect required" : refreshDue ? "Refresh due" : "Connected" : "Not connected"}
        </span>
      </div>

      <div className="strava-controls">
        {connected ? <>
          {!connection?.requiresReconnect ? <button className="primary" type="button" onClick={() => { void sync(); }} disabled={busy}>
            {syncing ? "Syncing…" : refreshDue ? "Refresh & sync ↻" : "Sync activities ↻"}
          </button> : null}
          <button className="outline" type="button" onClick={() => { void connect(true); }} disabled={busy}>Reconnect</button>
          <button className="outline strava-disconnect" type="button" onClick={() => { void disconnect(); }} disabled={busy}>
            {disconnecting ? "Disconnecting…" : "Disconnect"}
          </button>
      </> : <button className="primary" type="button" onClick={() => { void connect(); }} disabled={busy || loading}>
          {loading ? "Checking connection…" : connecting ? "Connecting…" : "Connect Strava ↗"}
        </button>}
      </div>

      {connection?.athleteUsername ? <p className="strava-account">Connected as @{connection.athleteUsername}</p> : null}
      {notice ? <p className="strava-notice" role="status">{notice}</p> : null}
      {error ? <div className="strava-error" role="alert"><span>{error}</span><button type="button" className="outline" onClick={() => { void load(); }} disabled={loading}>Retry</button></div> : null}

      {viewState === "loading" ? <div className="strava-skeleton-grid" role="status" aria-label="Loading Strava activities">
        {[0, 1, 2].map((item) => <div className="strava-skeleton" key={item}><span /><span /><span /></div>)}
      </div> : null}
      {viewState === "error" ? <p className="muted strava-empty-copy">Strava history could not be loaded. Retry to check your connection and activities.</p> : null}
      {viewState === "disconnected" ? <div className="strava-empty">
        <strong>Connect Strava to see your running history.</strong>
        <p className="muted">Only activities covered by your authorization are imported. Your Strava password stays with Strava.</p>
      </div> : null}
      {viewState === "empty" ? <div className="strava-empty">
        <strong>No Strava activities imported yet.</strong>
        <p className="muted">Sync your latest activities to add them to this history.</p>
        <button className="outline" type="button" onClick={() => { void sync(); }} disabled={busy}>Sync activities</button>
      </div> : null}
      {viewState === "activities" ? <div className="strava-activity-grid">
        {activities.map((activity) => <article className="strava-activity-card" key={activity.id}>
          <div className="strava-activity-heading">
            <div><p className="eyebrow">{activity.sportType || "Activity"}</p><h3>{activity.name}</h3></div>
            <span className="strava-source">STRAVA</span>
          </div>
          <p className="strava-activity-date">{formatStravaDate(activity.startDate)}</p>
          <div className="strava-activity-metrics">
            <span><strong>{formatStravaDistance(activity.distanceMeters)}</strong><small>Distance</small></span>
            <span><strong>{formatStravaDuration(activity.movingTimeSeconds)}</strong><small>Moving time</small></span>
            <span><strong>{activity.totalElevationGainM == null ? "—" : `${Math.round(activity.totalElevationGainM)} m`}</strong><small>Elevation</small></span>
            <span><strong>{formatStravaPace(activity.averageSpeedMps)}</strong><small>Average pace</small></span>
          </div>
        </article>)}
      </div> : null}
      <p className="strava-history-note">Showing the latest 50 imported activities. Repeated syncs update existing activity records.</p>
    </section>
  );
}
