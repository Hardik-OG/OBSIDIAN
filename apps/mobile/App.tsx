import React, { useEffect, useState } from "react";
import * as FileSystem from "expo-file-system/legacy";
import * as Notifications from "expo-notifications";
import { useShareIntent } from "expo-share-intent";
import AuthScreen from "./src/screens/AuthScreen";
import ActivityImportScreen, { type SharedActivity, type SharedActivityFile } from "./src/screens/ActivityImportScreen";
import { classifySharedFiles, resolveSharedFileSource } from "./src/lib/activity-share";
import PlanBuilderScreen from "./src/screens/PlanBuilderScreen";
import ProfileOnboardingScreen from "./src/screens/ProfileOnboardingScreen";
import StravaScreen from "./src/screens/StravaScreen";
import TrainingScreen from "./src/screens/TrainingScreen";
import { ApiError, type AuthUser, apiRequest, restoreSession, signOut } from "./src/lib/api";
import type { WorkoutSession } from "./src/lib/workout-plan";
import { currentTimeZone, DEFAULT_HYDRATION_PREFERENCES, hydrationProgress, type HydrationPreferences } from "./src/lib/hydration";
import { DEFAULT_FEEDBACK_PREFERENCES, type FeedbackPreferences } from "./src/lib/feedback-settings";
import { loadFeedbackPreferences, playFeedback, releaseFeedbackPlayer, saveFeedbackPreferences, testHaptics, testSound } from "./src/lib/feedback";
import {
  cancelHydrationReminders,
  HYDRATION_REMINDER_MARKER,
  loadHydrationPreferences,
  requestHydrationReminderPermission,
  saveHydrationPreferences,
  syncHydrationReminders,
} from "./src/lib/hydration-reminders";
import {
  Alert, Image, ScrollView, Share, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type Tab = "Today" | "Plan" | "Run" | "Progress" | "Profile";
type HydrationHistory = { range: number; data: Array<{ date: string; totalMl: number; entries: number }> };
type MobileAnalytics = {
  range: string;
  weeks: Array<{ weekStart: string; totalVolumeKg: number; workingSets: number; sessions: number }>;
  personalRecords: Array<{ exerciseSlug: string; exerciseName: string; bestWeightKg: number; bestEstimated1RmKg: number; reps: number; date: string }>;
  totalSessions: number;
};
const palette = {
  bg: "#090A0B", panel: "#17191C", panel2: "#202328", line: "#30343A",
  gold: "#BFA477", ivory: "#F2F0EA", muted: "#96999F", green: "#9EB49A",
};

function Action({ label, onPress, secondary = false }: { label: string; onPress: () => void; secondary?: boolean }) {
  return <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={[styles.action, secondary && styles.secondaryAction]}>
    <Text style={[styles.actionText, secondary && styles.secondaryActionText]}>{label}</Text>
  </TouchableOpacity>;
}
function Brand({ large = false }: { large?: boolean }) {
  return <Image source={require("./assets/branding/obsidian-master.png")} accessibilityLabel="OBSIDIAN" resizeMode="contain" style={[styles.brandImage, large && styles.brandImageLarge]} />;
}

export default function App() {
  const { hasShareIntent, isReady: shareReady, shareIntent, resetShareIntent, error: shareError } = useShareIntent();
  const [tab, setTab] = useState<Tab>("Today");
  const [workoutOpen, setWorkoutOpen] = useState(false);
  const [water, setWater] = useState(0);
  const [hydrationHistory, setHydrationHistory] = useState<HydrationHistory | null>(null);
  const [hydrationHistoryRange, setHydrationHistoryRange] = useState<7 | 30 | 90>(7);
  const [hydrationHistoryError, setHydrationHistoryError] = useState("");
  const [hydrationHistoryLoading, setHydrationHistoryLoading] = useState(false);
  const [hydrationHistoryRetry, setHydrationHistoryRetry] = useState(0);
  const [hydrationPreferences, setHydrationPreferences] = useState<HydrationPreferences>({ ...DEFAULT_HYDRATION_PREFERENCES });
  const [hydrationSettingsReady, setHydrationSettingsReady] = useState(false);
  const [hydrationSettingsBusy, setHydrationSettingsBusy] = useState(false);
  const [hydrationStatus, setHydrationStatus] = useState("");
  const [feedbackPreferences, setFeedbackPreferences] = useState<FeedbackPreferences>({ ...DEFAULT_FEEDBACK_PREFERENCES });
  const [feedbackStatus, setFeedbackStatus] = useState("");
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [planBuilderOpen, setPlanBuilderOpen] = useState(false);
  const [waterError, setWaterError] = useState("");
  const [weeklySessions, setWeeklySessions] = useState(0);
  const [latestWeight, setLatestWeight] = useState<number | null>(null);
  const [weightInput, setWeightInput] = useState("");
  const [weightStatus, setWeightStatus] = useState("");
  const [recentSessions, setRecentSessions] = useState<WorkoutSession[]>([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [recentError, setRecentError] = useState("");
  const [sharedActivity, setSharedActivity] = useState<SharedActivity | null>(null);
  const [activityRefreshSignal, setActivityRefreshSignal] = useState(0);
  const [profileEditing, setProfileEditing] = useState(false);
  const [analytics, setAnalytics] = useState<MobileAnalytics | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountStatus, setAccountStatus] = useState("");

  useEffect(() => {
    let active = true;
    restoreSession()
      .then((restored) => { if (active) setUser(restored); })
      .catch(() => { if (active) setUser(null); })
      .finally(() => { if (active) setBootstrapping(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!shareReady || (!hasShareIntent && !shareError)) return;
    let active = true;
    const copySharedFile = async (file: NonNullable<typeof shareIntent.files>[number], ordinal: number): Promise<SharedActivityFile> => {
      const platformFile = file as typeof file & { filePath?: string; contentUri?: string };
      const fileName = (file.fileName || `shared-${ordinal}`).replace(/[\\/:*?\"<>|]/g, "_").slice(0, 100);
      const limit = file.mimeType?.toLowerCase().startsWith("image/") ? 1024 * 1024 : 10 * 1024 * 1024;
      if (file.size !== null && file.size > limit) {
        throw new Error(limit === 1024 * 1024 ? "Activity images must be 1 MB or smaller." : "Activity files must be 10 MB or smaller.");
      }
      const sourceUri = resolveSharedFileSource(platformFile);
      if (!sourceUri) throw new Error("A shared file could not be opened. Share the exported activity file again.");
      const extension = fileName.includes(".") ? fileName.split(".").pop() : "bin";
      const cacheDirectory = FileSystem.cacheDirectory;
      if (!cacheDirectory) throw new Error("The app could not create a temporary copy of the shared file.");
      const destination = `${cacheDirectory}obsidian-share-${Date.now()}-${ordinal}.${extension}`;
      await FileSystem.copyAsync({ from: sourceUri, to: destination });
      const info = await FileSystem.getInfoAsync(destination);
      if (!info.exists || (info.size !== undefined && info.size > limit)) {
        await FileSystem.deleteAsync(destination, { idempotent: true }).catch(() => undefined);
        throw new Error(limit === 1024 * 1024 ? "Activity images must be 1 MB or smaller." : "Activity files must be 10 MB or smaller.");
      }
      return { uri: destination, fileName, mimeType: file.mimeType || "application/octet-stream", size: info.size ?? file.size };
    };
    void (async () => {
      const text = shareIntent.webUrl || shareIntent.text || shareIntent.meta?.title || "";
      const files = shareIntent.files ?? [];
      let track: SharedActivityFile | null = null;
      let image: SharedActivityFile | null = null;
      let failure = shareError || "";
      try {
        if (shareError) throw new Error(shareError);
        const selection = classifySharedFiles(files);
        if (selection.error) throw new Error(selection.error);
        if (selection.track) track = await copySharedFile(selection.track as NonNullable<typeof shareIntent.files>[number], 0);
        if (selection.image) image = await copySharedFile(selection.image as NonNullable<typeof shareIntent.files>[number], 1);
        if (!track && !text) failure = "Share a Strava activity link or an exported GPX, TCX, or FIT file. An image can be attached to either.";
      } catch (cause) {
        failure = cause instanceof Error ? cause.message : "The shared activity could not be opened.";
      }
      if (!active) return;
      setSharedActivity({ text, track, image, ...(failure ? { error: failure } : {}) });
      setTab("Run");
      resetShareIntent();
    })();
    return () => { active = false; };
  }, [hasShareIntent, shareReady, shareIntent, shareError, resetShareIntent]);

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data;
      if (data?.feature === HYDRATION_REMINDER_MARKER) setTab("Today");
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!user) {
      setHydrationSettingsReady(false);
      void cancelHydrationReminders();
      return;
    }
    let active = true;
    setHydrationSettingsReady(false);
    void loadHydrationPreferences(user.id).then((preferences) => {
      if (!active) return;
      const profileGoal = user.profile?.hydrationGoalMl;
      const merged = profileGoal && profileGoal >= 500 && profileGoal <= 7_000
        ? { ...preferences, dailyGoalMl: profileGoal }
        : preferences;
      setHydrationPreferences(merged);
      setHydrationSettingsReady(true);
    });
    void loadFeedbackPreferences(user.id).then((preferences) => {
      if (active) setFeedbackPreferences(preferences);
    });
    return () => {
      active = false;
      void cancelHydrationReminders();
      releaseFeedbackPlayer();
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user) {
      setHydrationHistory(null);
      setHydrationHistoryError("");
      return;
    }
    let active = true;
    setHydrationHistoryLoading(true);
    setHydrationHistoryError("");
    apiRequest<HydrationHistory>(`/api/v1/metrics/hydration/history?days=${hydrationHistoryRange}&timeZone=${encodeURIComponent(currentTimeZone())}`)
      .then((result) => { if (active) setHydrationHistory(result); })
      .catch(() => { if (active) setHydrationHistoryError("Hydration history could not be loaded. Check the API connection."); })
      .finally(() => { if (active) setHydrationHistoryLoading(false); });
    return () => { active = false; };
  }, [user?.id, hydrationHistoryRange, water, hydrationHistoryRetry]);

  useEffect(() => {
    if (!user || !hydrationSettingsReady) return;
    void syncHydrationReminders(hydrationPreferences, water, feedbackPreferences.notificationSoundEnabled).then((ok) => {
      if (!ok && hydrationPreferences.remindersEnabled) {
        setHydrationStatus("Notifications are unavailable. Check notification permission in device settings.");
      }
    });
  }, [user?.id, hydrationSettingsReady, hydrationPreferences, water, feedbackPreferences.notificationSoundEnabled]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    apiRequest<{ totalMl: number }>(`/api/v1/metrics/hydration/today?timeZone=${encodeURIComponent(currentTimeZone())}`)
      .then((result) => { if (active) setWater(result.totalMl); })
      .catch(() => undefined);
    apiRequest<{ sessionsLast7Days: number; latestWeightKg: number | null }>("/api/v1/metrics/summary")
      .then((result) => {
        if (active) {
          setWeeklySessions(result.sessionsLast7Days);
          setLatestWeight(result.latestWeightKg);
        }
      })
      .catch(() => undefined);
    setRecentLoading(true);
    setRecentError("");
    apiRequest<{ data: WorkoutSession[] }>("/api/v1/workout-sessions/recent")
      .then((result) => { if (active) setRecentSessions(result.data); })
      .catch(() => { if (active) setRecentError("Could not load recent workouts. Check the API connection."); })
      .finally(() => { if (active) setRecentLoading(false); });
    apiRequest<MobileAnalytics>("/api/v1/metrics/analytics?range=90")
      .then((result) => { if (active) setAnalytics(result); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [user?.id]);
  const addWater = async (amountMl: number) => {
    setWaterError("");
    try {
      const result = await apiRequest<{ entry: { amountMl: number } }>("/api/v1/metrics/hydration", {
        method: "POST",
        body: JSON.stringify({ amountMl }),
      });
      setWater((current) => current + result.entry.amountMl);
      const goalReached = water < hydrationPreferences.dailyGoalMl && water + result.entry.amountMl >= hydrationPreferences.dailyGoalMl;
      void playFeedback("hydration", goalReached ? "complete" : "success");
    } catch {
      setWaterError("Hydration could not be saved. Check the API connection.");
    }
  };
  const updateHydrationPreferences = async (patch: Partial<HydrationPreferences>) => {
    if (!user || hydrationSettingsBusy) return;
    setHydrationSettingsBusy(true);
    setHydrationStatus("");
    const previous = hydrationPreferences;
    let next = { ...previous, ...patch };
    if (patch.remindersEnabled === true && !previous.remindersEnabled) {
      const permissionGranted = await requestHydrationReminderPermission(feedbackPreferences.notificationSoundEnabled);
      if (!permissionGranted) {
        next = { ...next, remindersEnabled: false };
        setHydrationPreferences(next);
        setHydrationStatus("Notifications are off. Allow OBSIDIAN notifications in device settings to turn reminders on.");
        setHydrationSettingsBusy(false);
        return;
      }
    }
    setHydrationPreferences(next);
    try {
      await saveHydrationPreferences(user.id, next);
      if (patch.dailyGoalMl !== undefined) {
        await apiRequest("/api/v1/profile", {
          method: "PUT",
          body: JSON.stringify({ hydrationGoalMl: next.dailyGoalMl }),
        }).then(() => {
          setUser((current) => current ? {
            ...current,
            profile: current.profile ? { ...current.profile, hydrationGoalMl: next.dailyGoalMl } : { hydrationGoalMl: next.dailyGoalMl },
          } : current);
        }).catch(() => undefined);
      }
      setHydrationStatus(patch.dailyGoalMl !== undefined ? "Hydration goal synced to your account." : "Hydration settings saved on this device.");
    } catch {
      setHydrationPreferences(previous);
      setHydrationStatus("Settings could not be saved. Try again.");
    } finally {
      setHydrationSettingsBusy(false);
    }
  };
  const updateFeedbackPreferences = async (patch: Partial<FeedbackPreferences>) => {
    if (!user || feedbackBusy) return;
    setFeedbackBusy(true);
    setFeedbackStatus("");
    const previous = feedbackPreferences;
    const next = { ...previous, ...patch };
    setFeedbackPreferences(next);
    try {
      await saveFeedbackPreferences(user.id, next);
      setFeedbackStatus("Sound and haptic settings saved on this device.");
    } catch {
      setFeedbackPreferences(previous);
      setFeedbackStatus("Settings could not be saved. Try again.");
    } finally {
      setFeedbackBusy(false);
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
    setWater(0);
    setWeeklySessions(0);
    setLatestWeight(null);
    setWeightInput("");
    setWeightStatus("");
    setRecentSessions([]);
    setRecentError("");
    setSharedActivity(null);
  };
  const clearSharedActivity = () => {
    for (const file of [sharedActivity?.track, sharedActivity?.image]) {
      if (file?.uri && FileSystem.cacheDirectory && file.uri.startsWith(FileSystem.cacheDirectory)) {
        void FileSystem.deleteAsync(file.uri, { idempotent: true }).catch(() => undefined);
      }
    }
    setSharedActivity(null);
  };
  const handleSessionSaved = (session: WorkoutSession) => {
    setRecentSessions((current) => [session, ...current.filter((item) => item.id !== session.id)]
      .sort((left, right) => new Date(right.startedAt).getTime() - new Date(left.startedAt).getTime())
      .slice(0, 20));
    setRecentError("");
    void apiRequest<{ sessionsLast7Days: number; latestWeightKg: number | null }>("/api/v1/metrics/summary")
      .then((result) => {
        setWeeklySessions(result.sessionsLast7Days);
        setLatestWeight(result.latestWeightKg);
      })
      .catch(() => undefined);
    void apiRequest<MobileAnalytics>("/api/v1/metrics/analytics?range=90")
      .then((result) => setAnalytics(result))
      .catch(() => undefined);
  };
  const exportAccountData = async () => {
    if (accountBusy) return;
    setAccountBusy(true);
    setAccountStatus("");
    try {
      const data = await apiRequest<Record<string, unknown>>("/api/v1/auth/export");
      await Share.share({
        title: "OBSIDIAN Account Export",
        message: JSON.stringify(data, null, 2),
      });
      setAccountStatus("Account data export ready.");
    } catch (cause) {
      setAccountStatus(cause instanceof ApiError ? cause.message : "Could not export account data.");
    } finally {
      setAccountBusy(false);
    }
  };
  const confirmDeleteAccount = () => {
    if (accountBusy) return;
    Alert.alert(
      "Delete OBSIDIAN account?",
      "This permanently deletes your account, workout plans, logged sessions, hydration logs, body-weight history, and imported activities.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete permanently",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setAccountBusy(true);
              setAccountStatus("");
              try {
                await apiRequest("/api/v1/auth/account", {
                  method: "DELETE",
                  body: JSON.stringify({ confirm: "DELETE" }),
                });
                await handleSignOut();
              } catch (cause) {
                setAccountStatus(cause instanceof ApiError ? cause.message : "Could not delete account.");
              } finally {
                setAccountBusy(false);
              }
            })();
          },
        },
      ],
    );
  };
  const maxDailyHydration = Math.max(1, ...(hydrationHistory?.data.map((day) => day.totalMl) ?? [1]));
  const renderProgress = () => <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.eyebrow}>YOUR TRAINING DATA</Text><Text style={styles.h1}>Progress</Text><Text style={styles.muted}>Build consistency before chasing numbers.</Text>
    <View style={styles.statsGrid}><View style={styles.statCard}><Text style={styles.statValue}>{weeklySessions}</Text><Text style={styles.statLabel}>SESSIONS LAST 7 DAYS</Text></View><View style={styles.statCard}><Text style={styles.statValue}>{latestWeight === null ? "—" : latestWeight.toFixed(1)}</Text><Text style={styles.statLabel}>BODY WEIGHT · KG</Text></View><View style={styles.statCard}><Text style={styles.statValue}>{recentSessions.length}</Text><Text style={styles.statLabel}>RECENT SESSIONS</Text></View><View style={styles.statCard}><Text style={styles.statValue}>{recentSessions.reduce((total, session) => total + session.exercises.reduce((exerciseTotal, exercise) => exerciseTotal + exercise.sets.filter((set) => set.completed).length, 0), 0)}</Text><Text style={styles.statLabel}>COMPLETED SETS · RECENT</Text></View></View>
    <View style={styles.card}><Text style={styles.cardEyebrow}>HYDRATION HISTORY</Text><View style={styles.hydrationHistoryHeader}><Text style={styles.dayTitle}>Daily intake</Text><View style={styles.preferenceActions}>{([7, 30, 90] as const).map((days) => <TouchableOpacity key={days} accessibilityRole="button" accessibilityState={{ selected: hydrationHistoryRange === days }} onPress={() => setHydrationHistoryRange(days)} style={[styles.preferenceButton, hydrationHistoryRange === days && styles.preferenceButtonActive]}><Text style={[styles.preferenceText, hydrationHistoryRange === days && styles.preferenceTextActive]}>{days}D</Text></TouchableOpacity>)}</View></View>{hydrationHistoryLoading ? <Text style={styles.dayDetail}>Loading saved hydration…</Text> : hydrationHistoryError ? <><Text accessibilityRole="alert" style={styles.errorText}>{hydrationHistoryError}</Text><Action label="RETRY HISTORY" secondary onPress={() => setHydrationHistoryRetry((value) => value + 1)} /></> : hydrationHistory?.data.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false}><View style={styles.hydrationHistoryChart} accessibilityLabel={`Daily water intake for the last ${hydrationHistoryRange} days`}>{hydrationHistory.data.map((day) => { const height = day.totalMl > 0 ? Math.max(4, day.totalMl / maxDailyHydration * 100) : 0; return <View key={day.date} style={styles.hydrationHistoryColumn} accessibilityLabel={`${day.date}: ${day.totalMl} millilitres`}><View style={styles.hydrationHistoryTrack}><View style={[styles.hydrationHistoryFill, { height: `${height}%` }]} /></View><Text style={styles.hydrationHistoryLabel}>{day.date.slice(-2)}</Text></View>; })}</View></ScrollView> : <Text style={styles.dayDetail}>Your daily intake history will appear after you log water.</Text>}</View>
    <View style={styles.card}><Text style={styles.cardEyebrow}>BODY WEIGHT</Text><Text style={styles.dayTitle}>Track your trend</Text><TextInput value={weightInput} onChangeText={setWeightInput} keyboardType="decimal-pad" placeholder="Weight in kg" placeholderTextColor={palette.muted} style={styles.setInput} /><Action label="SAVE WEIGHT" secondary onPress={() => { void saveBodyWeight(); }} />{weightStatus ? <Text style={styles.smallNote}>{weightStatus}</Text> : null}</View>
    <View style={styles.card}>
      <Text style={styles.cardEyebrow}>PERSONAL RECORDS · 90 DAYS</Text><Text style={styles.dayTitle}>Estimated 1RM</Text>
      {analytics?.personalRecords.length ? analytics.personalRecords.slice(0, 6).map((record) => (
        <View key={record.exerciseSlug} style={styles.historyRow}>
          <View style={styles.dayInfo}>
            <Text style={styles.dayTitle}>{record.exerciseName}</Text>
            <Text style={styles.dayDetail}>{record.bestWeightKg} kg × {record.reps} reps · {new Date(record.date).toLocaleDateString()}</Text>
          </View>
          <Text style={styles.historySets}>{record.bestEstimated1RmKg} kg</Text>
        </View>
      )) : <Text style={styles.dayDetail}>Complete weighted sets to calculate estimated one-rep max records.</Text>}
    </View>
    <View style={styles.card}>
      <Text style={styles.cardEyebrow}>WEEKLY VOLUME · 90 DAYS</Text><Text style={styles.dayTitle}>Training load</Text>
      {analytics?.weeks.length ? analytics.weeks.slice(-6).reverse().map((week) => (
        <View key={week.weekStart} style={styles.historyRow}>
          <View style={styles.dayInfo}>
            <Text style={styles.dayTitle}>Week of {week.weekStart}</Text>
            <Text style={styles.dayDetail}>{week.sessions} sessions · {week.workingSets} completed sets</Text>
          </View>
          <Text style={styles.historySets}>{Math.round(week.totalVolumeKg).toLocaleString()} kg</Text>
        </View>
      )) : <Text style={styles.dayDetail}>Weekly volume will appear once you complete weighted sets.</Text>}
    </View>
    <View style={styles.card}>
      <Text style={styles.cardEyebrow}>SESSION HISTORY</Text><Text style={styles.dayTitle}>Recent workouts</Text>
      {recentLoading ? <Text style={styles.dayDetail}>Loading your saved sessions…</Text> : null}
      {recentError ? <Text style={styles.errorText}>{recentError}</Text> : null}
      {!recentLoading && !recentSessions.length && !recentError ? <Text style={styles.dayDetail}>Completed workouts will appear here.</Text> : null}
      {recentSessions.slice(0, 10).map((session) => {
        const sets = session.exercises.flatMap((exercise) => exercise.sets).filter((set) => set.completed);
        return <View key={session.id} style={styles.historyRow}>
          <View style={styles.dayInfo}>
            <Text style={styles.dayTitle}>{session.title}</Text>
            <Text style={styles.dayDetail}>{new Date(session.startedAt).toLocaleDateString()} · {session.exercises.length} exercises</Text>
          </View>
          <Text style={styles.historySets}>{sets.length} sets</Text>
        </View>;
      })}
    </View>
  </ScrollView>;

  const renderProfile = () => <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.eyebrow}>PREFERENCES</Text><Text style={styles.h1}>Your profile</Text>
    <View style={styles.card}><Text style={styles.cardEyebrow}>TRAINING PROFILE</Text><Text style={styles.dayTitle}>{user?.profile?.displayName || "OBSIDIAN member"}</Text><Text style={styles.dayDetail}>{user?.profile?.goal?.replaceAll("_", " ") ?? "General fitness"} · {user?.profile?.trainingDays ?? 4} days per week</Text><Text style={styles.dayDetail}>Height · {user?.profile?.heightCm ? `${user.profile.heightCm} cm` : "Not set"}</Text><Text style={styles.dayDetail}>Experience · {user?.profile?.experience || "Not set"}</Text><Text style={styles.dayDetail}>Equipment · {user?.profile?.equipment?.join(", ") || "Not set"}</Text><Action label="EDIT PROFILE" onPress={() => setProfileEditing(true)} /></View>
    <View style={styles.card}>
      <Text style={styles.cardEyebrow}>ACCOUNT</Text>
      <Text style={styles.dayTitle}>{user?.email}</Text>
      <Action label="SIGN OUT" secondary onPress={() => { void handleSignOut(); }} />
      <Action label={accountBusy ? "PREPARING EXPORT…" : "EXPORT MY DATA"} secondary onPress={() => { void exportAccountData(); }} />
      <Action label="DELETE ACCOUNT" secondary onPress={confirmDeleteAccount} />
      {accountStatus ? <Text style={styles.smallNote}>{accountStatus}</Text> : null}
    </View>
    <View style={styles.card}>
      <Text style={styles.cardEyebrow}>HYDRATION</Text>
      <Text style={styles.dayTitle}>Daily goal · {hydrationPreferences.dailyGoalMl.toLocaleString()} ml</Text>
      <View style={styles.preferenceActions}>
        <TouchableOpacity disabled={hydrationSettingsBusy || hydrationPreferences.dailyGoalMl <= 500} accessibilityRole="button" accessibilityLabel="Lower hydration goal by 250 millilitres" onPress={() => { void updateHydrationPreferences({ dailyGoalMl: hydrationPreferences.dailyGoalMl - 250 }); }} style={styles.preferenceButton}><Text style={styles.preferenceText}>− 250 ml</Text></TouchableOpacity>
        <TouchableOpacity disabled={hydrationSettingsBusy || hydrationPreferences.dailyGoalMl >= 7_000} accessibilityRole="button" accessibilityLabel="Raise hydration goal by 250 millilitres" onPress={() => { void updateHydrationPreferences({ dailyGoalMl: hydrationPreferences.dailyGoalMl + 250 }); }} style={styles.preferenceButton}><Text style={styles.preferenceText}>+ 250 ml</Text></TouchableOpacity>
      </View>
      <TouchableOpacity disabled={hydrationSettingsBusy} accessibilityRole="switch" accessibilityState={{ checked: hydrationPreferences.remindersEnabled }} onPress={() => { void updateHydrationPreferences({ remindersEnabled: !hydrationPreferences.remindersEnabled }); }} style={styles.preferenceOption}>
        <Text style={styles.dayTitle}>Native hydration reminders</Text><Text style={styles.preferenceValue}>{hydrationPreferences.remindersEnabled ? "ON" : "OFF"}</Text>
      </TouchableOpacity>
      <Text style={styles.dayDetail}>Reminders run from {hydrationPreferences.reminderStartHour}:00 to {hydrationPreferences.reminderEndHour}:00 local time. Outside this window is quiet time.</Text>
      <Text style={styles.cardEyebrow}>REMINDER INTERVAL</Text>
      <View style={styles.preferenceActions}>{[1, 2, 3, 4, 6].map((hours) => <TouchableOpacity key={hours} disabled={hydrationSettingsBusy} accessibilityRole="button" accessibilityState={{ selected: hydrationPreferences.reminderIntervalHours === hours }} onPress={() => { void updateHydrationPreferences({ reminderIntervalHours: hours }); }} style={[styles.preferenceButton, hydrationPreferences.reminderIntervalHours === hours && styles.preferenceButtonActive]}><Text style={[styles.preferenceText, hydrationPreferences.reminderIntervalHours === hours && styles.preferenceTextActive]}>{hours}h</Text></TouchableOpacity>)}</View>
      <View style={styles.preferenceActions}>
        <View style={styles.dayInfo}><Text style={styles.dayTitle}>Start · {hydrationPreferences.reminderStartHour}:00</Text><Text style={styles.dayDetail}>Quiet hours begin before this time.</Text></View>
        <TouchableOpacity disabled={hydrationSettingsBusy || hydrationPreferences.reminderStartHour <= 5} accessibilityRole="button" accessibilityLabel="Move reminder start earlier" onPress={() => { void updateHydrationPreferences({ reminderStartHour: hydrationPreferences.reminderStartHour - 1 }); }} style={styles.preferenceButton}><Text style={styles.preferenceText}>−</Text></TouchableOpacity>
        <TouchableOpacity disabled={hydrationSettingsBusy || hydrationPreferences.reminderStartHour >= hydrationPreferences.reminderEndHour - 1} accessibilityRole="button" accessibilityLabel="Move reminder start later" onPress={() => { void updateHydrationPreferences({ reminderStartHour: hydrationPreferences.reminderStartHour + 1 }); }} style={styles.preferenceButton}><Text style={styles.preferenceText}>+</Text></TouchableOpacity>
      </View>
      <View style={styles.preferenceActions}>
        <View style={styles.dayInfo}><Text style={styles.dayTitle}>End · {hydrationPreferences.reminderEndHour}:00</Text><Text style={styles.dayDetail}>Quiet hours begin after this time.</Text></View>
        <TouchableOpacity disabled={hydrationSettingsBusy || hydrationPreferences.reminderEndHour <= hydrationPreferences.reminderStartHour + 1} accessibilityRole="button" accessibilityLabel="Move reminder end earlier" onPress={() => { void updateHydrationPreferences({ reminderEndHour: hydrationPreferences.reminderEndHour - 1 }); }} style={styles.preferenceButton}><Text style={styles.preferenceText}>−</Text></TouchableOpacity>
        <TouchableOpacity disabled={hydrationSettingsBusy || hydrationPreferences.reminderEndHour >= 23} accessibilityRole="button" accessibilityLabel="Move reminder end later" onPress={() => { void updateHydrationPreferences({ reminderEndHour: hydrationPreferences.reminderEndHour + 1 }); }} style={styles.preferenceButton}><Text style={styles.preferenceText}>+</Text></TouchableOpacity>
      </View>
      <TouchableOpacity disabled={hydrationSettingsBusy} accessibilityRole="switch" accessibilityState={{ checked: hydrationPreferences.stopRemindersAtGoal }} onPress={() => { void updateHydrationPreferences({ stopRemindersAtGoal: !hydrationPreferences.stopRemindersAtGoal }); }} style={styles.preferenceOption}>
        <Text style={styles.dayTitle}>Stop after reaching goal</Text><Text style={styles.preferenceValue}>{hydrationPreferences.stopRemindersAtGoal ? "ON" : "OFF"}</Text>
      </TouchableOpacity>
      {hydrationStatus ? <Text accessibilityRole="alert" style={styles.smallNote}>{hydrationStatus}</Text> : null}
      <Text style={styles.smallNote}>Hydration entries sync with your account. Goal and notification settings are stored on this device and do not sync to web or other devices yet.</Text>
    </View>
    <View style={styles.card}>
      <Text style={styles.cardEyebrow}>SOUND & HAPTICS</Text>
      <Text style={styles.dayDetail}>Sound is a short original OBSIDIAN water-drop tone. Device silent mode and notification settings can still override playback.</Text>
      <TouchableOpacity disabled={feedbackBusy} accessibilityRole="switch" accessibilityState={{ checked: feedbackPreferences.soundEnabled }} onPress={() => { void updateFeedbackPreferences({ soundEnabled: !feedbackPreferences.soundEnabled }); }} style={styles.preferenceOption}><Text style={styles.dayTitle}>In-app sound</Text><Text style={styles.preferenceValue}>{feedbackPreferences.soundEnabled ? "ON" : "OFF"}</Text></TouchableOpacity>
      <TouchableOpacity disabled={feedbackBusy} accessibilityRole="switch" accessibilityState={{ checked: feedbackPreferences.hapticsEnabled }} onPress={() => { void updateFeedbackPreferences({ hapticsEnabled: !feedbackPreferences.hapticsEnabled }); }} style={styles.preferenceOption}><Text style={styles.dayTitle}>Haptic feedback</Text><Text style={styles.preferenceValue}>{feedbackPreferences.hapticsEnabled ? "ON" : "OFF"}</Text></TouchableOpacity>
      <TouchableOpacity disabled={feedbackBusy} accessibilityRole="switch" accessibilityState={{ checked: feedbackPreferences.workoutFeedbackEnabled }} onPress={() => { void updateFeedbackPreferences({ workoutFeedbackEnabled: !feedbackPreferences.workoutFeedbackEnabled }); }} style={styles.preferenceOption}><Text style={styles.dayTitle}>Workout feedback</Text><Text style={styles.preferenceValue}>{feedbackPreferences.workoutFeedbackEnabled ? "ON" : "OFF"}</Text></TouchableOpacity>
      <TouchableOpacity disabled={feedbackBusy} accessibilityRole="switch" accessibilityState={{ checked: feedbackPreferences.hydrationFeedbackEnabled }} onPress={() => { void updateFeedbackPreferences({ hydrationFeedbackEnabled: !feedbackPreferences.hydrationFeedbackEnabled }); }} style={styles.preferenceOption}><Text style={styles.dayTitle}>Hydration feedback</Text><Text style={styles.preferenceValue}>{feedbackPreferences.hydrationFeedbackEnabled ? "ON" : "OFF"}</Text></TouchableOpacity>
      <TouchableOpacity disabled={feedbackBusy} accessibilityRole="switch" accessibilityState={{ checked: feedbackPreferences.notificationSoundEnabled }} onPress={() => { void updateFeedbackPreferences({ notificationSoundEnabled: !feedbackPreferences.notificationSoundEnabled }); }} style={styles.preferenceOption}><Text style={styles.dayTitle}>Reminder notification sound</Text><Text style={styles.preferenceValue}>{feedbackPreferences.notificationSoundEnabled ? "DROP" : "SYSTEM"}</Text></TouchableOpacity>
      <View style={styles.preferenceActions}><TouchableOpacity disabled={feedbackBusy || !feedbackPreferences.soundEnabled} accessibilityRole="button" onPress={() => { void testSound(); }} style={styles.preferenceButton}><Text style={styles.preferenceText}>TEST SOUND</Text></TouchableOpacity><TouchableOpacity disabled={feedbackBusy || !feedbackPreferences.hapticsEnabled} accessibilityRole="button" onPress={() => { void testHaptics(); }} style={styles.preferenceButton}><Text style={styles.preferenceText}>TEST HAPTIC</Text></TouchableOpacity></View>
      {feedbackStatus ? <Text accessibilityRole="alert" style={styles.smallNote}>{feedbackStatus}</Text> : null}
      <Text style={styles.smallNote}>Preferences are stored on this device. Notification sound uses a new Android channel so the operating system can retain your channel choice.</Text>
    </View>
  </ScrollView>;

  if (bootstrapping) {
    return <SafeAreaView style={[styles.safe, { justifyContent: "center", alignItems: "center", gap: 24 }]}><StatusBar barStyle="light-content" backgroundColor={palette.bg} /><Brand large /><Text style={styles.muted}>Restoring your session…</Text></SafeAreaView>;
  }
  if (!user) {
    return <AuthScreen onAuthenticated={setUser} />;
  }
  if (profileEditing) {
    return <ProfileOnboardingScreen user={user} onComplete={(nextUser) => { setUser(nextUser); setProfileEditing(false); }} onCancel={() => setProfileEditing(false)} />;
  }
  if (user.profile?.heightCm == null) {
    return <ProfileOnboardingScreen user={user} onComplete={setUser} />;
  }
  if (sharedActivity) {
    return <ActivityImportScreen
      shared={sharedActivity}
      onCancel={() => { clearSharedActivity(); setTab("Run"); }}
      onImported={() => { clearSharedActivity(); setActivityRefreshSignal((value) => value + 1); setTab("Run"); }}
    />;
  }
  if (planBuilderOpen) {
    return <PlanBuilderScreen
      onCancel={() => setPlanBuilderOpen(false)}
      onSaved={() => { setPlanBuilderOpen(false); setTab("Plan"); }}
    />;
  }

  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle="light-content" backgroundColor={palette.bg} />
    <View style={styles.header}><Brand /><TouchableOpacity disabled={workoutOpen} onPress={() => setTab("Profile")} style={[styles.avatar, workoutOpen && styles.avatarDisabled]}><Text style={styles.avatarText}>{(user.profile?.displayName || user.email).slice(0, 1).toUpperCase()}</Text></TouchableOpacity></View>
    {tab === "Today" || tab === "Plan" ? <TrainingScreen
      view={tab === "Plan" ? "plan" : "today"}
      waterMl={water}
      waterGoalMl={hydrationPreferences.dailyGoalMl}
      waterError={waterError}
      onAddWater={() => { void addWater(250); }}
      recentSessions={recentSessions}
      userId={user.id}
      onCreatePlan={() => setPlanBuilderOpen(true)}
      onWorkoutStateChange={setWorkoutOpen}
      onSessionSaved={handleSessionSaved}
      onReturnToToday={() => setTab("Today")}
    /> : tab === "Run" ? <StravaScreen refreshSignal={activityRefreshSignal} /> : tab === "Progress" ? renderProgress() : renderProfile()}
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
  brandImage: { width: 58, height: 58 },
  brandImageLarge: { width: 160, height: 160 },
  avatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: palette.panel2, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: palette.line },
  avatarDisabled: { opacity: 0.45 },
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
  hydrationHistoryHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  hydrationHistoryChart: { flexDirection: "row", alignItems: "flex-end", gap: 7, height: 126, paddingTop: 10, paddingBottom: 4 },
  hydrationHistoryColumn: { width: 24, height: "100%", alignItems: "center", justifyContent: "flex-end", gap: 5 },
  hydrationHistoryTrack: { width: 13, flex: 1, backgroundColor: palette.panel2, borderRadius: 4, overflow: "hidden", justifyContent: "flex-end" },
  hydrationHistoryFill: { width: "100%", minHeight: 0, backgroundColor: palette.gold, borderRadius: 4 },
  hydrationHistoryLabel: { color: palette.muted, fontSize: 8 },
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
  historyRow: { flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderTopColor: palette.line, paddingVertical: 12 },
  historySets: { color: palette.gold, fontSize: 10, fontWeight: "700" },
  preferenceActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingVertical: 8 },
  preferenceButton: { minWidth: 44, minHeight: 42, paddingHorizontal: 11, paddingVertical: 9, alignItems: "center", justifyContent: "center", backgroundColor: palette.panel2, borderWidth: 1, borderColor: palette.line, borderRadius: 8, opacity: 1 },
  preferenceButtonActive: { borderColor: palette.gold, backgroundColor: "#30291E" },
  preferenceText: { color: palette.ivory, fontSize: 10, fontWeight: "700" },
  preferenceTextActive: { color: palette.gold },
  preferenceOption: { minHeight: 50, borderTopWidth: 1, borderTopColor: palette.line, flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 8 },
  preferenceValue: { color: palette.gold, fontSize: 10, fontWeight: "800", letterSpacing: 1 },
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
