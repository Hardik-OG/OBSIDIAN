import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";

const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "");
const ACCESS_KEY = "obsidian.web.access";
const REFRESH_KEY = "obsidian.web.refresh";

type User = { id: string; email: string; profile?: { displayName?: string | null; goal?: string } | null };
type Exercise = { slug: string; name: string; equipment?: string };
type LogSetValue = { reps: string; weight: string; completed: boolean };
type PlanExercise = { id: string; targetSets: number; repMin: number; repMax: number; restSeconds: number; exercise: Exercise };
type PlanDay = { id: string; weekday: number; title: string; exercises: PlanExercise[] };
type Plan = { id: string; name: string; days: PlanDay[] };
type WeekMetric = { weekStart: string; totalVolumeKg: number; workingSets: number; sessions: number };
type Analytics = { weeks: WeekMetric[]; personalRecords: { exerciseSlug: string; exerciseName: string; bestWeightKg: number; bestEstimated1RmKg: number; reps: number; date: string }[]; totalSessions: number };
type Session = { id: string; title: string; startedAt: string; finishedAt?: string | null; exercises: { exercise: Exercise; sets: { reps?: number | null; weightKg?: number | null; completed: boolean }[] }[] };
type Summary = { sessionsLast7Days: number; latestWeightKg: number | null; waterMlLast7Days: number };
type WeightEntry = { id: string; weightKg: number; measuredAt: string };
type WaterData = { totalMl: number; data: { id: string; amountMl: number; loggedAt: string }[] };
type StravaActivity = { id: string; name: string; sportType?: string | null; startDate: string; distanceMeters: number; movingTimeSeconds: number; totalElevationGainM?: number | null };

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  let access = sessionStorage.getItem(ACCESS_KEY);
  if (access) headers.set("Authorization", "Bearer " + access);
  let response = await fetch(API_URL + path, { ...init, headers });
  if (response.status === 401) {
    const refresh = sessionStorage.getItem(REFRESH_KEY);
    if (refresh) {
      const renewed = await fetch(API_URL + "/api/v1/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: refresh }),
      });
      if (renewed.ok) {
        const tokens = await renewed.json();
        sessionStorage.setItem(ACCESS_KEY, tokens.accessToken);
        sessionStorage.setItem(REFRESH_KEY, tokens.refreshToken);
        headers.set("Authorization", "Bearer " + tokens.accessToken);
        response = await fetch(API_URL + path, { ...init, headers });
      } else {
        sessionStorage.removeItem(ACCESS_KEY);
        sessionStorage.removeItem(REFRESH_KEY);
      }
    }
  }
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "The request could not be completed.");
  return payload as T;
}

function saveTokens(payload: { accessToken: string; refreshToken: string }) {
  sessionStorage.setItem(ACCESS_KEY, payload.accessToken);
  sessionStorage.setItem(REFRESH_KEY, payload.refreshToken);
}
function dateLabel(value: string) {
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  return minutes + " min";
}
function shortGoal(goal?: string) {
  const values: Record<string, string> = { HYPERTROPHY: "Muscle building", STRENGTH: "Strength", FAT_LOSS: "Fat loss", GENERAL_FITNESS: "General fitness" };
  return values[goal || ""] || "Your training";
}

function getExerciseLogGuidance(exercise: Exercise) {
  const equipment = exercise.equipment?.toLowerCase();
  const slug = exercise.slug.toLowerCase();

  if (equipment === "dumbbell" || slug.includes("db-")) {
    return {
      loadLabel: "KG PER DUMBBELL",
      loadHint: "Enter one dumbbell's weight, not both combined.",
      repsLabel: "Reps",
    };
  }
  if (equipment === "barbell") {
    return {
      loadLabel: "KG TOTAL",
      loadHint: "Add the bar and all plates together.",
      repsLabel: "Reps",
    };
  }
  if (equipment === "machine" || equipment === "cable") {
    return {
      loadLabel: "KG ON STACK",
      loadHint: "Use the weight shown on the machine.",
      repsLabel: "Reps",
    };
  }
  if (equipment === "bodyweight") {
    return {
      loadLabel: "KG ADDED",
      loadHint: "Leave at 0 if you did not add weight.",
      repsLabel: slug === "plank" ? "Seconds" : "Reps",
    };
  }
  return {
    loadLabel: "LOAD (KG)",
    loadHint: "Enter the external weight used.",
    repsLabel: slug === "plank" ? "Seconds" : "Reps",
  };
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [goal, setGoal] = useState("GENERAL_FITNESS");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("Overview");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [weights, setWeights] = useState<WeightEntry[]>([]);
  const [water, setWater] = useState<WaterData>({ totalMl: 0, data: [] });
  const [activities, setActivities] = useState<StravaActivity[]>([]);
  const [stravaConnected, setStravaConnected] = useState(false);
  const [weightInput, setWeightInput] = useState("");
  const [selectedDay, setSelectedDay] = useState<PlanDay | null>(null);
  const [logValues, setLogValues] = useState<Record<string, LogSetValue[]>>({});
  const [notice, setNotice] = useState("");

  const loadDashboard = useCallback(async () => {
    setError("");
    const results = await Promise.allSettled([
      request<{ data: Plan[] }>("/api/v1/plans/"),
      request<{ data: Session[] }>("/api/v1/workout-sessions/recent"),
      request<Analytics>("/api/v1/metrics/analytics"),
      request<Summary>("/api/v1/metrics/summary"),
      request<{ data: WeightEntry[] }>("/api/v1/metrics/body-weight"),
      request<WaterData>("/api/v1/metrics/hydration/today"),
      request<{ connected: boolean }>("/api/v1/strava/status"),
      request<{ data: StravaActivity[] }>("/api/v1/strava/activities"),
    ]);
    if (results[0].status === "fulfilled") setPlans(results[0].value.data);
    if (results[1].status === "fulfilled") setSessions(results[1].value.data);
    if (results[2].status === "fulfilled") setAnalytics(results[2].value);
    if (results[3].status === "fulfilled") setSummary(results[3].value);
    if (results[4].status === "fulfilled") setWeights(results[4].value.data);
    if (results[5].status === "fulfilled") setWater(results[5].value);
    if (results[6].status === "fulfilled") setStravaConnected(results[6].value.connected);
    if (results[7].status === "fulfilled") setActivities(results[7].value.data);
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length === results.length) setError("Unable to reach the OBSIDIAN API. Check the API URL and server status.");
  }, []);

  useEffect(() => {
    const token = sessionStorage.getItem(ACCESS_KEY);
    if (!token) { setChecking(false); return; }
    request<{ user: User }>("/api/v1/auth/me")
      .then((result) => setUser(result.user))
      .catch(() => { sessionStorage.removeItem(ACCESS_KEY); sessionStorage.removeItem(REFRESH_KEY); })
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => { if (user) void loadDashboard(); }, [user, loadDashboard]);

  const currentPlan = plans[0];
  const latestWeight = weights[0]?.weightKg ?? summary?.latestWeightKg ?? null;
  const maxVolume = useMemo(() => Math.max(1, ...(analytics?.weeks.map((week) => week.totalVolumeKg) || [1])), [analytics]);

  async function handleAuth(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const path = authMode === "login" ? "/api/v1/auth/login" : "/api/v1/auth/register";
      const body = authMode === "login"
        ? { email, password }
        : { email, password, displayName, goal };
      const result = await fetch(API_URL + path, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const payload = await result.json().catch(() => ({}));
      if (!result.ok) throw new Error(payload.error || "Unable to sign in.");
      saveTokens(payload);
      setUser(payload.user);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong.");
    } finally { setBusy(false); }
  }

  async function logout() {
    const refreshToken = sessionStorage.getItem(REFRESH_KEY);
    if (refreshToken) {
      try { await fetch(API_URL + "/api/v1/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken }) }); } catch { /* local logout still proceeds */ }
    }
    sessionStorage.removeItem(ACCESS_KEY); sessionStorage.removeItem(REFRESH_KEY);
    setUser(null); setPlans([]); setSessions([]); setAnalytics(null);
  }

  async function createTemplate() {
    setBusy(true); setError("");
    try {
      await request("/api/v1/plans/templates/ppl-6", { method: "POST", body: JSON.stringify({}) });
      await loadDashboard(); setNotice("Your six-day training plan is ready.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to create plan."); }
    finally { setBusy(false); }
  }

  function openLogger(day: PlanDay) {
    setSelectedDay(day);
    setError("");
    const next: Record<string, LogSetValue[]> = {};
    day.exercises.forEach((item) => {
      next[item.exercise.slug] = Array.from({ length: item.targetSets }, () => ({
        reps: String(item.repMin),
        weight: item.exercise.equipment === "Bodyweight" ? "0" : "",
        completed: false,
      }));
    });
    setLogValues(next);
  }

  function updateLogSet(exerciseSlug: string, setIndex: number, patch: Partial<LogSetValue>) {
    setLogValues((current) => ({
      ...current,
      [exerciseSlug]: (current[exerciseSlug] || []).map((set, index) =>
        index === setIndex ? { ...set, ...patch } : set
      ),
    }));
  }

  function addLogSet(item: PlanExercise) {
    setLogValues((current) => {
      const existing = current[item.exercise.slug] || [];
      if (existing.length >= 30) return current;
      const last = existing[existing.length - 1];
      return {
        ...current,
        [item.exercise.slug]: [
          ...existing,
          {
            reps: last?.reps || String(item.repMin),
            weight: last?.weight || (item.exercise.equipment === "Bodyweight" ? "0" : ""),
            completed: false,
          },
        ],
      };
    });
  }

  async function saveWorkout(event: FormEvent) {
    event.preventDefault();
    if (!selectedDay || !currentPlan) return;

    const exerciseLogs = selectedDay.exercises.map((item, index) => ({
      exerciseSlug: item.exercise.slug,
      order: index,
      sets: (logValues[item.exercise.slug] || []).map((set, setIndex) => {
        const repsText = set.reps.trim();
        const weightText = set.weight.trim();
        const repsValue = repsText ? Number(repsText) : null;
        const weightValue = weightText ? Number(weightText) : item.exercise.equipment === "Bodyweight" ? 0 : null;
        return {
          setNumber: setIndex + 1,
          reps: repsValue,
          weightKg: weightValue,
          completed: set.completed,
        };
      }),
    }));

    const completedSets = exerciseLogs.flatMap((exercise) => exercise.sets).filter((set) => set.completed);
    if (completedSets.length === 0) {
      setError("Mark at least one completed set before saving this session.");
      return;
    }

    for (const exercise of selectedDay.exercises) {
      const rows = logValues[exercise.exercise.slug] || [];
      const guidance = getExerciseLogGuidance(exercise.exercise);
      for (let index = 0; index < rows.length; index += 1) {
        const set = rows[index];
        if (!set.completed) continue;
        const reps = Number(set.reps);
        if (!Number.isInteger(reps) || reps < 1 || reps > 3600) {
          setError(`Enter valid ${guidance.repsLabel.toLowerCase()} for set ${index + 1} of ${exercise.exercise.name}.`);
          return;
        }
        if (exercise.exercise.equipment !== "Bodyweight") {
          const weight = Number(set.weight);
          if (set.weight.trim() === "" || !Number.isFinite(weight) || weight < 0 || weight > 1000) {
            setError(`Enter the load in kilograms for set ${index + 1} of ${exercise.exercise.name}.`);
            return;
          }
        }
      }
    }

    setBusy(true);
    setError("");
    try {
      const now = new Date().toISOString();
      await request("/api/v1/workout-sessions", {
        method: "POST",
        body: JSON.stringify({
          planId: currentPlan.id,
          title: selectedDay.title,
          startedAt: now,
          finishedAt: now,
          exercises: exerciseLogs,
        }),
      });
      setSelectedDay(null);
      await loadDashboard();
      setNotice("Session saved. Your completed sets are in your training history.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save session.");
    } finally {
      setBusy(false);
    }
  }

  async function addWater(amountMl: number) {
    try {
      await request("/api/v1/metrics/hydration", { method: "POST", body: JSON.stringify({ amountMl }) });
      const result = await request<WaterData>("/api/v1/metrics/hydration/today");
      setWater(result); setNotice(amountMl + " ml added to today's hydration.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to log water."); }
  }

  async function addWeight(event: FormEvent) {
    event.preventDefault();
    const value = Number(weightInput);
    if (!Number.isFinite(value) || value < 20 || value > 400) { setError("Enter a valid body weight in kg."); return; }
    try {
      await request("/api/v1/metrics/body-weight", { method: "POST", body: JSON.stringify({ weightKg: value }) });
      setWeightInput(""); await loadDashboard(); setNotice("Body weight saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save weight."); }
  }

  async function connectStrava() {
    try {
      const result = await request<{ authorizationUrl: string }>("/api/v1/strava/connect-url");
      window.location.assign(result.authorizationUrl);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Strava is not configured yet."); }
  }

  async function syncStrava() {
    setBusy(true);
    try {
      await request("/api/v1/strava/sync", { method: "POST", body: JSON.stringify({}) });
      const result = await request<{ data: StravaActivity[] }>("/api/v1/strava/activities");
      setActivities(result.data); setNotice("Strava activities synced.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to sync Strava."); }
    finally { setBusy(false); }
  }

  if (checking) return <div className="boot"><span className="brand-mark">O</span><p>Loading OBSIDIAN…</p></div>;

  if (!user) return (
    <main className="auth-shell">
      <section className="auth-story">
        <div className="brand"><span className="brand-mark">O</span><span>OBSIDIAN</span></div>
        <div className="story-copy">
          <p className="eyebrow">TRAINING · STRENGTH · RUNNING</p>
          <h1>Your training.<br /><em>Clearly recorded.</em></h1>
          <p className="muted">Log workouts, track strength and keep your runs in one place.</p>
          <div className="story-foot"><span>GYM</span><i /> <span>PERFORMANCE</span><i /> <span>RUN</span></div>
        </div>
        <p className="auth-copyright">OBSIDIAN · TRAINING LOG</p>
      </section>
      <section className="auth-panel">
        <div className="auth-box">
          <p className="eyebrow">OBSIDIAN ACCOUNT</p>
          <h2>{authMode === "login" ? "Welcome back." : "Create your account."}</h2>
          <p className="muted">{authMode === "login" ? "Access your training history." : "Use the same account on web and mobile."}</p>
          <form onSubmit={handleAuth} className="auth-form">
            {authMode === "register" && <label>Display name<input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Your name" maxLength={60} /></label>}
            <label>Email address<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required autoComplete="email" /></label>
            <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 10 characters" minLength={authMode === "register" ? 10 : 1} required autoComplete={authMode === "login" ? "current-password" : "new-password"} /></label>
            {authMode === "register" && <label>Primary goal<select value={goal} onChange={(e) => setGoal(e.target.value)}><option value="GENERAL_FITNESS">General fitness</option><option value="HYPERTROPHY">Muscle building</option><option value="STRENGTH">Strength</option><option value="FAT_LOSS">Fat loss</option></select></label>}
            {error && <p className="error">{error}</p>}
            <button className="primary full" disabled={busy}>{busy ? "Please wait…" : authMode === "login" ? "Sign in" : "Create account"} <span>↗</span></button>
          </form>
          <p className="switch-auth">{authMode === "login" ? "New to OBSIDIAN?" : "Already have an account?"} <button className="text-button" onClick={() => { setAuthMode(authMode === "login" ? "register" : "login"); setError(""); }}>{authMode === "login" ? "Create an account" : "Sign in"}</button></p>
          <p className="security-note">One account · Web and mobile</p>
        </div>
      </section>
    </main>
  );

  const navItems = ["Overview", "Training", "Progress", "Body & hydration", "Running"];
  const weekDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">O</span><span>OBSIDIAN</span></div>
        <p className="side-label">WORKSPACE</p>
        <nav>{navItems.map((item, index) => <button key={item} className={tab === item ? "nav-item active" : "nav-item"} onClick={() => setTab(item)}><span className="nav-icon">{["◫", "▦", "↗", "◉", "⌁"][index]}</span>{item}</button>)}</nav>
        <div className="sidebar-bottom"><div className="profile-mini"><span className="avatar">{(user.profile?.displayName || user.email).slice(0, 1).toUpperCase()}</span><div><strong>{user.profile?.displayName || "Athlete"}</strong><small>{shortGoal(user.profile?.goal)}</small></div></div><button className="signout" onClick={logout}>Sign out ↗</button></div>
      </aside>

      <main className="main-content">
        <header className="topbar"><div><p className="eyebrow">TRAINING OVERVIEW</p><h1>{tab}</h1></div><div className="top-actions"><span className="sync-label"><span className="status-dot" /> Account connected</span><button className="icon-button" onClick={() => void loadDashboard()} aria-label="Refresh data">↻</button></div></header>
        <div className="content-wrap">
          {(error || notice) && <div className={error ? "alert error-alert" : "alert notice-alert"}>{error || notice}<button onClick={() => { setError(""); setNotice(""); }}>×</button></div>}

          {tab === "Overview" && <>
            <section className="welcome-row"><div><p className="eyebrow">WEEKLY SUMMARY</p><h2>Welcome back, {user.profile?.displayName || "athlete"}.</h2><p className="muted">Your recent workouts and activity.</p></div><div className="date-chip">{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</div></section>
            <section className="stats-grid">
              <Stat label="SESSIONS · 7 DAYS" value={summary?.sessionsLast7Days ?? "—"} suffix="sessions" detail="Last seven days" />
              <Stat label="LATEST BODY WEIGHT" value={latestWeight ?? "—"} suffix={latestWeight === null ? "" : "kg"} detail={weights[0] ? dateLabel(weights[0].measuredAt) : "No entries yet"} />
              <Stat label="HYDRATION TODAY" value={(water.totalMl / 1000).toFixed(2)} suffix="litres" detail="Logged today" />
              <Stat label="TRAINING VOLUME" value={analytics?.weeks.slice(-1)[0]?.totalVolumeKg.toLocaleString() ?? "—"} suffix="kg" detail="Latest logged week" />
            </section>
            <section className="dashboard-grid">
              <div className="panel large-panel"><div className="panel-heading"><div><p className="eyebrow">THIS WEEK</p><h3>Weekly schedule</h3></div><button className="subtle-button" onClick={() => setTab("Training")}>View plan ↗</button></div>
                {currentPlan ? <div className="week-list">{[...currentPlan.days].sort((a,b) => a.weekday-b.weekday).map((day) => <div className="week-row" key={day.id}><span className="day-name">{weekDays[day.weekday].slice(0,3)}</span><div className="week-track"><strong>{day.title}</strong><small>{day.exercises.length ? day.exercises.length + " exercises" : "Recovery / run day"}</small></div>{day.exercises.length ? <button className="circle-button" onClick={() => { setTab("Training"); openLogger(day); }}>↗</button> : <span className="rest-pill">REST / RUN</span>}</div>)}</div> : <Empty title="No training plan yet" body="Set up your six-day Push / Pull / Legs plan. Sunday is reserved for running or recovery." action={<button className="primary" onClick={createTemplate} disabled={busy}>Create PPL template ↗</button>} /> }
              </div>
              <div className="panel"><div className="panel-heading"><div><p className="eyebrow">RECENT WORKOUTS</p><h3>Workout history</h3></div></div>
                {sessions.length ? <div className="activity-list">{sessions.slice(0,4).map((session) => <div className="activity-row" key={session.id}><span className="activity-icon">↗</span><div><strong>{session.title}</strong><small>{dateLabel(session.startedAt)} · {session.exercises.length} exercises</small></div></div>)}</div> : <p className="muted empty-inline">Completed workouts will appear here.</p>}
              </div>
            </section>
          </>}

          {tab === "Training" && <section className="panel"><div className="panel-heading"><div><p className="eyebrow">PROGRAMMING</p><h3>Your weekly plan</h3><p className="muted">Your scheduled sessions for the week.</p></div>{!currentPlan && <button className="primary" onClick={createTemplate} disabled={busy}>Create PPL template ↗</button>}</div>
            {currentPlan ? <div className="training-grid">{[...currentPlan.days].sort((a,b) => a.weekday-b.weekday).map((day) => <article className="day-card" key={day.id}><div className="day-card-top"><span>{weekDays[day.weekday]}</span><span className="day-count">{day.exercises.length ? day.exercises.length + " movements" : "Recovery"}</span></div><h3>{day.title}</h3>{day.exercises.length ? <div className="exercise-list">{day.exercises.map((item) => <div className="exercise-row" key={item.id}><span>{item.exercise.name}</span><small>{item.targetSets} × {item.repMin}–{item.repMax}</small></div>)}</div> : <p className="muted">Keep the day easy. Walk, run or recover.</p>}{day.exercises.length > 0 && <button className="outline full" onClick={() => openLogger(day)}>Log this workout ↗</button>}</article>)}</div> : <Empty title="No plan yet" body="Create a ready-made six-day Push / Pull / Legs template with Sunday reserved for running." action={<button className="primary" onClick={createTemplate} disabled={busy}>Create plan ↗</button>} />}
          </section>}

          {tab === "Progress" && <div className="progress-page">
            <section className="progress-intro">
              <p className="eyebrow">TRAINING ANALYTICS</p>
              <h2>Your work, measured.</h2>
              <p className="muted">A clear view of your training load, strength and consistency.</p>
            </section>
            <section className="progress-summary">
              <article className="progress-metric">
                <span>SESSIONS TRACKED</span>
                <strong>{analytics?.totalSessions ?? sessions.length}</strong>
                <small>Completed workouts</small>
              </article>
              <article className="progress-metric">
                <span>LATEST WEEK VOLUME</span>
                <strong>{analytics?.weeks.length ? Math.round(analytics.weeks[analytics.weeks.length - 1].totalVolumeKg).toLocaleString() : "—"}<em>{analytics?.weeks.length ? "kg" : ""}</em></strong>
                <small>Reps × load across completed sets</small>
              </article>
              <article className="progress-metric">
                <span>STRENGTH RECORDS</span>
                <strong>{analytics?.personalRecords.length ?? 0}</strong>
                <small>Estimated one-rep maxes</small>
              </article>
            </section>
            <div className="progress-layout">
              <section className="panel progress-volume-panel">
                <div className="panel-heading">
                  <div>
                    <p className="eyebrow">LAST 12 WEEKS</p>
                    <h3>Training volume</h3>
                    <p className="muted">Total weight moved in your completed working sets.</p>
                  </div>
                  <span className="chart-unit">VOLUME · KG</span>
                </div>
                {analytics?.weeks.length ? <div className="chart">
                  {analytics.weeks.slice(-12).map((week) => <div className="bar-column" key={week.weekStart}>
                    <div className="bar-value">{Math.round(week.totalVolumeKg / 100) / 10}t</div>
                    <div className="bar-track"><div className="bar-fill" style={{ height: Math.max(4, (week.totalVolumeKg / maxVolume) * 100) + "%" }} /></div>
                    <small>{dateLabel(week.weekStart)}</small>
                  </div>)}
                </div> : <div className="progress-empty"><strong>Your volume trend starts with your next workout.</strong><p>Log completed sets with reps and weight to see weekly training volume here.</p></div>}
              </section>
              <section className="panel progress-records-panel">
                <div className="panel-heading">
                  <div>
                    <p className="eyebrow">PERSONAL RECORDS</p>
                    <h3>Strength estimates</h3>
                    <p className="muted">Estimated one-rep max, based on your logged sets.</p>
                  </div>
                </div>
                {analytics?.personalRecords.length ? <div className="record-list progress-record-list">{analytics.personalRecords.slice(0, 8).map((record) => <div className="record-row progress-record-row" key={record.exerciseSlug}>
                  <div><strong>{record.exerciseName}</strong><small>{record.reps} reps · {dateLabel(record.date)}</small></div>
                  <b>{record.bestEstimated1RmKg}<small>kg est. 1RM</small></b>
                </div>)}</div> : <div className="progress-empty compact"><strong>Your strongest sets will appear here.</strong><p>Records are calculated from completed weighted sets.</p></div>}
              </section>
              <section className="panel progress-history-panel">
                <div className="panel-heading">
                  <div>
                    <p className="eyebrow">SESSION HISTORY</p>
                    <h3>Recent workouts</h3>
                  </div>
                  <span className="chart-unit">{sessions.length} RECORDED</span>
                </div>
                {sessions.length ? <div className="record-list progress-history-list">{sessions.slice(0, 6).map((session) => <div className="record-row progress-history-row" key={session.id}>
                  <div><strong>{session.title}</strong><small>{dateLabel(session.startedAt)} · {session.exercises.length} exercises</small></div>
                  <b>{session.exercises.reduce((total, item) => total + item.sets.filter((set) => set.completed).length, 0)}<small>sets</small></b>
                </div>)}</div> : <div className="progress-empty compact"><strong>No workouts recorded yet.</strong><p>Your completed sessions will build this history.</p></div>}
              </section>
            </div>
          </div>}

          {tab === "Body & hydration" && <div className="body-grid"><section className="panel"><p className="eyebrow">BODY WEIGHT</p><h3>Your recorded weigh-ins.</h3><form className="inline-form" onSubmit={addWeight}><label>Weight (kg)<input type="number" min="20" max="400" step="0.1" value={weightInput} onChange={(e) => setWeightInput(e.target.value)} placeholder="e.g. 80.0" required /></label><button className="primary">Save entry ↗</button></form><div className="record-list">{weights.slice(0,12).map((entry) => <div className="record-row" key={entry.id}><span>{dateLabel(entry.measuredAt)}</span><strong>{entry.weightKg} kg</strong></div>)}</div>{!weights.length && <p className="muted empty-inline">Your body-weight history will appear here.</p>}</section>
            <section className="panel hydration-panel"><p className="eyebrow">HYDRATION</p><h3>Water intake today.</h3><div className="water-total"><strong>{(water.totalMl / 1000).toFixed(2)}</strong><span>litres logged today</span></div><div className="water-meter"><span style={{ width: Math.min(100, water.totalMl / 3000 * 100) + "%" }} /></div><p className="muted">The bar uses 3.0 L as a reference point.</p><div className="water-actions"><button className="outline" onClick={() => void addWater(250)}>+ 250 ml</button><button className="outline" onClick={() => void addWater(500)}>+ 500 ml</button><button className="outline" onClick={() => void addWater(750)}>+ 750 ml</button></div><div className="record-list">{water.data.slice(-6).reverse().map((entry) => <div className="record-row" key={entry.id}><span>{new Date(entry.loggedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span><strong>{entry.amountMl} ml</strong></div>)}</div></section></div>}

          {tab === "Running" && <section className="panel running-panel"><div><p className="eyebrow">RUNNING · STRAVA</p><h3>Your imported running activity.</h3><p className="muted">Connect Strava to import your runs into OBSIDIAN. Only activity covered by your authorization is accessed.</p></div><div className="strava-controls"><span className={stravaConnected ? "connected-pill" : "rest-pill"}>{stravaConnected ? "Connected" : "Not connected"}</span>{stravaConnected ? <button className="primary" onClick={syncStrava} disabled={busy}>Sync activities ↻</button> : <button className="primary" onClick={connectStrava}>Connect Strava ↗</button>}</div>{activities.length ? <div className="activity-cards">{activities.map((activity) => <article className="run-card" key={activity.id}><p className="eyebrow">{activity.sportType || "RUN"} · {dateLabel(activity.startDate)}</p><h3>{activity.name}</h3><div className="run-stats"><span><b>{(activity.distanceMeters / 1000).toFixed(2)}</b><small>km</small></span><span><b>{formatDuration(activity.movingTimeSeconds)}</b><small>moving</small></span><span><b>{Math.round(activity.totalElevationGainM || 0)}</b><small>m climb</small></span></div></article>)}</div> : <p className="muted empty-inline">No imported activities yet. Connect Strava and sync to see your runs here.</p>}</section>}

          <footer className="footer-note">OBSIDIAN · TRAINING HISTORY</footer>
        </div>
      </main>

      {selectedDay && <div className="modal-backdrop" role="presentation" onClick={() => setSelectedDay(null)}><section className="log-modal multi-set-modal" role="dialog" aria-modal="true" aria-label="Log workout" onClick={(e) => e.stopPropagation()}>
        <div className="panel-heading logger-heading">
          <div>
            <p className="eyebrow">WORKOUT SESSION</p>
            <h3>{selectedDay.title}</h3>
            <p className="muted">Log each working set as you complete it.</p>
          </div>
          <button className="icon-button" type="button" onClick={() => setSelectedDay(null)} aria-label="Close workout logger">×</button>
        </div>
        <div className="logger-progress">
          <div><strong>{Object.values(logValues).flat().filter((set) => set.completed).length}</strong><span> sets completed</span></div>
          <div><strong>{Object.values(logValues).flat().length}</strong><span> sets planned</span></div>
        </div>
        <div className="load-guidance">
          <strong>Load entry</strong>
          <span>Dumbbells: per hand · Barbells: bar + plates · Machines: stack value</span>
        </div>
        <form onSubmit={saveWorkout}>
          <div className="log-list multi-set-list">
            {selectedDay.exercises.map((item) => {
              const guidance = getExerciseLogGuidance(item.exercise);
              const sets = logValues[item.exercise.slug] || [];
              const completeCount = sets.filter((set) => set.completed).length;
              return <section className="log-exercise-card" key={item.id}>
                <div className="log-exercise-heading">
                  <div>
                    <h4>{item.exercise.name}</h4>
                    <p>{item.targetSets} target sets · {item.repMin}–{item.repMax} {guidance.repsLabel.toLowerCase()} · {item.restSeconds}s rest</p>
                  </div>
                  <span className="exercise-complete-count">{completeCount}/{sets.length}</span>
                </div>
                <div className="set-grid-header">
                  <span>SET</span>
                  <span>{guidance.repsLabel.toUpperCase()}</span>
                  <span>{guidance.loadLabel}</span>
                  <span>DONE</span>
                </div>
                {sets.map((set, setIndex) => <div className={set.completed ? "multi-set-row completed" : "multi-set-row"} key={setIndex}>
                  <span className="set-number">{String(setIndex + 1).padStart(2, "0")}</span>
                  <label className="set-input-wrap">
                    <span className="sr-only">{item.exercise.name} set {setIndex + 1} {guidance.repsLabel}</span>
                    <input
                      type="number"
                      min="1"
                      max="3600"
                      value={set.reps}
                      onChange={(e) => updateLogSet(item.exercise.slug, setIndex, { reps: e.target.value })}
                      aria-label={`${item.exercise.name}, set ${setIndex + 1}, ${guidance.repsLabel}`}
                    />
                  </label>
                  <label className="set-input-wrap">
                    <span className="sr-only">{item.exercise.name} set {setIndex + 1} {guidance.loadLabel}</span>
                    <input
                      type="number"
                      min="0"
                      max="1000"
                      step="0.5"
                      placeholder={item.exercise.equipment === "Bodyweight" ? "0" : "—"}
                      value={set.weight}
                      onChange={(e) => updateLogSet(item.exercise.slug, setIndex, { weight: e.target.value })}
                      aria-label={`${item.exercise.name}, set ${setIndex + 1}, ${guidance.loadLabel}`}
                    />
                  </label>
                  <button
                    type="button"
                    className={set.completed ? "set-complete active" : "set-complete"}
                    onClick={() => updateLogSet(item.exercise.slug, setIndex, { completed: !set.completed })}
                    aria-label={`${set.completed ? "Unmark" : "Mark"} set ${setIndex + 1} completed for ${item.exercise.name}`}
                    aria-pressed={set.completed}
                  >{set.completed ? "✓" : "Done"}</button>
                </div>)}
                <div className="exercise-card-footer">
                  <span className="field-hint">{guidance.loadHint}</span>
                  <button type="button" className="add-set-button" disabled={sets.length >= 30} onClick={() => addLogSet(item)}>+ Add set</button>
                </div>
              </section>;
            })}
          </div>
          {error && <p className="error logger-error" role="alert">{error}</p>}
          <div className="modal-actions logger-actions">
            <button className="outline" type="button" onClick={() => setSelectedDay(null)}>Cancel</button>
            <button className="primary" disabled={busy}>{busy ? "Saving session…" : "Save session"}</button>
          </div>
        </form>
        <p className="muted modal-note">Completed sets are saved to your training history. Unchecked sets remain recorded as incomplete.</p>
      </section></div>}
    </div>
  );
}

function Stat({ label, value, suffix, detail }: { label: string; value: string | number; suffix: string; detail: string }) {
  return <article className="stat-card"><p className="eyebrow">{label}</p><div className="stat-value">{value}<small>{suffix}</small></div><p className="muted">{detail}</p></article>;
}
function Empty({ title, body, action }: { title: string; body: string; action: ReactNode }) {
  return <div className="empty-state"><span className="empty-symbol">O</span><h3>{title}</h3><p className="muted">{body}</p>{action}</div>;
}
