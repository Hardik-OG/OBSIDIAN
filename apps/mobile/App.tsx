import React, { useEffect, useMemo, useState } from "react";
import AuthScreen from "./src/screens/AuthScreen";
import PlanBuilderScreen from "./src/screens/PlanBuilderScreen";
import ProfileOnboardingScreen from "./src/screens/ProfileOnboardingScreen";
import StravaScreen from "./src/screens/StravaScreen";
import { ApiError, type AuthUser, apiRequest, restoreSession, signOut } from "./src/lib/api";
import {
  SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity,
  View,
} from "react-native";

type Tab = "Today" | "Plan" | "Run" | "Progress" | "Profile";
type Exercise = { id: string; name: string; focus: string; sets: number; reps: string; rest: number; };
type SavedPlan = {
  id: string;
  name: string;
  days: Array<{ id: string; weekday: number; title: string; exercises: Array<{ id: string; exercise: { name: string; slug: string } }> }>;
};
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const palette = {
  bg: "#090A0B", panel: "#17191C", panel2: "#202328", line: "#30343A",
  gold: "#BFA477", ivory: "#F2F0EA", muted: "#96999F", green: "#9EB49A",
};
const week = [
  { day: "MON", title: "Push A", detail: "Chest · Shoulders · Triceps", state: "Done" },
  { day: "TUE", title: "Pull A", detail: "Back · Biceps · Rear delts", state: "Today" },
  { day: "WED", title: "Legs A", detail: "Quads · Hamstrings · Calves", state: "Next" },
  { day: "THU", title: "Push B", detail: "Chest · Shoulders · Triceps", state: "Next" },
  { day: "FRI", title: "Pull B", detail: "Back · Biceps · Rear delts", state: "Next" },
  { day: "SAT", title: "Legs B + Core", detail: "Lower body · Core", state: "Next" },
  { day: "SUN", title: "Run", detail: "Strava activity · Easy / intervals", state: "Run" },
];
const exercises: Exercise[] = [
  { id: "lat-pulldown", name: "Lat Pulldown", focus: "Lats · Upper back", sets: 3, reps: "8–12", rest: 90 },
  { id: "seated-row", name: "Seated Cable Row", focus: "Mid back · Rhomboids", sets: 3, reps: "10–12", rest: 90 },
  { id: "face-pull", name: "Face Pull", focus: "Rear delts · Traps", sets: 3, reps: "12–15", rest: 60 },
  { id: "db-curl", name: "Dumbbell Curl", focus: "Biceps", sets: 3, reps: "10–12", rest: 60 },
];

function Action({ label, onPress, secondary = false }: { label: string; onPress: () => void; secondary?: boolean }) {
  return <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={[styles.action, secondary && styles.secondaryAction]}>
    <Text style={[styles.actionText, secondary && styles.secondaryActionText]}>{label}</Text>
  </TouchableOpacity>;
}
function SectionTitle({ children, right }: { children: string; right?: string }) {
  return <View style={styles.sectionTitle}><Text style={styles.sectionHeading}>{children}</Text>{right ? <Text style={styles.sectionRight}>{right}</Text> : null}</View>;
}
function Brand() {
  return <View style={styles.brandRow}><View style={styles.mark}><Text style={styles.markText}>◇</Text></View><View><Text style={styles.brand}>OBSIDIAN</Text><Text style={styles.brandSub}>PERSONAL PERFORMANCE SYSTEM</Text></View></View>;
}

export default function App() {
  const [tab, setTab] = useState<Tab>("Today");
  const [workoutOpen, setWorkoutOpen] = useState(false);
  const [completed, setCompleted] = useState<Record<string, boolean>>({});
  const [water, setWater] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [finished, setFinished] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [setValues, setSetValues] = useState<Record<string, { reps: string; weightKg: string }>>({});
  const [workoutStartedAt, setWorkoutStartedAt] = useState(new Date().toISOString());
  const [workoutBusy, setWorkoutBusy] = useState(false);
  const [workoutSaveError, setWorkoutSaveError] = useState("");
  const [planBuilderOpen, setPlanBuilderOpen] = useState(false);
  const [planStatus, setPlanStatus] = useState("");
  const [savedPlans, setSavedPlans] = useState<SavedPlan[]>([]);
  const [plansLoading, setPlansLoading] = useState(false);
  const [restRemaining, setRestRemaining] = useState(0);
  const [waterError, setWaterError] = useState("");
  const [weeklySessions, setWeeklySessions] = useState(0);
  const [latestWeight, setLatestWeight] = useState<number | null>(null);
  const [weightInput, setWeightInput] = useState("");
  const [weightStatus, setWeightStatus] = useState("");

  useEffect(() => {
    let active = true;
    restoreSession()
      .then((restored) => { if (active) setUser(restored); })
      .catch(() => { if (active) setUser(null); })
      .finally(() => { if (active) setBootstrapping(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!user) return;
    setPlansLoading(true);
    apiRequest<{ data: SavedPlan[] }>("/api/v1/plans")
      .then((result) => setSavedPlans(result.data))
      .catch(() => setSavedPlans([]))
      .finally(() => setPlansLoading(false));
    apiRequest<{ totalMl: number }>("/api/v1/metrics/hydration/today")
      .then((result) => setWater(result.totalMl))
      .catch(() => undefined);
    apiRequest<{ sessionsLast7Days: number; latestWeightKg: number | null }>("/api/v1/metrics/summary")
      .then((result) => {
        setWeeklySessions(result.sessionsLast7Days);
        setLatestWeight(result.latestWeightKg);
      })
      .catch(() => undefined);
  }, [user?.id]);

  useEffect(() => {
    if (restRemaining <= 0) return;
    const timer = setTimeout(() => setRestRemaining((remaining) => Math.max(0, remaining - 1)), 1000);
    return () => clearTimeout(timer);
  }, [restRemaining]);

  useEffect(() => {
    if (!workoutOpen || finished) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [workoutOpen, finished]);

  const totalSets = useMemo(() => exercises.reduce((sum, e) => sum + e.sets, 0), []);
  const doneSets = Object.values(completed).filter(Boolean).length;
  const time = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  const toggleSet = (key: string, restSeconds = 60) => {
    const wasCompleted = Boolean(completed[key]);
    setCompleted((current) => ({ ...current, [key]: !current[key] }));
    setRestRemaining(wasCompleted ? 0 : restSeconds);
  };
  const addWater = async (amountMl: number) => {
    setWaterError("");
    try {
      const result = await apiRequest<{ entry: { amountMl: number } }>("/api/v1/metrics/hydration", {
        method: "POST",
        body: JSON.stringify({ amountMl }),
      });
      setWater((current) => current + result.entry.amountMl);
    } catch {
      setWaterError("Hydration could not be saved. Check the API connection.");
    }
  };
  const saveBodyWeight = async () => {
    const parsed = Number.parseFloat(weightInput);
    if (!Number.isFinite(parsed) || parsed < 20 || parsed > 400) {
      setWeightStatus("Enter a valid weight in kilograms.");
      return;
    }
    try {
      await apiRequest("/api/v1/metrics/body-weight", {
        method: "POST",
        body: JSON.stringify({ weightKg: parsed }),
      });
      setLatestWeight(parsed);
      setWeightInput("");
      setWeightStatus("Weight entry saved.");
    } catch {
      setWeightStatus("Could not save weight. Check the API connection.");
    }
  };
  const handleSignOut = async () => {
    await signOut();
    setUser(null);
    setTab("Today");
    setWorkoutOpen(false);
  };

  const refreshPlans = async () => {
    const result = await apiRequest<{ data: SavedPlan[] }>("/api/v1/plans");
    setSavedPlans(result.data);
  };

  const installPplTemplate = async () => {
    setPlanStatus("Adding the PPL + Sunday run template…");
    try {
      await apiRequest("/api/v1/plans/templates/ppl-6", { method: "POST", body: JSON.stringify({}) });
      await refreshPlans();
      setPlanStatus("Your PPL 6-day + Sunday run template has been saved to your account.");
    } catch (error) {
      setPlanStatus(error instanceof ApiError ? error.message : "Could not add the template. Check the API connection.");
    }
  };

  const updateSetValue = (key: string, field: "reps" | "weightKg", value: string) => {
    setSetValues((current) => ({
      ...current,
      [key]: { reps: current[key]?.reps ?? "", weightKg: current[key]?.weightKg ?? "", [field]: value },
    }));
  };

  const finishWorkout = async () => {
    if (workoutBusy) return;
    setWorkoutBusy(true);
    setWorkoutSaveError("");
    const logs = exercises.map((exercise, order) => ({
      exerciseSlug: exercise.id,
      order,
      sets: Array.from({ length: exercise.sets }, (_, index) => {
        const key = exercise.id + "-" + index;
        const values = setValues[key];
        const defaultReps = Number.parseInt(exercise.reps.split("–")[0] ?? "8", 10);
        const reps = values?.reps.trim() ? Number.parseInt(values.reps, 10) : defaultReps;
        const weightKg = values?.weightKg.trim() ? Number.parseFloat(values.weightKg) : null;
        return {
          setNumber: index + 1,
          reps: Number.isFinite(reps) ? reps : defaultReps,
          weightKg: weightKg !== null && Number.isFinite(weightKg) ? weightKg : null,
          completed: Boolean(completed[key]),
        };
      }),
    }));
    try {
      await apiRequest("/api/v1/workout-sessions", {
        method: "POST",
        body: JSON.stringify({
          title: "Back & biceps",
          startedAt: workoutStartedAt,
          finishedAt: new Date().toISOString(),
          exercises: logs,
        }),
      });
      setFinished(true);
      setWorkoutOpen(false);
    } catch (error) {
      setWorkoutSaveError(error instanceof ApiError ? error.message : "Could not save workout. Check your connection and try again.");
    } finally {
      setWorkoutBusy(false);
    }
  };

  const renderToday = () => <ScrollView contentContainerStyle={styles.content}>
    <View style={styles.greeting}><Text style={styles.eyebrow}>TUESDAY · TRAINING DAY</Text><Text style={styles.h1}>Show up.{"\n"}Put in the work.</Text><Text style={styles.muted}>Small progress, repeated consistently.</Text></View>
    <View style={styles.heroCard}>
      <View style={styles.heroTop}><Text style={styles.cardEyebrow}>TODAY'S SESSION</Text><Text style={styles.pill}>PULL A</Text></View>
      <Text style={styles.heroTitle}>Back & biceps</Text><Text style={styles.heroDetail}>4 exercises · 12 working sets · 45–60 min</Text>
      <View style={styles.muscleRow}><Text style={styles.muscleChip}>LATS</Text><Text style={styles.muscleChip}>UPPER BACK</Text><Text style={styles.muscleChip}>BICEPS</Text></View>
      <Action label="START WORKOUT  →" onPress={() => { setWorkoutStartedAt(new Date().toISOString()); setSeconds(0); setRestRemaining(0); setCompleted({}); setSetValues({}); setWorkoutSaveError(""); setWorkoutOpen(true); setFinished(false); setTab("Today"); }} />
    </View>
    <SectionTitle right="VIEW WEEK">THIS WEEK</SectionTitle>
    <View style={styles.card}>{week.slice(0, 4).map((item) => <View style={styles.dayRow} key={item.day}>
      <Text style={styles.day}>{item.day}</Text><View style={styles.dayInfo}><Text style={styles.dayTitle}>{item.title}</Text><Text style={styles.dayDetail}>{item.detail}</Text></View>
      <Text style={[styles.dayState, item.state === "Today" && styles.goldText]}>{item.state}</Text>
    </View>)}</View>
    <View style={styles.waterCard}><View><Text style={styles.cardEyebrow}>HYDRATION</Text><Text style={styles.waterTitle}>{water.toLocaleString()} ml <Text style={styles.mutedSmall}>logged today</Text></Text>{waterError ? <Text style={styles.errorText}>{waterError}</Text> : null}</View><Action label="+ 250 ml" secondary onPress={() => { void addWater(250); }} /></View>
    <Text style={styles.footerNote}>TRAIN WITH INTENTION · RECOVER WITH PURPOSE</Text>
  </ScrollView>;

  const renderPlan = () => <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.eyebrow}>YOUR PROGRAM</Text><Text style={styles.h1}>Weekly plan</Text><Text style={styles.muted}>A balanced split. Adjust it to your recovery and schedule.</Text>
    <View style={styles.card}>{week.map((item, index) => <View style={styles.dayRow} key={item.day}>
      <View style={[styles.dayBadge, item.day === "TUE" && styles.dayBadgeActive]}><Text style={[styles.day, item.day === "TUE" && styles.darkText]}>{item.day}</Text></View>
      <View style={styles.dayInfo}><Text style={styles.dayTitle}>{item.title}</Text><Text style={styles.dayDetail}>{item.detail}</Text></View>
      <Text style={styles.planArrow}>{index === 6 ? "↗" : "›"}</Text>
    </View>)}</View>
    <SectionTitle right={plansLoading ? "SYNCING" : savedPlans.length + " SAVED"}>YOUR PLANS</SectionTitle>
    {savedPlans.length ? savedPlans.map((plan) => <View style={styles.savedPlanCard} key={plan.id}>
      <Text style={styles.savedPlanName}>{plan.name}</Text>
      <Text style={styles.dayDetail}>{plan.days.length} scheduled days · {plan.days.reduce((sum, day) => sum + day.exercises.length, 0)} planned exercises</Text>
      {plan.days.map((day) => <View key={day.id} style={styles.savedPlanDay}>
        <Text style={styles.savedPlanDayTitle}>{weekdays[day.weekday]} · {day.title}</Text>
        <Text style={styles.dayDetail}>{day.exercises.map((item) => item.exercise.name).join(" · ") || "Recovery / running day"}</Text>
      </View>)}
    </View>) : <View style={styles.card}><Text style={styles.muted}>{plansLoading ? "Loading your saved plans…" : "No saved workout plans yet. Add a template or create your own."}</Text></View>}
    <Action label="ADD READY-MADE PPL TEMPLATE" onPress={() => { void installPplTemplate(); }} secondary />
    <Action label="+  CREATE CUSTOM PLAN" onPress={() => setPlanBuilderOpen(true)} secondary />
    {planStatus ? <Text style={styles.smallNote}>{planStatus}</Text> : null}
  </ScrollView>;

  const renderProgress = () => <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.eyebrow}>YOUR TRAINING DATA</Text><Text style={styles.h1}>Progress</Text><Text style={styles.muted}>Build consistency before chasing numbers.</Text>
    <View style={styles.statsGrid}><View style={styles.statCard}><Text style={styles.statValue}>{weeklySessions}</Text><Text style={styles.statLabel}>SESSIONS LAST 7 DAYS</Text></View><View style={styles.statCard}><Text style={styles.statValue}>{latestWeight === null ? "—" : latestWeight.toFixed(1)}</Text><Text style={styles.statLabel}>BODY WEIGHT · KG</Text></View><View style={styles.statCard}><Text style={styles.statValue}>0</Text><Text style={styles.statLabel}>PERSONAL RECORDS</Text></View><View style={styles.statCard}><Text style={styles.statValue}>0</Text><Text style={styles.statLabel}>TOTAL SETS</Text></View></View>
    <View style={styles.card}><Text style={styles.cardEyebrow}>BODY WEIGHT</Text><Text style={styles.dayTitle}>Track your trend</Text><TextInput value={weightInput} onChangeText={setWeightInput} keyboardType="decimal-pad" placeholder="Weight in kg" placeholderTextColor={palette.muted} style={styles.setInput} /><Action label="SAVE WEIGHT" secondary onPress={() => { void saveBodyWeight(); }} />{weightStatus ? <Text style={styles.smallNote}>{weightStatus}</Text> : null}</View>
    <View style={styles.card}><Text style={styles.cardEyebrow}>STRENGTH DEVELOPMENT</Text><Text style={styles.dayTitle}>Training history</Text><Text style={styles.dayDetail}>Your saved sessions will feed strength and volume trends in the analytics milestone.</Text></View>
    <Text style={styles.smallNote}>Progress charts and personal-record calculations are coming with the analytics module.</Text>
  </ScrollView>;

  const renderProfile = () => <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.eyebrow}>PREFERENCES</Text><Text style={styles.h1}>Your profile</Text>
    <View style={styles.card}><Text style={styles.cardEyebrow}>FITNESS GOAL</Text>{["Muscle building","Strength","Fat loss","General fitness"].map((goal) => <TouchableOpacity style={styles.profileOption} key={goal}><Text style={styles.dayTitle}>{goal}</Text><Text style={styles.mutedSmall}>›</Text></TouchableOpacity>)}</View>
    <View style={styles.card}><Text style={styles.cardEyebrow}>ACCOUNT</Text><Text style={styles.dayTitle}>{user?.profile?.displayName || "OBSIDIAN member"}</Text><Text style={styles.dayDetail}>{user?.email}</Text><Action label="SIGN OUT" secondary onPress={() => { void handleSignOut(); }} /></View>
    <Text style={styles.smallNote}>Your profile, account and plan settings will be saved to your private account after the API integration milestone.</Text>
  </ScrollView>;

  const renderWorkout = () => <ScrollView contentContainerStyle={styles.content}>
    <TouchableOpacity onPress={() => setWorkoutOpen(false)}><Text style={styles.sectionRight}>← BACK TO TODAY</Text></TouchableOpacity>
    <Text style={styles.eyebrow}>LIVE WORKOUT · PULL A</Text><Text style={styles.h1}>Back & biceps</Text>
    <View style={styles.timerCard}><View><Text style={styles.cardEyebrow}>SESSION TIME</Text><Text style={styles.timer}>{time}</Text></View><View><Text style={styles.cardEyebrow}>SETS COMPLETED</Text><Text style={styles.timer}>{doneSets}/{totalSets}</Text></View></View>
    {restRemaining > 0 ? <View style={styles.restCard}><View><Text style={styles.cardEyebrow}>REST TIMER</Text><Text style={styles.timer}>{String(Math.floor(restRemaining / 60)).padStart(2, "0")}:{String(restRemaining % 60).padStart(2, "0")}</Text></View><TouchableOpacity onPress={() => setRestRemaining(0)}><Text style={styles.sectionRight}>SKIP REST</Text></TouchableOpacity></View> : null}
    {exercises.map((exercise) => <View style={styles.exerciseCard} key={exercise.id}>
      <Text style={styles.exerciseName}>{exercise.name}</Text><Text style={styles.dayDetail}>{exercise.focus} · Rest {exercise.rest}s · Target {exercise.reps} reps</Text>
      <View style={styles.setHeader}><Text style={styles.setHead}>SET</Text><Text style={styles.setHead}>REPS</Text><Text style={styles.setHead}>KG</Text><Text style={styles.setHead}>DONE</Text></View>
      {Array.from({ length: exercise.sets }, (_, index) => {
        const key = exercise.id + "-" + index;
        return <View key={key} style={styles.setRow}>
          <Text style={styles.setCell}>{index + 1}</Text>
          <TextInput
            value={setValues[key]?.reps ?? exercise.reps.split("–")[0]}
            onChangeText={(value) => updateSetValue(key, "reps", value)}
            keyboardType="number-pad"
            style={styles.setInput}
            placeholder="Reps"
            placeholderTextColor={palette.muted}
          />
          <TextInput
            value={setValues[key]?.weightKg ?? ""}
            onChangeText={(value) => updateSetValue(key, "weightKg", value)}
            keyboardType="decimal-pad"
            style={styles.setInput}
            placeholder="—"
            placeholderTextColor={palette.muted}
          />
          <TouchableOpacity onPress={() => toggleSet(key, exercise.rest)} style={[styles.check, completed[key] && styles.checkDone]}>
            <Text style={styles.checkText}>{completed[key] ? "✓" : ""}</Text>
          </TouchableOpacity>
        </View>;
      })}
    </View>)}
    {workoutSaveError ? <Text style={styles.errorText}>{workoutSaveError}</Text> : null}
    <Action label={workoutBusy ? "SAVING…" : finished ? "WORKOUT SAVED" : "FINISH & SAVE WORKOUT"} onPress={() => { void finishWorkout(); }} />
    <Text style={styles.smallNote}>Workout sessions are saved to your account when the API is configured and reachable.</Text>
  </ScrollView>;

  if (bootstrapping) {
    return <SafeAreaView style={[styles.safe, { justifyContent: "center", alignItems: "center", gap: 24 }]}><StatusBar barStyle="light-content" backgroundColor={palette.bg} /><Brand /><Text style={styles.muted}>Restoring your session…</Text></SafeAreaView>;
  }
  if (!user) {
    return <AuthScreen onAuthenticated={setUser} />;
  }
  if (user.profile?.heightCm == null) {
    return <ProfileOnboardingScreen user={user} onComplete={setUser} />;
  }
  if (planBuilderOpen) {
    return <PlanBuilderScreen
      onCancel={() => setPlanBuilderOpen(false)}
      onSaved={() => { setPlanBuilderOpen(false); void refreshPlans(); setPlanStatus("Your custom workout plan has been saved."); setTab("Plan"); }}
    />;
  }

  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle="light-content" backgroundColor={palette.bg} />
    <View style={styles.header}><Brand /><TouchableOpacity onPress={() => setTab("Profile")} style={styles.avatar}><Text style={styles.avatarText}>{(user.profile?.displayName || user.email).slice(0, 1).toUpperCase()}</Text></TouchableOpacity></View>
    {workoutOpen ? renderWorkout() : tab === "Today" ? renderToday() : tab === "Plan" ? renderPlan() : tab === "Run" ? <StravaScreen /> : tab === "Progress" ? renderProgress() : renderProfile()}
    {!workoutOpen && <View style={styles.nav}>{(["Today", "Plan", "Run", "Progress", "Profile"] as Tab[]).map((item) =>
      <TouchableOpacity key={item} onPress={() => setTab(item)} style={styles.navItem}>
        <Text style={[styles.navIcon, tab === item && styles.goldText]}>{item === "Today" ? "⌂" : item === "Plan" ? "▤" : item === "Run" ? "↗" : item === "Progress" ? "◉" : "●"}</Text>
        <Text style={[styles.navLabel, tab === item && styles.goldText]}>{item.toUpperCase()}</Text>
      </TouchableOpacity>
    )}</View>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: palette.bg },
  header: { height: 72, paddingHorizontal: 22, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: "#17191C" },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  mark: { width: 36, height: 36, borderWidth: 1, borderColor: palette.gold, alignItems: "center", justifyContent: "center", transform: [{ rotate: "45deg" }] },
  markText: { color: palette.gold, fontSize: 25, transform: [{ rotate: "-45deg" }] },
  brand: { color: palette.ivory, fontSize: 15, fontWeight: "800", letterSpacing: 3 },
  brandSub: { color: palette.muted, fontSize: 7, letterSpacing: 1.4, marginTop: 3 },
  avatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: palette.panel2, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: palette.line },
  avatarText: { color: palette.gold, fontWeight: "700" },
  content: { padding: 22, paddingBottom: 36, gap: 18 },
  greeting: { gap: 8, marginBottom: 4 },
  eyebrow: { color: palette.gold, fontSize: 10, fontWeight: "700", letterSpacing: 2 },
  h1: { color: palette.ivory, fontSize: 34, lineHeight: 40, fontWeight: "700", letterSpacing: -0.8 },
  muted: { color: palette.muted, fontSize: 13, lineHeight: 19 },
  mutedSmall: { color: palette.muted, fontSize: 11, fontWeight: "400" },
  heroCard: { backgroundColor: palette.panel, borderRadius: 18, padding: 18, borderWidth: 1, borderColor: "#34302A", gap: 11 },
  heroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardEyebrow: { color: palette.gold, fontSize: 9, fontWeight: "700", letterSpacing: 1.7 },
  pill: { color: palette.gold, fontSize: 9, fontWeight: "700", letterSpacing: 1.2, borderWidth: 1, borderColor: "#61533C", paddingHorizontal: 9, paddingVertical: 5, borderRadius: 5 },
  heroTitle: { color: palette.ivory, fontSize: 26, fontWeight: "700" },
  heroDetail: { color: palette.muted, fontSize: 12 },
  muscleRow: { flexDirection: "row", gap: 7, marginVertical: 5, flexWrap: "wrap" },
  muscleChip: { color: "#C1C2C2", fontSize: 8, letterSpacing: 1, backgroundColor: palette.panel2, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 4 },
  action: { backgroundColor: palette.gold, borderRadius: 9, paddingVertical: 14, alignItems: "center", justifyContent: "center", marginTop: 5 },
  actionText: { color: "#111210", fontSize: 11, fontWeight: "800", letterSpacing: 1.3 },
  secondaryAction: { backgroundColor: palette.panel2, borderWidth: 1, borderColor: palette.line },
  secondaryActionText: { color: palette.ivory },
  sectionTitle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 3 },
  sectionHeading: { color: palette.ivory, fontSize: 12, letterSpacing: 1.4, fontWeight: "700" },
  sectionRight: { color: palette.gold, fontSize: 9, letterSpacing: 1.2, fontWeight: "700" },
  card: { backgroundColor: palette.panel, borderRadius: 14, borderWidth: 1, borderColor: palette.line, paddingHorizontal: 15, paddingVertical: 4 },
  dayRow: { flexDirection: "row", alignItems: "center", paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: "#292C30", gap: 12 },
  day: { color: palette.gold, fontSize: 9, fontWeight: "800", letterSpacing: 1 },
  dayInfo: { flex: 1, gap: 3 },
  dayTitle: { color: palette.ivory, fontSize: 13, fontWeight: "600" },
  dayDetail: { color: palette.muted, fontSize: 10, lineHeight: 15 },
  dayState: { color: palette.muted, fontSize: 9 },
  goldText: { color: palette.gold },
  waterCard: { backgroundColor: palette.panel, padding: 15, borderRadius: 14, borderWidth: 1, borderColor: palette.line, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  savedPlanCard: { backgroundColor: palette.panel, borderWidth: 1, borderColor: palette.line, borderRadius: 14, padding: 15, gap: 9 },
  savedPlanName: { color: palette.ivory, fontSize: 15, fontWeight: "700" },
  savedPlanDay: { borderTopWidth: 1, borderTopColor: palette.line, paddingTop: 9, gap: 4 },
  savedPlanDayTitle: { color: palette.gold, fontSize: 10, fontWeight: "700", letterSpacing: 0.6 },
  waterTitle: { color: palette.ivory, fontSize: 19, fontWeight: "700", marginTop: 7 },
  footerNote: { color: "#62666C", fontSize: 8, letterSpacing: 1.5, textAlign: "center", marginVertical: 7 },
  nav: { height: 68, paddingBottom: 5, paddingHorizontal: 7, backgroundColor: "#101113", borderTopColor: palette.line, borderTopWidth: 1, flexDirection: "row", justifyContent: "space-around", alignItems: "center" },
  navItem: { flex: 1, alignItems: "center", gap: 4 },
  navIcon: { color: palette.muted, fontSize: 19 },
  navLabel: { color: palette.muted, fontSize: 8, letterSpacing: 0.8, fontWeight: "700" },
  dayBadge: { width: 38, height: 33, borderRadius: 7, backgroundColor: palette.panel2, alignItems: "center", justifyContent: "center" },
  dayBadgeActive: { backgroundColor: palette.gold },
  darkText: { color: "#121312" },
  planArrow: { color: palette.gold, fontSize: 19 },
  smallNote: { color: "#777B81", fontSize: 10, lineHeight: 16 },
  statsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  statCard: { width: "48%", flexGrow: 1, backgroundColor: palette.panel, borderRadius: 13, borderWidth: 1, borderColor: palette.line, padding: 15, minHeight: 93, justifyContent: "center", gap: 8 },
  statValue: { color: palette.ivory, fontSize: 27, fontWeight: "700" },
  statLabel: { color: palette.muted, fontSize: 8, letterSpacing: 1.2 },
  profileOption: { flexDirection: "row", paddingVertical: 15, justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: "#292C30" },
  timerCard: { backgroundColor: palette.panel, borderWidth: 1, borderColor: palette.line, padding: 17, borderRadius: 14, flexDirection: "row", justifyContent: "space-between" },
  timer: { color: palette.ivory, fontSize: 25, fontWeight: "700", marginTop: 6, fontVariant: ["tabular-nums"] },
  restCard: { backgroundColor: palette.panel2, borderColor: palette.gold, borderWidth: 1, borderRadius: 12, padding: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  exerciseCard: { backgroundColor: palette.panel, borderWidth: 1, borderColor: palette.line, borderRadius: 14, padding: 15 },
  exerciseName: { color: palette.ivory, fontSize: 16, fontWeight: "700", marginBottom: 5 },
  setHeader: { flexDirection: "row", paddingTop: 17, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: palette.line },
  setHead: { flex: 1, color: palette.muted, fontSize: 8, letterSpacing: 1 },
  setRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#292C30" },
  setCell: { flex: 0.55, color: palette.ivory, fontSize: 12 },
  setInput: { flex: 1, color: palette.ivory, fontSize: 12, borderBottomWidth: 1, borderBottomColor: palette.line, paddingVertical: 5, paddingHorizontal: 4, textAlign: "center" },
  errorText: { color: "#E39B91", fontSize: 12, lineHeight: 17 },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 1, borderColor: palette.gold, alignItems: "center", justifyContent: "center" },
  checkDone: { backgroundColor: palette.gold },
  checkText: { color: palette.bg, fontSize: 14, fontWeight: "800" },
});
