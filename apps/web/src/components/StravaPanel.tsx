import { useCallback, useEffect, useRef, useState } from "react";
import { ACCESS_KEY, API_URL, request } from "../lib/api";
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
  name: string | null;
  sportType: string | null;
  startDate: string | null;
  distanceMeters: number | null;
  movingTimeSeconds: number | null;
  elapsedTimeSeconds: number | null;
  averageSpeedMps: number | null;
  totalElevationGainM: number | null;
  source: "STRAVA_API" | "STRAVA_SHARE" | "ACTIVITY_FILE";
  sourceUrl: string | null;
  routePoints: Array<{ latitude: number; longitude: number }> | null;
  imageMimeType: string | null;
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
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [importingFile, setImportingFile] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importName, setImportName] = useState("");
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
      setActivities(result.data);
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setImageUrls({});
    const token = sessionStorage.getItem(ACCESS_KEY);
    const candidates = activities.filter((activity) => activity.imageMimeType);
    const created: string[] = [];
    void Promise.all(candidates.map(async (activity) => {
      if (!token) return;
      try {
        const response = await fetch(`${API_URL}/api/v1/activity-imports/${encodeURIComponent(activity.id)}/image`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) return;
        const objectUrl = URL.createObjectURL(await response.blob());
        created.push(objectUrl);
        if (active) setImageUrls((current) => ({ ...current, [activity.id]: objectUrl }));
      } catch {
        // The activity record remains visible without its optional private image.
      }
    })).finally(() => {
      if (!active) created.forEach((url) => URL.revokeObjectURL(url));
    });
    return () => {
      active = false;
      created.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [activities]);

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
      !window.confirm("If you authorize a different Strava account, its synced activities will be added to your existing activity history. Existing imported activities and your workouts, plans, profile, and metrics will remain in your account. Continue?")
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
    if (!window.confirm("Disconnect Strava? Your imported activity history will remain in OBSIDIAN. You can reconnect later.")) return;
    setDisconnecting(true);
    setError("");
    setNotice("");
    try {
      await request<void>("/api/v1/strava/disconnect", { method: "DELETE" });
      setConnection(null);
      setNotice("Strava is disconnected. Your imported activity history and OBSIDIAN workout history are unchanged.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setDisconnecting(false);
    }
  };

  const importActivityFile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!importFile || importingFile) return;
    setImportingFile(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.append("track", importFile);
      if (importName.trim()) form.append("name", importName.trim());
      await request<{ activity: StravaActivity }>("/api/v1/activity-imports", {
        method: "POST",
        body: form,
      });
      setImportFile(null);
      setImportName("");
      await load();
      setNotice("Activity file imported into your OBSIDIAN history.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setImportingFile(false);
    }
  };

  const connected = connection !== null;
  const refreshDue = connection !== null && Number.isFinite(Date.parse(connection.expiresAt)) &&
    Date.parse(connection.expiresAt) <= Date.now() + 60_000;
  const viewState = stravaActivityViewState({ loading, error, connected, activityCount: activities.length });
  const busy = connecting || syncing || disconnecting || importingFile;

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

      <form className="activity-import-form" onSubmit={(event) => { void importActivityFile(event); }}>
        <div>
          <p className="eyebrow">IMPORT FILE · NO SUBSCRIPTION REQUIRED</p>
          <p className="muted">Upload an exported GPX, TCX, or FIT activity file (up to 10 MB) to record distance, pace, elevation, and route.</p>
        </div>
        <div className="activity-import-controls">
          <input
            type="file"
            accept=".gpx,.tcx,.fit,application/gpx+xml,application/vnd.garmin.tcx+xml,application/octet-stream"
            aria-label="Choose GPX, TCX, or FIT activity file"
            onChange={(event) => setImportFile(event.target.files?.[0] ?? null)}
          />
          <input
            type="text"
            value={importName}
            onChange={(event) => setImportName(event.target.value)}
            placeholder="Optional title (e.g. Morning 5K)"
            maxLength={120}
            aria-label="Optional activity title"
          />
          <button className="outline" type="submit" disabled={!importFile || busy}>
            {importingFile ? "Importing…" : "Import file ↗"}
          </button>
        </div>
      </form>

      {notice ? <p className="strava-notice" role="status">{notice}</p> : null}
      {error ? <div className="strava-error" role="alert"><span>{error}</span><button type="button" className="outline" onClick={() => { void load(); }} disabled={loading}>Retry</button></div> : null}

      {viewState === "loading" ? <div className="strava-skeleton-grid" role="status" aria-label="Loading Strava activities">
        {[0, 1, 2].map((item) => <div className="strava-skeleton" key={item}><span /><span /><span /></div>)}
      </div> : null}
      {viewState === "error" ? <p className="muted strava-empty-copy">Strava history could not be loaded. Retry to check your connection and activities.</p> : null}
      {viewState === "disconnected" ? <div className="strava-empty">
        <strong>Connect Strava or import an activity from mobile.</strong>
        <p className="muted">Synced Strava activity and activities shared from your phone appear here. A shared link can be saved without fetching private Strava data.</p>
      </div> : null}
      {viewState === "empty" ? <div className="strava-empty">
        <strong>No activities imported yet.</strong>
        <p className="muted">Sync your latest activities to add them to this history.</p>
        <button className="outline" type="button" onClick={() => { void sync(); }} disabled={busy}>Sync activities</button>
      </div> : null}
      {viewState === "activities" ? <div className="strava-activity-grid">
        {activities.map((activity) => <article className="strava-activity-card" key={activity.id}>
          <div className="strava-activity-heading">
            <div><p className="eyebrow">{activity.sportType || "Activity"}</p><h3>{activity.name || "Activity"}</h3></div>
            <span className="strava-source">{activity.source === "STRAVA_API" ? "STRAVA" : "STRAVA IMPORT"}</span>
          </div>
          <p className="strava-activity-date">{formatStravaDate(activity.startDate ?? "")} · {activity.source === "STRAVA_API" ? "Synced" : "Shared import"}</p>
          <div className="strava-activity-metrics">
            <span><strong>{formatStravaDistance(activity.distanceMeters ?? Number.NaN)}</strong><small>Distance</small></span>
            <span><strong>{formatStravaDuration(activity.movingTimeSeconds ?? activity.elapsedTimeSeconds ?? Number.NaN)}</strong><small>Duration</small></span>
            <span><strong>{activity.totalElevationGainM == null ? "—" : `${Math.round(activity.totalElevationGainM)} m`}</strong><small>Elevation</small></span>
            <span><strong>{formatStravaPace(activity.averageSpeedMps)}</strong><small>Average pace</small></span>
          </div>
          {activity.routePoints?.length ? <ActivityRouteMap points={activity.routePoints} /> : null}
          {imageUrls[activity.id] ? <img className="strava-import-image" src={imageUrls[activity.id]} alt="Private activity attachment" loading="lazy" /> : null}
          {activity.sourceUrl ? <a className="strava-source-link" href={activity.sourceUrl} target="_blank" rel="noreferrer">Open shared Strava activity ↗</a> : null}
        </article>)}
      </div> : null}
      <p className="strava-history-note">Showing up to 50 activities in your private account history. Repeated syncs and repeated imports do not create duplicate records.</p>
    </section>
  );
}

function ActivityRouteMap({ points }: { points: Array<{ latitude: number; longitude: number }> }) {
  const latitudes = points.map((point) => point.latitude);
  const longitudes = points.map((point) => point.longitude);
  const minLat = Math.min(...latitudes), maxLat = Math.max(...latitudes);
  const minLon = Math.min(...longitudes), maxLon = Math.max(...longitudes);
  const width = Math.max(maxLon - minLon, 0.000001), height = Math.max(maxLat - minLat, 0.000001);
  const coords = points.map((point) => `${8 + ((point.longitude - minLon) / width) * 184},${112 - ((point.latitude - minLat) / height) * 104}`).join(" ");
  return <svg className="strava-route-map" viewBox="0 0 200 120" role="img" aria-label="Imported activity route">
    <polyline points={coords} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
  </svg>;
}
