import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  ACCESS_KEY,
  API_URL,
  REFRESH_KEY,
  clearTokens,
  request,
  saveTokens,
  setAuthExpiredHandler,
} from "./lib/api";
import { createSubmissionGate, submitAuthRequest } from "./lib/auth";
import StravaPanel from "./components/StravaPanel";
import PlanBuilderModal from "./components/PlanBuilderModal";
import { selectPlanId } from "./lib/plan-builder";

type User = {
  id: string;
  email: string;
  profile?: {
    displayName?: string | null;
    goal?: string;
    heightCm?: number | null;
    trainingDays?: number;
    experience?: string | null;
    hydrationGoalMl?: number | null;
  } | null;
};
type Exercise = { slug: string; name: string; equipment?: string };
type LogSetValue = { reps: string; weight: string; completed: boolean };
type PlanExercise = { id: string; targetSets: number; repMin: number; repMax: number; restSeconds: number; exercise: Exercise };
type PlanDay = { id: string; weekday: number; title: string; exercises: PlanExercise[] };
type Plan = { id: string; name: string; days: PlanDay[] };
type WeekMetric = { weekStart: string; totalVolumeKg: number; workingSets: number; sessions: number };
type Analytics = { range: string; weeks: WeekMetric[]; personalRecords: { exerciseSlug: string; exerciseName: string; bestWeightKg: number; bestEstimated1RmKg: number; reps: number; date: string }[]; totalSessions: number };
type AnalyticsRange = "7" | "30" | "90" | "all";
type Session = { id: string; title: string; startedAt: string; finishedAt?: string | null; exercises: { exercise: Exercise; sets: { reps?: number | null; weightKg?: number | null; completed: boolean }[] }[] };
type Summary = { sessionsLast7Days: number; latestWeightKg: number | null; waterMlLast7Days: number };
type WeightEntry = { id: string; weightKg: number; measuredAt: string };
type WaterData = { totalMl: number; data: { id: string; amountMl: number; loggedAt: string }[] };
type HydrationHistory = { range: number; data: { date: string; totalMl: number; entries: number }[] };
function dateLabel(value: string) {
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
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
  const [authSubmissionGate] = useState(createSubmissionGate);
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
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [planBuilderOpen, setPlanBuilderOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState<AnalyticsRange>("90");
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState("");
  const analyticsRequestSequence = useRef(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [weights, setWeights] = useState<WeightEntry[]>([]);
  const [water, setWater] = useState<WaterData>({ totalMl: 0, data: [] });
  const [hydrationHistory, setHydrationHistory] = useState<HydrationHistory | null>(null);
  const [hydrationHistoryRange, setHydrationHistoryRange] = useState<7 | 30 | 90>(7);
  const [hydrationHistoryLoading, setHydrationHistoryLoading] = useState(false);
  const [hydrationHistoryError, setHydrationHistoryError] = useState("");
  const [hydrationHistoryRetry, setHydrationHistoryRetry] = useState(0);
  const [hydrationGoalMl, setHydrationGoalMl] = useState(2_500);
  const [stravaCallbackStatus, setStravaCallbackStatus] = useState<string | null>(null);
  const [weightInput, setWeightInput] = useState("");
  const [selectedDay, setSelectedDay] = useState<PlanDay | null>(null);
  const [loggerStartedAt, setLoggerStartedAt] = useState<string>("");
  const [logValues, setLogValues] = useState<Record<string, LogSetValue[]>>({});
  const [notice, setNotice] = useState("");
  const [profileName, setProfileName] = useState("");
  const [profileGoal, setProfileGoal] = useState("GENERAL_FITNESS");
  const [profileHeight, setProfileHeight] = useState("");
  const [profileDays, setProfileDays] = useState("4");
  const [profileExperience, setProfileExperience] = useState("Intermediate");
  const clearStravaCallbackStatus = useCallback(() => setStravaCallbackStatus(null), []);

  const loadDashboard = useCallback(async () => {
    setError("");
    const analyticsRequestId = ++analyticsRequestSequence.current;
    setAnalyticsLoading(true);
    const results = await Promise.allSettled([
      request<{ data: Plan[] }>("/api/v1/plans/"),
      request<{ data: Session[] }>("/api/v1/workout-sessions/recent"),
      request<Analytics>(`/api/v1/metrics/analytics?range=${analyticsRange}`),
      request<Summary>("/api/v1/metrics/summary"),
      request<{ data: WeightEntry[] }>("/api/v1/metrics/body-weight"),
      request<WaterData>(`/api/v1/metrics/hydration/today?timeZone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC")}`),
    ]);
    if (results[0].status === "fulfilled") setPlans(results[0].value.data);
    if (results[1].status === "fulfilled") setSessions(results[1].value.data);
    if (analyticsRequestId === analyticsRequestSequence.current) {
      if (results[2].status === "fulfilled") {
        setAnalytics(results[2].value);
        setAnalyticsError("");
      } else setAnalyticsError("Progress data could not be loaded. Retry the request.");
      setAnalyticsLoading(false);
    }
    if (results[3].status === "fulfilled") setSummary(results[3].value);
    if (results[4].status === "fulfilled") setWeights(results[4].value.data);
    if (results[5].status === "fulfilled") setWater(results[5].value);
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length === results.length) setError("Unable to reach the OBSIDIAN API. Check the API URL and server status.");
  }, [analyticsRange]);

  useEffect(() => {
    setAuthExpiredHandler(() => {
      setUser(null);
      setPlans([]);
      setSessions([]);
      setAnalytics(null);
      setSelectedDay(null);
    });
    return () => setAuthExpiredHandler(null);
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    const callbackStatus = url.searchParams.get("strava");
    if (!callbackStatus) return;
    setTab("Running");
    setStravaCallbackStatus(callbackStatus);
    url.searchParams.delete("strava");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useEffect(() => {
    const token = sessionStorage.getItem(ACCESS_KEY);
    if (!token) { setChecking(false); return; }
    request<{ user: User }>("/api/v1/auth/me")
      .then((result) => setUser(result.user))
      .catch(() => { clearTokens(); })
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => { if (user) void loadDashboard(); }, [user, loadDashboard]);

  useEffect(() => {
    if (!user) {
      setHydrationHistory(null);
      setHydrationHistoryError("");
      return;
    }
    let active = true;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    setHydrationHistoryLoading(true);
    setHydrationHistoryError("");
    request<HydrationHistory>(`/api/v1/metrics/hydration/history?days=${hydrationHistoryRange}&timeZone=${encodeURIComponent(timeZone)}`)
      .then((result) => { if (active) setHydrationHistory(result); })
      .catch(() => { if (active) setHydrationHistoryError("Hydration history could not be loaded. Retry when the API is available."); })
      .finally(() => { if (active) setHydrationHistoryLoading(false); });
    return () => { active = false; };
  }, [user?.id, hydrationHistoryRange, water.totalMl, hydrationHistoryRetry]);

  useEffect(() => {
    setSelectedPlanId((current) => selectPlanId(plans.map((plan) => plan.id), current));
  }, [plans]);

  useEffect(() => {
    if (!user) return;
    setProfileName(user.profile?.displayName ?? "");
    setProfileGoal(user.profile?.goal ?? "GENERAL_FITNESS");
    setProfileHeight(user.profile?.heightCm ? String(user.profile.heightCm) : "");
    setProfileDays(String(user.profile?.trainingDays ?? 4));
    setProfileExperience(user.profile?.experience ?? "Intermediate");
    const serverGoal = user.profile?.hydrationGoalMl;
    if (typeof serverGoal === "number" && serverGoal >= 500 && serverGoal <= 7_000) {
      setHydrationGoalMl(serverGoal);
      return;
    }
    try {
      const stored = Number(localStorage.getItem(`obsidian.hydration-goal.${user.id}`));
      if (Number.isInteger(stored) && stored >= 500 && stored <= 7_000) setHydrationGoalMl(stored);
      else setHydrationGoalMl(2_500);
    } catch {
      setHydrationGoalMl(2_500);
    }
  }, [user?.id, user?.profile?.hydrationGoalMl]);

  const currentPlan = plans.find((plan) => plan.id === selectedPlanId) ?? plans[0] ?? null;
  const latestWeight = weights[0]?.weightKg ?? summary?.latestWeightKg ?? null;
  const maxVolume = useMemo(() => Math.max(1, ...(analytics?.weeks.map((week) => week.totalVolumeKg) || [1])), [analytics]);
  const maxHydration = Math.max(1, ...(hydrationHistory?.data.map((day) => day.totalMl) ?? [1]));

  async function handleAuth(event: FormEvent) {
    event.preventDefault();
    if (!authSubmissionGate.enter()) return;
    setBusy(true); setError("");
    try {
      const payload = await submitAuthRequest<User>({
        apiUrl: API_URL,
        mode: authMode,
        email,
        password,
        displayName,
        goal,
      });
      saveTokens({ accessToken: payload.accessToken, refreshToken: payload.refreshToken });
      setUser(payload.user);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong.");
    } finally {
      authSubmissionGate.leave();
      setBusy(false);
    }
  }

  async function logout() {
    const refreshToken = sessionStorage.getItem(REFRESH_KEY);
    if (refreshToken) {
      try { await fetch(API_URL + "/api/v1/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken }) }); } catch { /* local logout still proceeds */ }
    }
    clearTokens();
    setUser(null); setPlans([]); setSelectedPlanId(""); setSessions([]); setAnalytics(null); setSelectedDay(null);
  }

  async function createTemplate() {
    setBusy(true); setError("");
    try {
      const result = await request<{ plan: Plan }>("/api/v1/plans/templates/ppl-6", { method: "POST", body: JSON.stringify({}) });
      setSelectedPlanId(result.plan.id);
      await loadDashboard(); setNotice("Your six-day training plan is ready.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to create plan."); }
    finally { setBusy(false); }
  }

  function openLogger(day: PlanDay) {
    setSelectedDay(day);
    setLoggerStartedAt(new Date().toISOString());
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
        if (!Number.isInteger(reps) || reps < 1 || reps > 100) {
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
          startedAt: loggerStartedAt || now,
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
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const result = await request<WaterData>(`/api/v1/metrics/hydration/today?timeZone=${encodeURIComponent(timeZone)}`);
      setWater(result); setNotice(amountMl + " ml added to today's hydration.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to log water."); }
  }

  function adjustHydrationGoal(delta: number) {
    const next = Math.max(500, Math.min(7_000, hydrationGoalMl + delta));
    setHydrationGoalMl(next);
    if (user) {
      try { localStorage.setItem(`obsidian.hydration-goal.${user.id}`, String(next)); } catch { /* local fallback */ }
      void request<{ profile: NonNullable<User["profile"]> }>("/api/v1/profile", {
        method: "PUT",
        body: JSON.stringify({ hydrationGoalMl: next }),
      }).then((result) => {
        setUser((current) => current ? { ...current, profile: result.profile } : current);
      }).catch(() => undefined);
    }
  }

  async function deletePlan(plan: Plan) {
    if (!window.confirm(`Delete “${plan.name}”? Existing logged workouts from this plan will remain in your history.`)) return;
    setBusy(true);
    setError("");
    try {
      await request<void>(`/api/v1/plans/${encodeURIComponent(plan.id)}`, { method: "DELETE" });
      await loadDashboard();
      setNotice(`Deleted “${plan.name}”.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to delete plan.");
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const heightValue = profileHeight.trim() ? Number(profileHeight) : null;
      if (heightValue !== null && (!Number.isFinite(heightValue) || heightValue < 80 || heightValue > 250)) {
        throw new Error("Height must be between 80 and 250 cm.");
      }
      const daysValue = Number(profileDays);
      if (!Number.isInteger(daysValue) || daysValue < 1 || daysValue > 7) {
        throw new Error("Training days must be between 1 and 7.");
      }
      const result = await request<{ profile: NonNullable<User["profile"]> }>("/api/v1/profile", {
        method: "PUT",
        body: JSON.stringify({
          displayName: profileName.trim() || undefined,
          goal: profileGoal,
          heightCm: heightValue,
          trainingDays: daysValue,
          experience: profileExperience.trim() || null,
          hydrationGoalMl,
        }),
      });
      setUser((current) => current ? { ...current, profile: result.profile } : current);
      setNotice("Profile updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update profile.");
    } finally {
      setBusy(false);
    }
  }

  async function exportAccountData() {
    setBusy(true);
    setError("");
    try {
      const data = await request<Record<string, unknown>>("/api/v1/auth/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `obsidian-export-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setNotice("Your OBSIDIAN data export has been downloaded.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to export account data.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    if (!window.confirm("Permanently delete your OBSIDIAN account and all associated workouts, plans, and metrics? This cannot be undone.")) return;
    setBusy(true);
    setError("");
    try {
      await request<void>("/api/v1/auth/account", {
        method: "DELETE",
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      clearTokens();
      setUser(null); setPlans([]); setSessions([]); setAnalytics(null); setSelectedDay(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to delete account.");
    } finally {
      setBusy(false);
    }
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

  if (checking) return <div className="boot"><img className="brand-art boot-brand-art" src="/branding/obsidian-master.png" alt="OBSIDIAN" /><p>Loading OBSIDIAN…</p></div>;

  if (!user) return (
    <main className="auth-shell">
      <section className="auth-story">
        <div className="brand"><img className="brand-art auth-brand-art" src="/branding/obsidian-master.png" alt="OBSIDIAN" /></div>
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

  const navItems = ["Overview", "Training", "Progress", "Body & hydration", "Running", "Profile"];
  const weekDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><img className="brand-art sidebar-brand-art" src="/branding/obsidian-master.png" alt="OBSIDIAN" /></div>
        <p className="side-label">WORKSPACE</p>
        <nav>{navItems.map((item, index) => <button key={item} className={tab === item ? "nav-item active" : "nav-item"} onClick={() => setTab(item)}><span className="nav-icon">{["◫", "▦", "↗", "◉", "⌁", "◎"][index]}</span><span className="nav-label">{item}</span></button>)}</nav>
        <div className="sidebar-bottom"><div className="profile-mini"><span className="avatar">{(user.profile?.displayName || user.email).slice(0, 1).toUpperCase()}</span><div><strong>{user.profile?.displayName || "Athlete"}</strong><small>{shortGoal(user.profile?.goal)}</small></div></div><button className="signout" onClick={logout}>Sign out ↗</button></div>
      </aside>

      <main className="main-content">
        <header className="topbar"><div><p className="eyebrow">TRAINING OVERVIEW</p><h1>{tab}</h1></div><div className="top-actions"><span className="sync-label"><span className="status-dot" /> Account connected</span><button className="icon-button" onClick={() => void loadDashboard()} aria-label="Refresh data">↻</button><button type="button" className="mobile-signout" onClick={() => void logout()} aria-label="Sign out">Sign out ↗</button></div></header>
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
                {currentPlan ? <div className="week-list">{[...currentPlan.days].sort((a,b) => a.weekday-b.weekday).map((day) => <div className="week-row" key={day.id}><span className="day-name">{weekDays[day.weekday].slice(0,3)}</span><div className="week-track"><strong>{day.title}</strong><small>{day.exercises.length ? day.exercises.length + " exercises" : "Rest / recovery"}</small></div>{day.exercises.length ? <button className="circle-button" onClick={() => { setTab("Training"); openLogger(day); }}>↗</button> : <span className="rest-pill">REST</span>}</div>)}</div> : <Empty title="No training plan yet" body="Build a schedule around your own days and movements, or choose a ready-made plan." action={<div className="empty-actions"><button className="primary" onClick={() => setPlanBuilderOpen(true)}>Build a custom plan ↗</button><button className="outline" onClick={createTemplate} disabled={busy}>Add PPL template</button></div>} /> }
              </div>
              <div className="panel"><div className="panel-heading"><div><p className="eyebrow">RECENT WORKOUTS</p><h3>Workout history</h3></div></div>
                {sessions.length ? <div className="activity-list">{sessions.slice(0,4).map((session) => <div className="activity-row" key={session.id}><span className="activity-icon">↗</span><div><strong>{session.title}</strong><small>{dateLabel(session.startedAt)} · {session.exercises.length} exercises</small></div></div>)}</div> : <p className="muted empty-inline">Completed workouts will appear here.</p>}
              </div>
            </section>
          </>}

          {tab === "Training" && <section className="panel"><div className="panel-heading"><div><p className="eyebrow">PROGRAMMING</p><h3>Your weekly plan</h3><p className="muted">Your scheduled sessions for the week.</p></div></div>
            <div className="planner-toolbar">
              {plans.length > 1 ? <label className="plan-select-label">Active plan<select value={currentPlan?.id ?? ""} onChange={(event) => setSelectedPlanId(event.target.value)} aria-label="Select active workout plan">{plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</select></label> : currentPlan ? <p className="muted active-plan-name">Active plan · <strong>{currentPlan.name}</strong></p> : null}
              <div className="planner-actions">
                <button className="outline" onClick={() => { setEditingPlan(null); setPlanBuilderOpen(true); }}>Create custom plan</button>
                {currentPlan ? <button className="outline" onClick={() => { setEditingPlan(currentPlan); setPlanBuilderOpen(true); }}>Edit plan</button> : null}
                {currentPlan ? <button className="subtle-button danger-link" onClick={() => void deletePlan(currentPlan)} disabled={busy}>Delete plan</button> : null}
                <button className="subtle-button" onClick={createTemplate} disabled={busy}>{busy ? "Adding…" : "Add PPL template"}</button>
              </div>
            </div>
            {currentPlan ? <div className="training-grid">{[...currentPlan.days].sort((a,b) => a.weekday-b.weekday).map((day) => <article className="day-card" key={day.id}><div className="day-card-top"><span>{weekDays[day.weekday]}</span><span className="day-count">{day.exercises.length ? day.exercises.length + " movements" : "Recovery"}</span></div><h3>{day.title}</h3>{day.exercises.length ? <div className="exercise-list">{day.exercises.map((item) => <div className="exercise-row" key={item.id}><span>{item.exercise.name}</span><small>{item.targetSets} × {item.repMin}–{item.repMax}</small></div>)}</div> : <p className="muted">Keep the day easy. Walk, run or recover.</p>}{day.exercises.length > 0 && <button className="outline full" onClick={() => openLogger(day)}>Log this workout ↗</button>}</article>)}</div> : <Empty title="No plan yet" body="Create a custom plan around your own training days, or add the optional ready-made template." action={<div className="empty-actions"><button className="primary" onClick={() => setPlanBuilderOpen(true)}>Build a custom plan ↗</button><button className="outline" onClick={createTemplate} disabled={busy}>Add PPL template</button></div>} />}
          </section>}

          {tab === "Progress" && <div className="progress-page">
            <section className="progress-intro">
              <p className="eyebrow">TRAINING ANALYTICS</p>
              <h2>Your work, measured.</h2>
              <p className="muted">A clear view of your training load, strength and consistency.</p>
            </section>
            <section className="progress-summary">
              <article className="progress-metric">
                <span>SESSIONS IN RANGE</span>
                <strong>{analytics?.totalSessions ?? sessions.length}</strong>
                <small>{analyticsRange === "all" ? "All completed workouts" : `Last ${analyticsRange} days`}</small>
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
            <div className="analytics-range" role="group" aria-label="Progress date range">
              <span>SHOW</span>
              {([{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "all", label: "All time" }] as const).map((option) => <button key={option.value} type="button" className={analyticsRange === option.value ? "range-button active" : "range-button"} aria-pressed={analyticsRange === option.value} onClick={() => {
                if (analyticsRange === option.value) return;
                setAnalytics(null);
                setAnalyticsRange(option.value);
              }}>{option.label}</button>)}
              {analyticsLoading ? <span className="range-loading" role="status">Updating…</span> : null}
            </div>
            {analyticsError ? <div className="alert error-alert" role="alert">{analyticsError}<button type="button" onClick={() => void loadDashboard()} aria-label="Retry progress analytics">Retry ↻</button></div> : null}
            <div className="progress-layout">
              <section className="panel progress-volume-panel">
                <div className="panel-heading">
                  <div>
                    <p className="eyebrow">{analyticsRange === "all" ? "ALL-TIME HISTORY" : `LAST ${analyticsRange} DAYS`}</p>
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
                {sessions.length ? <div className="record-list progress-history-list">{sessions.slice(0, 8).map((session) => {
                  const isOpen = expandedSessionId === session.id;
                  const completedCount = session.exercises.reduce((total, item) => total + item.sets.filter((set) => set.completed).length, 0);
                  return <div className="progress-history-item" key={session.id}>
                    <button
                      type="button"
                      className="record-row progress-history-row history-toggle"
                      aria-expanded={isOpen}
                      onClick={() => setExpandedSessionId(isOpen ? null : session.id)}
                    >
                      <div><strong>{session.title}</strong><small>{dateLabel(session.startedAt)} · {session.exercises.length} exercises · {isOpen ? "Hide sets" : "View sets"}</small></div>
                      <b>{completedCount}<small>sets</small></b>
                    </button>
                    {isOpen ? <div className="history-detail-list">
                      {session.exercises.map((exerciseLog, idx) => (
                        <div className="history-exercise-detail" key={`${session.id}-${exerciseLog.exercise.slug}-${idx}`}>
                          <strong>{exerciseLog.exercise.name}</strong>
                          <div className="history-set-pills">
                            {exerciseLog.sets.map((set, setIdx) => (
                              <span key={setIdx} className={set.completed ? "history-set-pill done" : "history-set-pill"}>
                                #{setIdx + 1}: {set.reps ?? "—"} × {set.weightKg ?? "—"} kg{set.completed ? " ✓" : ""}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div> : null}
                  </div>;
                })}</div> : <div className="progress-empty compact"><strong>No workouts recorded yet.</strong><p>Your completed sessions will build this history.</p></div>}
              </section>
            </div>
          </div>}

          {tab === "Body & hydration" && <div className="body-grid"><section className="panel"><p className="eyebrow">BODY WEIGHT</p><h3>Your recorded weigh-ins.</h3><form className="inline-form" onSubmit={addWeight}><label>Weight (kg)<input type="number" min="20" max="400" step="0.1" value={weightInput} onChange={(e) => setWeightInput(e.target.value)} placeholder="e.g. 80.0" required /></label><button className="primary">Save entry ↗</button></form><div className="record-list">{weights.slice(0,12).map((entry) => <div className="record-row" key={entry.id}><span>{dateLabel(entry.measuredAt)}</span><strong>{entry.weightKg} kg</strong></div>)}</div>{!weights.length && <p className="muted empty-inline">Your body-weight history will appear here.</p>}</section>
            <section className="panel hydration-panel">
              <p className="eyebrow">HYDRATION</p><h3>Water intake today.</h3>
              <div className="water-total"><strong>{(water.totalMl / 1000).toFixed(2)}</strong><span>of {(hydrationGoalMl / 1000).toFixed(2)} litres</span></div>
              <div className="water-meter"><span style={{ width: Math.min(100, water.totalMl / hydrationGoalMl * 100) + "%" }} /></div>
              <p className="muted">{Math.max(0, hydrationGoalMl - water.totalMl).toLocaleString()} ml remaining · {Math.min(100, Math.round(water.totalMl / hydrationGoalMl * 100))}% of goal</p>
              <div className="water-actions"><button className="outline" disabled={hydrationGoalMl <= 500} onClick={() => adjustHydrationGoal(-250)} aria-label="Lower daily hydration goal">Goal −250 ml</button><button className="outline" disabled={hydrationGoalMl >= 7_000} onClick={() => adjustHydrationGoal(250)} aria-label="Raise daily hydration goal">Goal +250 ml</button></div>
              <div className="water-actions"><button className="outline" onClick={() => void addWater(250)}>+ 250 ml</button><button className="outline" onClick={() => void addWater(500)}>+ 500 ml</button><button className="outline" onClick={() => void addWater(750)}>+ 750 ml</button></div>
              <p className="muted">Water entries and your daily goal sync to your OBSIDIAN account.</p>
              <div className="record-list">{water.data.slice(-6).reverse().map((entry) => <div className="record-row" key={entry.id}><span>{new Date(entry.loggedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span><strong>{entry.amountMl} ml</strong></div>)}</div>
              <div className="hydration-history">
                <div className="hydration-history-heading"><div><p className="eyebrow">DAILY HISTORY</p><h3>Intake trend</h3></div><div className="hydration-history-ranges" aria-label="Hydration history range">{([7, 30, 90] as const).map((days) => <button key={days} type="button" className={`range-button${hydrationHistoryRange === days ? " active" : ""}`} aria-pressed={hydrationHistoryRange === days} onClick={() => setHydrationHistoryRange(days)}>{days}D</button>)}</div></div>
                {hydrationHistoryLoading ? <p className="muted" role="status">Loading saved hydration history…</p> : hydrationHistoryError ? <div className="hydration-history-error"><p className="error" role="alert">{hydrationHistoryError}</p><button type="button" className="outline" onClick={() => setHydrationHistoryRetry((value) => value + 1)}>Retry</button></div> : hydrationHistory?.data.some((day) => day.entries > 0) ? <div className="hydration-history-scroll"><div className="hydration-history-chart" role="img" aria-label={`Daily water intake for the last ${hydrationHistoryRange} days in millilitres`}>{hydrationHistory.data.map((day) => { const height = day.totalMl > 0 ? Math.max(3, day.totalMl / maxHydration * 100) : 0; const labelDate = new Date(`${day.date}T12:00:00Z`); return <div className="hydration-history-column" key={day.date} title={`${labelDate.toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${day.totalMl.toLocaleString()} ml`}><div className="hydration-history-track"><span className="hydration-history-fill" style={{ height: `${height}%` }} /></div><small>{labelDate.toLocaleDateString(undefined, { day: "numeric" })}</small></div>; })}</div></div> : <p className="muted">Log water to build your daily intake history.</p>}
              </div>
            </section></div>}

          {tab === "Running" && <StravaPanel
            callbackStatus={stravaCallbackStatus}
            onCallbackHandled={clearStravaCallbackStatus}
          />}

          {tab === "Profile" && <div className="body-grid">
            <section className="panel">
              <p className="eyebrow">TRAINING PROFILE</p>
              <h3>Your preferences</h3>
              <form className="auth-form" onSubmit={(e) => void saveProfile(e)}>
                <label>Display name<input value={profileName} onChange={(e) => setProfileName(e.target.value)} maxLength={60} placeholder="Your name" /></label>
                <label>Primary goal<select value={profileGoal} onChange={(e) => setProfileGoal(e.target.value)}><option value="GENERAL_FITNESS">General fitness</option><option value="HYPERTROPHY">Muscle building</option><option value="STRENGTH">Strength</option><option value="FAT_LOSS">Fat loss</option></select></label>
                <label>Height (cm)<input type="number" min="80" max="250" step="0.5" value={profileHeight} onChange={(e) => setProfileHeight(e.target.value)} placeholder="e.g. 178" /></label>
                <label>Training days per week<input type="number" min="1" max="7" value={profileDays} onChange={(e) => setProfileDays(e.target.value)} /></label>
                <label>Experience<select value={profileExperience} onChange={(e) => setProfileExperience(e.target.value)}><option value="Beginner">Beginner</option><option value="Intermediate">Intermediate</option><option value="Advanced">Advanced</option></select></label>
                <button className="primary" disabled={busy}>{busy ? "Saving…" : "Save profile ↗"}</button>
              </form>
            </section>
            <section className="panel">
              <p className="eyebrow">ACCOUNT & PRIVACY</p>
              <h3>{user.email}</h3>
              <p className="muted">Export a JSON copy of your workouts, plans, body weight, hydration, and activity imports, or permanently delete your account.</p>
              <div className="account-actions">
                <button type="button" className="outline" disabled={busy} onClick={() => void exportAccountData()}>Export my data (JSON) ↗</button>
                <button type="button" className="outline" disabled={busy} onClick={() => void logout()}>Sign out ↗</button>
                <button type="button" className="outline danger-button" disabled={busy} onClick={() => void deleteAccount()}>Delete account permanently</button>
              </div>
            </section>
          </div>}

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
                      max="100"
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
      {planBuilderOpen && <PlanBuilderModal initialPlan={editingPlan} onClose={() => { setPlanBuilderOpen(false); setEditingPlan(null); }} onCreated={(planId) => {
        setSelectedPlanId(planId);
        setPlanBuilderOpen(false);
        setEditingPlan(null);
        void loadDashboard();
        setNotice(editingPlan ? "Your workout plan has been updated." : "Your custom plan is saved to your account.");
      }} />}
    </div>
  );
}

function Stat({ label, value, suffix, detail }: { label: string; value: string | number; suffix: string; detail: string }) {
  return <article className="stat-card"><p className="eyebrow">{label}</p><div className="stat-value">{value}<small>{suffix}</small></div><p className="muted">{detail}</p></article>;
}
function Empty({ title, body, action }: { title: string; body: string; action: ReactNode }) {
  return <div className="empty-state"><span className="empty-symbol">O</span><h3>{title}</h3><p className="muted">{body}</p>{action}</div>;
}
