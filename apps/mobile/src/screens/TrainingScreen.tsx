import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { ApiError, apiRequest } from "../lib/api";
import { hydrationProgress } from "../lib/hydration";
import { playFeedback, playSelectionFeedback } from "../lib/feedback";
import { clearWorkoutDraft, loadWorkoutDraft, saveWorkoutDraft } from "../lib/workout-draft-storage";
import {
  enqueueWorkoutSync,
  flushWorkoutSyncQueue,
  isRetryableSyncStatus,
  loadWorkoutSyncQueue,
  type QueuedWorkout,
} from "../lib/workout-sync-queue";
import { formatWheelWeight, weightAtWheelIndex, weightWheelIndex, WEIGHT_WHEEL_VALUES } from "../lib/weight-wheel";
import {
  buildWorkoutPayload,
  createWorkoutDraft,
  lastExercisePerformance,
  nextScheduledWorkout,
  summarizeWorkout,
  validateWorkoutDraft,
  type DraftSet,
  type PlanDay,
  type SavedPlan,
  type WorkoutDraft,
  type WorkoutSession,
} from "../lib/workout-plan";

const palette = {
  bg: "#090A0B",
  panel: "#17191C",
  panel2: "#202328",
  line: "#30343A",
  gold: "#BFA477",
  ivory: "#F2F0EA",
  muted: "#96999F",
  green: "#9EB49A",
  red: "#E39B91",
};

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type Props = {
  view: "today" | "plan";
  waterMl: number;
  waterGoalMl: number;
  waterError: string;
  onAddWater: () => void;
  onCreatePlan: () => void;
  onWorkoutStateChange: (active: boolean) => void;
  onSessionSaved: (session: WorkoutSession) => void;
  onReturnToToday: () => void;
  recentSessions: WorkoutSession[];
  userId: string;
};

function Action({
  label,
  onPress,
  secondary = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      disabled={disabled}
      activeOpacity={0.8}
      onPress={onPress}
      style={[styles.action, secondary && styles.secondaryAction, disabled && styles.disabled]}
    >
      <Text style={[styles.actionText, secondary && styles.secondaryActionText]}>{label}</Text>
    </TouchableOpacity>
  );
}

function HydrationCard({
  waterMl,
  waterGoalMl,
  waterError,
  onAddWater,
}: {
  waterMl: number;
  waterGoalMl: number;
  waterError: string;
  onAddWater: () => void;
}) {
  const progress = hydrationProgress(waterMl, waterGoalMl);
  return (
    <View style={styles.waterCard}>
      <View style={styles.waterInfo}>
        <Text style={styles.cardEyebrow}>HYDRATION</Text>
        <Text style={styles.waterTitle}>{progress.totalMl.toLocaleString()} / {progress.goalMl.toLocaleString()} ml</Text>
        <Text style={styles.dayDetail}>{progress.goalReached ? "Daily goal reached" : `${progress.remainingMl.toLocaleString()} ml remaining`}</Text>
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: progress.percent }} style={styles.waterTrack}><View style={[styles.waterFill, { width: `${progress.percent}%` }]} /></View>
        {waterError ? <Text accessibilityRole="alert" style={styles.errorText}>{waterError}</Text> : null}
      </View>
      <Action label="+ 250 ml" secondary onPress={onAddWater} />
    </View>
  );
}

function WeightWheelSheet({
  initialWeightKg,
  onClose,
  onSelect,
}: {
  initialWeightKg: number;
  onClose: () => void;
  onSelect: (weightKg: number) => void;
}) {
  const initialIndex = weightWheelIndex(initialWeightKg);
  const [selectedIndex, setSelectedIndex] = useState(initialIndex);
  const listRef = useRef<FlatList<number>>(null);

  useEffect(() => {
    const timer = setTimeout(() => listRef.current?.scrollToOffset({ offset: initialIndex * 44, animated: false }), 0);
    return () => clearTimeout(timer);
  }, [initialIndex]);

  const selectAtOffset = (offset: number) => {
    const next = weightWheelIndex((offset / 44) * 0.5);
    if (next !== selectedIndex) {
      setSelectedIndex(next);
      void playSelectionFeedback();
    }
  };

  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={styles.weightBackdrop}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.weightSheetKeyboard}>
        <View style={styles.weightSheet}>
          <View style={styles.weightSheetHeading}>
            <View><Text style={styles.cardEyebrow}>LOAD SELECTOR · KG</Text><Text style={styles.weightSheetTitle}>Set your weight</Text></View>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close weight selector" onPress={onClose} style={styles.weightClose}><Text style={styles.weightCloseText}>×</Text></TouchableOpacity>
          </View>
          <Text style={styles.weightSelected}>{formatWheelWeight(weightAtWheelIndex(selectedIndex))} <Text style={styles.dayDetail}>kg</Text></Text>
          <View style={styles.weightWheelFrame}>
            <FlatList
              ref={listRef}
              data={WEIGHT_WHEEL_VALUES}
              keyExtractor={(value) => String(value)}
              getItemLayout={(_, index) => ({ length: 44, offset: 88 + index * 44, index })}
              contentContainerStyle={styles.weightWheelContent}
              initialNumToRender={9}
              maxToRenderPerBatch={11}
              windowSize={9}
              showsVerticalScrollIndicator={false}
              snapToInterval={44}
              decelerationRate="fast"
              onScrollEndDrag={(event) => selectAtOffset(event.nativeEvent.contentOffset.y)}
              onMomentumScrollEnd={(event) => selectAtOffset(event.nativeEvent.contentOffset.y)}
              onScrollToIndexFailed={() => { listRef.current?.scrollToOffset({ offset: initialIndex * 44, animated: false }); }}
              renderItem={({ item, index }) => {
                const distance = Math.abs(index - selectedIndex);
                return <View style={styles.weightWheelItem}>
                  <Text style={[styles.weightWheelValue, distance === 0 && styles.weightWheelValueSelected, distance > 2 && styles.weightWheelValueFaded]}>{formatWheelWeight(item)}</Text>
                </View>;
              }}
            />
            <View pointerEvents="none" style={styles.weightWheelSelection} />
          </View>
          <Text style={styles.smallNote}>Scroll vertically to snap in 0.5 kg increments, or keep using the manual field.</Text>
          <View style={styles.weightSheetActions}>
            <Action label="CANCEL" secondary onPress={onClose} />
            <Action label={`USE ${formatWheelWeight(weightAtWheelIndex(selectedIndex))} KG`} onPress={() => { onSelect(weightAtWheelIndex(selectedIndex)); onClose(); }} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  </Modal>;
}

function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}h ${String(minutes).padStart(2, "0")}m`
    : `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function formatTarget(day: PlanDay): string {
  const sets = day.exercises.reduce((total, item) => total + item.targetSets, 0);
  return `${day.exercises.length} ${day.exercises.length === 1 ? "exercise" : "exercises"} · ${sets} planned sets`;
}

export default function TrainingScreen({
  view,
  waterMl,
  waterGoalMl,
  waterError,
  onAddWater,
  onCreatePlan,
  onWorkoutStateChange,
  onSessionSaved,
  onReturnToToday,
  recentSessions,
  userId,
}: Props) {
  const [plans, setPlans] = useState<SavedPlan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState("");
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [selectedDayId, setSelectedDayId] = useState("");
  const [templateBusy, setTemplateBusy] = useState(false);
  const [planNotice, setPlanNotice] = useState("");
  const [draft, setDraft] = useState<WorkoutDraft | null>(null);
  const [activeExerciseIndex, setActiveExerciseIndex] = useState(0);
  const [finishBusy, setFinishBusy] = useState(false);
  const [finishError, setFinishError] = useState("");
  const [restRemaining, setRestRemaining] = useState(0);
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null);
  const [restPaused, setRestPaused] = useState(false);
  const restCompletionReported = useRef(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [savedSession, setSavedSession] = useState<WorkoutSession | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftStorageError, setDraftStorageError] = useState("");
  const [weightPickerSetIndex, setWeightPickerSetIndex] = useState<number | null>(null);
  const [pendingSync, setPendingSync] = useState<QueuedWorkout[]>([]);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState("");

  const syncPendingWorkouts = useCallback(async (force = false) => {
    setSyncBusy(true);
    try {
      const result = await flushWorkoutSyncQueue(
        userId,
        async (item) => {
          const response = await apiRequest<{ session: WorkoutSession }>("/api/v1/workout-sessions", {
            method: "POST",
            headers: { "Idempotency-Key": item.requestKey },
            body: JSON.stringify(item.payload),
          });
          return response.session;
        },
        { force },
      );
      setPendingSync(result.remaining);
      if (result.synced.length > 0) {
        result.synced.forEach((session) => onSessionSaved(session));
        setSyncNotice(`Synced ${result.synced.length} offline ${result.synced.length === 1 ? "workout" : "workouts"}.`);
      }
    } finally {
      setSyncBusy(false);
    }
  }, [onSessionSaved, userId]);

  useEffect(() => {
    let active = true;
    void loadWorkoutSyncQueue(userId).then((items) => {
      if (!active) return;
      setPendingSync(items);
      if (items.length > 0) void syncPendingWorkouts(false);
    });
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void syncPendingWorkouts(false);
    });
    return () => { active = false; subscription.remove(); };
  }, [syncPendingWorkouts, userId]);

  useEffect(() => {
    if (!pendingSync.length) return;
    const timer = setInterval(() => {
      void syncPendingWorkouts(false);
    }, 15_000);
    return () => clearInterval(timer);
  }, [pendingSync.length, syncPendingWorkouts]);

  const loadPlans = useCallback(async () => {
    setPlansLoading(true);
    setPlansError("");
    try {
      const result = await apiRequest<{ data: SavedPlan[] }>("/api/v1/plans");
      setPlans(result.data);
      setSelectedPlanId((current) => result.data.some((plan) => plan.id === current)
        ? current
        : result.data[0]?.id ?? "");
    } catch (cause) {
      setPlansError(cause instanceof ApiError ? cause.message : "Could not load your workout plans. Check the API connection.");
    } finally {
      setPlansLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  useEffect(() => {
    let active = true;
    setDraftRestored(false);
    void loadWorkoutDraft(userId).then((restored) => {
      if (!active || !restored) return;
      setDraft(restored);
      setSavedSession(null);
      setActiveExerciseIndex(0);
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - new Date(restored.startedAt).getTime()) / 1000)));
      setDraftStorageError("");
      onWorkoutStateChange(true);
    }).finally(() => { if (active) setDraftRestored(true); });
    return () => { active = false; };
  }, [userId, onWorkoutStateChange]);

  useEffect(() => {
    if (!draftRestored) return;
    const timer = setTimeout(() => {
      const operation = draft ? saveWorkoutDraft(userId, draft) : clearWorkoutDraft(userId);
      void operation.then(() => setDraftStorageError("")).catch(() => {
        setDraftStorageError("This workout is still on screen, but the local recovery copy could not be saved.");
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [draft, draftRestored, userId]);

  useEffect(() => {
    if (!draft || !draftRestored) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        void saveWorkoutDraft(userId, draft).catch(() => {
          setDraftStorageError("This workout is still on screen, but the local recovery copy could not be saved.");
        });
      }
    });
    return () => subscription.remove();
  }, [draft, draftRestored, userId]);

  const selectedPlan = useMemo(
    () => plans.find((plan) => plan.id === selectedPlanId) ?? null,
    [plans, selectedPlanId],
  );
  const recommendation = useMemo(
    () => selectedPlan ? nextScheduledWorkout(selectedPlan, new Date().getDay()) : null,
    [selectedPlan],
  );

  useEffect(() => {
    if (!selectedPlan) {
      setSelectedDayId("");
      return;
    }
    const hasSelectedDay = selectedPlan.days.some((day) => day.id === selectedDayId);
    if (!hasSelectedDay) setSelectedDayId(recommendation?.day.id ?? selectedPlan.days[0]?.id ?? "");
  }, [recommendation?.day.id, selectedDayId, selectedPlan]);

  useEffect(() => {
    if (!draft) return;
    const timer = setInterval(() => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - new Date(draft.startedAt).getTime()) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [draft]);

  useEffect(() => {
    if (restEndsAt === null) return;
    const updateRemaining = () => {
      const remaining = Math.max(0, Math.ceil((restEndsAt - Date.now()) / 1000));
      setRestRemaining(remaining);
      if (remaining === 0) {
        setRestEndsAt(null);
        if (!restCompletionReported.current) {
          restCompletionReported.current = true;
          void playFeedback("workout", "rest");
        }
      }
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 250);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") updateRemaining();
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [restEndsAt]);

  const selectedDay = selectedPlan?.days.find((day) => day.id === selectedDayId) ?? null;
  const sortedDays = selectedPlan
    ? [...selectedPlan.days].sort((left, right) => left.weekday - right.weekday)
    : [];
  const activeExercise = draft?.exercises[activeExerciseIndex] ?? null;
  const previousPerformance = activeExercise
    ? lastExercisePerformance(recentSessions, activeExercise.planned.exercise.slug)
    : null;
  const completedSets = draft?.exercises.reduce(
    (total, item) => total + item.sets.filter((set) => set.completed).length,
    0,
  ) ?? 0;
  const plannedSets = draft?.exercises.reduce((total, item) => total + item.sets.length, 0) ?? 0;

  const startRest = (seconds: number) => {
    const duration = Math.max(0, Math.floor(seconds));
    restCompletionReported.current = false;
    setRestRemaining(duration);
    setRestEndsAt(duration > 0 ? Date.now() + duration * 1000 : null);
    setRestPaused(false);
  };

  const dismissRest = () => {
    restCompletionReported.current = true;
    setRestRemaining(0);
    setRestEndsAt(null);
    setRestPaused(false);
  };

  const installTemplate = async () => {
    setTemplateBusy(true);
    setPlanNotice("");
    try {
      await apiRequest("/api/v1/plans/templates/ppl-6", {
        method: "POST",
        body: JSON.stringify({}),
      });
      await loadPlans();
      setPlanNotice("The ready-made plan was added to your account.");
    } catch (cause) {
      setPlanNotice(cause instanceof ApiError ? cause.message : "Could not add the plan. Check the API connection.");
    } finally {
      setTemplateBusy(false);
    }
  };

  const startWorkout = (plan: SavedPlan, day: PlanDay) => {
    if (!day.exercises.length) return;
    const nextDraft = createWorkoutDraft(plan, day, new Date().toISOString(), undefined, recentSessions);
    setDraft(nextDraft);
    setSavedSession(null);
    setActiveExerciseIndex(0);
    setElapsedSeconds(0);
    dismissRest();
    setFinishError("");
    onWorkoutStateChange(true);
  };

  const updateSet = (exerciseId: string, setIndex: number, patch: Partial<DraftSet>) => {
    setDraft((current) => current ? {
      ...current,
      exercises: current.exercises.map((exercise) => exercise.planned.id !== exerciseId
        ? exercise
        : {
            ...exercise,
            sets: exercise.sets.map((set, index) => index === setIndex ? { ...set, ...patch } : set),
          }),
    } : current);
  };

  const addSet = (exerciseId: string) => {
    setDraft((current) => current ? {
      ...current,
      exercises: current.exercises.map((exercise) => exercise.planned.id !== exerciseId || exercise.sets.length >= 30
        ? exercise
        : {
            ...exercise,
            sets: [...exercise.sets, {
              reps: String(exercise.planned.repMin),
              weightKg: [...exercise.sets].reverse().find((set) => set.weightKg.trim())?.weightKg ?? "",
              completed: false,
            }],
          }),
    } : current);
  };

  const cancelWorkout = () => {
    if (finishBusy) return;
    Alert.alert(
      "Discard this workout?",
      "This workout has not been saved yet. Your entered sets will be discarded.",
      [
        { text: "Keep working out", style: "cancel" },
        {
          text: "Discard workout",
          style: "destructive",
          onPress: () => {
            setDraft(null);
            setFinishError("");
            dismissRest();
            onWorkoutStateChange(false);
          },
        },
      ],
    );
  };

  const finishWorkout = async () => {
    if (!draft || finishBusy) return;
    const validationError = validateWorkoutDraft(draft);
    if (validationError) {
      setFinishError(validationError);
      return;
    }

    setFinishBusy(true);
    setFinishError("");
    const finishedAt = new Date().toISOString();
    const payload = buildWorkoutPayload(draft, finishedAt);
    try {
      const result = await apiRequest<{ session: WorkoutSession }>("/api/v1/workout-sessions", {
        method: "POST",
        headers: { "Idempotency-Key": draft.requestKey },
        body: JSON.stringify(payload),
      });
      setSavedSession(result.session);
      onSessionSaved(result.session);
      void playFeedback("workout", "complete");
      setDraft(null);
      dismissRest();
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : undefined;
      if (isRetryableSyncStatus(status)) {
        try {
          const queued = await enqueueWorkoutSync(
            userId,
            draft.requestKey,
            payload,
            Date.now(),
            cause instanceof Error ? cause.message : "Offline",
          );
          setPendingSync(queued);
          setSyncNotice(`“${draft.title}” was saved offline on this device. OBSIDIAN will sync it automatically when connected.`);
          void playFeedback("workout", "complete");
          setDraft(null);
          dismissRest();
          onWorkoutStateChange(false);
          onReturnToToday();
          return;
        } catch {
          // Fall through to keeping the draft on screen if queue storage itself fails.
        }
      }
      // Keep the draft and request key so retrying after a lost response cannot create a duplicate.
      setFinishError(cause instanceof ApiError ? cause.message : "Could not save this workout. Your entries are still here; check your connection and retry.");
    } finally {
      setFinishBusy(false);
    }
  };

  const returnToToday = () => {
    setSavedSession(null);
    setDraft(null);
    dismissRest();
    onWorkoutStateChange(false);
    onReturnToToday();
  };

  if (plansLoading && !plans.length) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>YOUR TRAINING</Text>
        <Text style={styles.title}>{view === "today" ? "Today" : "Your plans"}</Text>
        <View style={styles.stateCard}>
          <ActivityIndicator color={palette.gold} />
          <Text style={styles.muted}>Loading your saved plans…</Text>
        </View>
        {view === "today" ? <HydrationCard waterMl={waterMl} waterGoalMl={waterGoalMl} waterError={waterError} onAddWater={onAddWater} /> : null}
      </ScrollView>
    );
  }

  if (plansError && !plans.length) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>YOUR TRAINING</Text>
        <Text style={styles.title}>{view === "today" ? "Today" : "Your plans"}</Text>
        <View style={styles.stateCard}>
          <Text style={styles.cardTitle}>Plans could not be loaded</Text>
          <Text style={styles.muted}>{plansError}</Text>
          <Action label="RETRY" onPress={() => { void loadPlans(); }} />
        </View>
        {view === "today" ? <HydrationCard waterMl={waterMl} waterGoalMl={waterGoalMl} waterError={waterError} onAddWater={onAddWater} /> : null}
      </ScrollView>
    );
  }

  if (savedSession) {
    const summary = summarizeWorkout(savedSession);
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>SESSION SAVED</Text>
        <Text style={styles.title}>Workout complete.</Text>
        <View style={styles.heroCard}>
          <Text style={styles.cardEyebrow}>{savedSession.title}</Text>
          <Text style={styles.heroTitle}>Training recorded</Text>
          <Text style={styles.muted}>The saved session is now available in your account history.</Text>
          <View style={styles.summaryGrid}>
            <SummaryMetric label="EXERCISES" value={summary.exercisesCompleted} />
            <SummaryMetric label="SETS" value={summary.setsCompleted} />
            <SummaryMetric label="REPS" value={summary.repetitions} />
            <SummaryMetric label="VOLUME" value={`${Math.round(summary.volumeKg).toLocaleString()} kg`} />
          </View>
          <Text style={styles.dayDetail}>Duration · {formatDuration(summary.durationSeconds)}</Text>
          <Text style={styles.smallNote}>Volume uses completed sets with a recorded weight.</Text>
          <Action label="BACK TO TODAY" onPress={returnToToday} />
        </View>
      </ScrollView>
    );
  }

  if (draft && activeExercise) {
    return (
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TouchableOpacity disabled={finishBusy} accessibilityRole="button" accessibilityLabel="Cancel workout" onPress={cancelWorkout} style={styles.backButton}>
          <Text style={styles.sectionRight}>← CANCEL WORKOUT</Text>
        </TouchableOpacity>
        <Text style={styles.eyebrow}>LIVE WORKOUT · {draft.planName}</Text>
        <Text style={styles.title}>{draft.title}</Text>
        {draftStorageError ? <Text accessibilityRole="alert" style={styles.errorText}>{draftStorageError}</Text> : <Text style={styles.smallNote}>Your in-progress workout is saved on this device for recovery.</Text>}

        <View style={styles.timerCard}>
          <View><Text style={styles.cardEyebrow}>SESSION TIME</Text><Text style={styles.timer}>{formatDuration(elapsedSeconds)}</Text></View>
          <View><Text style={styles.cardEyebrow}>SETS COMPLETED</Text><Text style={styles.timer}>{completedSets}/{plannedSets}</Text></View>
        </View>

        <View style={styles.exerciseNavigator}>
          <Text style={styles.cardEyebrow}>EXERCISE {activeExerciseIndex + 1} OF {draft.exercises.length}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.exerciseChips}>
            {draft.exercises.map((item, index) => (
              <TouchableOpacity
                key={item.planned.id}
                disabled={finishBusy}
                accessibilityRole="button"
                accessibilityState={{ selected: index === activeExerciseIndex }}
                onPress={() => setActiveExerciseIndex(index)}
                style={[styles.exerciseChip, index === activeExerciseIndex && styles.exerciseChipActive]}
              >
                <Text numberOfLines={1} style={[styles.exerciseChipText, index === activeExerciseIndex && styles.exerciseChipTextActive]}>
                  {item.planned.exercise.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        <View style={styles.exerciseCard}>
          <Text style={styles.exerciseName}>{activeExercise.planned.exercise.name}</Text>
          <Text style={styles.dayDetail}>
            Target {activeExercise.planned.targetSets} sets · {activeExercise.planned.repMin}–{activeExercise.planned.repMax} reps · Rest {activeExercise.planned.restSeconds}s
          </Text>
          {previousPerformance ? <Text style={styles.previousPerformance}>Last completed · {previousPerformance.weightKg} kg{previousPerformance.reps === null ? "" : ` × ${previousPerformance.reps}`} reps · {new Date(previousPerformance.sessionStartedAt).toLocaleDateString()}</Text> : null}
          {activeExercise.planned.notes ? <Text style={styles.exerciseNotes}>{activeExercise.planned.notes}</Text> : null}
          <View style={styles.setHeader}>
            <Text style={styles.setHead}>SET</Text><Text style={styles.setHead}>REPS</Text><Text style={styles.setHead}>KG</Text><Text style={styles.setHead}>DONE</Text>
          </View>
          {activeExercise.sets.map((set, index) => (
            <View key={`${activeExercise.planned.id}-${index}`} style={[styles.setRow, set.completed && styles.setRowCompleted]}>
              <Text style={styles.setCell}>{String(index + 1).padStart(2, "0")}</Text>
              <TextInput
                accessibilityLabel={`${activeExercise.planned.exercise.name}, set ${index + 1}, reps`}
                editable={!finishBusy}
                value={set.reps}
                onChangeText={(value) => updateSet(activeExercise.planned.id, index, { reps: value })}
                keyboardType="number-pad"
                style={styles.setInput}
                placeholder={`${activeExercise.planned.repMin}`}
                placeholderTextColor={palette.muted}
                maxLength={3}
              />
              <View style={styles.weightInputCell}>
                <TextInput
                  accessibilityLabel={`${activeExercise.planned.exercise.name}, set ${index + 1}, weight in kilograms`}
                  editable={!finishBusy}
                  value={set.weightKg}
                  onChangeText={(value) => updateSet(activeExercise.planned.id, index, { weightKg: value })}
                  keyboardType="decimal-pad"
                  style={styles.weightInput}
                  placeholder="—"
                  placeholderTextColor={palette.muted}
                  maxLength={7}
                />
                <TouchableOpacity disabled={finishBusy} accessibilityRole="button" accessibilityLabel={`Open weight wheel for ${activeExercise.planned.exercise.name}, set ${index + 1}`} onPress={() => setWeightPickerSetIndex(index)} style={styles.weightWheelOpen}><Text style={styles.weightWheelOpenText}>⌄</Text></TouchableOpacity>
              </View>
              <TouchableOpacity
                disabled={finishBusy}
                accessibilityRole="checkbox"
                accessibilityLabel={`${set.completed ? "Unmark" : "Mark"} set ${index + 1} complete`}
                accessibilityState={{ checked: set.completed }}
                onPress={() => {
                  updateSet(activeExercise.planned.id, index, { completed: !set.completed });
                  if (set.completed) dismissRest();
                  else {
                    void playFeedback("workout", "success");
                    startRest(activeExercise.planned.restSeconds);
                  }
                }}
                style={[styles.check, set.completed && styles.checkDone]}
              >
                <Text style={styles.checkText}>{set.completed ? "✓" : ""}</Text>
              </TouchableOpacity>
            </View>
          ))}

          <TouchableOpacity
            accessibilityRole="button"
            disabled={finishBusy || activeExercise.sets.length >= 30}
            onPress={() => addSet(activeExercise.planned.id)}
            style={[styles.addSetButton, (finishBusy || activeExercise.sets.length >= 30) && styles.disabled]}
          >
            <Text style={styles.addSetText}>+ ADD SET</Text>
          </TouchableOpacity>
        </View>

        {restRemaining > 0 ? (
          <View style={styles.restCard}>
            <View><Text style={styles.cardEyebrow}>REST TIMER {restPaused ? "· PAUSED" : "· RUNNING"}</Text><Text style={styles.timer}>{formatDuration(restRemaining)}</Text></View>
            <View style={styles.restControls}>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={restPaused ? "Resume rest timer" : "Pause rest timer"} onPress={() => {
                if (restPaused) {
                  setRestEndsAt(Date.now() + restRemaining * 1000);
                  setRestPaused(false);
                } else {
                  setRestRemaining(restEndsAt ? Math.max(0, Math.ceil((restEndsAt - Date.now()) / 1000)) : restRemaining);
                  setRestEndsAt(null);
                  setRestPaused(true);
                }
              }}><Text style={styles.sectionRight}>{restPaused ? "RESUME" : "PAUSE"}</Text></TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Extend rest by thirty seconds" onPress={() => {
                setRestRemaining((remaining) => remaining + 30);
                setRestEndsAt(restPaused ? null : (restEndsAt ?? Date.now()) + 30_000);
              }}><Text style={styles.sectionRight}>+30 SEC</Text></TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Reset rest timer" onPress={() => startRest(activeExercise.planned.restSeconds)}><Text style={styles.sectionRight}>RESET</Text></TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Dismiss rest timer" onPress={dismissRest}><Text style={styles.sectionRight}>DISMISS</Text></TouchableOpacity>
            </View>
          </View>
        ) : null}

        <View style={styles.exerciseControls}>
          <Action label="← PREVIOUS" secondary disabled={finishBusy || activeExerciseIndex === 0} onPress={() => setActiveExerciseIndex((index) => Math.max(0, index - 1))} />
          <Action label={activeExerciseIndex === draft.exercises.length - 1 ? "LAST EXERCISE" : "NEXT →"} secondary disabled={finishBusy || activeExerciseIndex === draft.exercises.length - 1} onPress={() => setActiveExerciseIndex((index) => Math.min(draft.exercises.length - 1, index + 1))} />
        </View>
        {finishError ? <Text accessibilityRole="alert" style={styles.errorText}>{finishError}</Text> : null}
        <Action label={finishBusy ? "SAVING WORKOUT…" : "FINISH & SAVE WORKOUT"} disabled={finishBusy} onPress={() => { void finishWorkout(); }} />
        <Text style={styles.smallNote}>Your workout stays on this screen if saving fails. Retry to submit the same session safely.</Text>
        {weightPickerSetIndex !== null ? <WeightWheelSheet
          initialWeightKg={Number(activeExercise.sets[weightPickerSetIndex]?.weightKg) || 0}
          onClose={() => setWeightPickerSetIndex(null)}
          onSelect={(weightKg) => updateSet(activeExercise.planned.id, weightPickerSetIndex, { weightKg: formatWheelWeight(weightKg) })}
        /> : null}
      </ScrollView>
    );
  }

  if (!plans.length) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>{view === "today" ? "YOUR TRAINING" : "PROGRAMMING"}</Text>
        <Text style={styles.title}>{view === "today" ? "Today" : "Your plans"}</Text>
        <View style={styles.stateCard}>
          <Text style={styles.cardTitle}>No saved plans yet</Text>
          <Text style={styles.muted}>Create a plan or add the ready-made plan to set up your training days.</Text>
          <Action label="CREATE CUSTOM PLAN" onPress={onCreatePlan} />
          <Action label={templateBusy ? "ADDING PLAN…" : "ADD READY-MADE PLAN"} secondary disabled={templateBusy} onPress={() => { void installTemplate(); }} />
          {planNotice ? <Text style={styles.smallNote}>{planNotice}</Text> : null}
        </View>
        {view === "today" ? <HydrationCard waterMl={waterMl} waterGoalMl={waterGoalMl} waterError={waterError} onAddWater={onAddWater} /> : null}
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.eyebrow}>{view === "today" ? "YOUR TRAINING" : "PROGRAMMING"}</Text>
      <Text style={styles.title}>{view === "today" ? "Today" : "Your plans"}</Text>
      <Text style={styles.muted}>{view === "today" ? "Your schedule, taken from the plan you selected." : "Choose a plan and review its saved training days."}</Text>
      {pendingSync.length > 0 ? (
        <View style={styles.stateCard}>
          <Text style={styles.cardEyebrow}>OFFLINE SYNC QUEUE</Text>
          <Text style={styles.dayTitle}>{pendingSync.length} {pendingSync.length === 1 ? "workout" : "workouts"} waiting to sync</Text>
          <Text style={styles.dayDetail}>{pendingSync[0]?.lastError || "Saved safely on this device with automatic retry."}</Text>
          <Action label={syncBusy ? "SYNCING…" : "SYNC NOW"} secondary disabled={syncBusy} onPress={() => { void syncPendingWorkouts(true); }} />
        </View>
      ) : syncNotice ? <Text style={styles.smallNote}>{syncNotice}</Text> : null}

      <View style={styles.sectionTitle}>
        <Text style={styles.sectionHeading}>SAVED PLANS</Text>
        {plansLoading ? <ActivityIndicator size="small" color={palette.gold} /> : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.planChoices}>
        {plans.map((plan) => (
          <TouchableOpacity
            key={plan.id}
            accessibilityRole="button"
            accessibilityState={{ selected: plan.id === selectedPlanId }}
            onPress={() => { setSelectedPlanId(plan.id); setPlanNotice(""); }}
            style={[styles.planChoice, plan.id === selectedPlanId && styles.planChoiceActive]}
          >
            <Text numberOfLines={2} style={[styles.planChoiceName, plan.id === selectedPlanId && styles.goldText]}>{plan.name}</Text>
            <Text style={styles.planChoiceDetail}>{plan.days.length} {plan.days.length === 1 ? "day" : "days"}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {selectedPlan && view === "today" ? (
        <View style={styles.heroCard}>
          <Text style={styles.cardEyebrow}>{recommendation?.daysAway === 0 ? "TODAY'S SCHEDULED WORKOUT" : "NEXT SCHEDULED WORKOUT"}</Text>
          {recommendation ? (
            <>
              <Text style={styles.heroTitle}>{recommendation.day.title}</Text>
              <Text style={styles.heroDetail}>{weekdays[recommendation.day.weekday]} · {formatTarget(recommendation.day)}</Text>
              <View style={styles.plannedExerciseList}>
                {recommendation.day.exercises.map((item) => (
                  <View key={item.id} style={styles.plannedExerciseRow}>
                    <Text style={styles.dayTitle}>{item.exercise.name}</Text>
                    <Text style={styles.dayDetail}>{item.targetSets} × {item.repMin}–{item.repMax}</Text>
                  </View>
                ))}
              </View>
              <Action label="START THIS WORKOUT →" onPress={() => startWorkout(selectedPlan, recommendation.day)} />
            </>
          ) : (
            <Text style={styles.muted}>This plan has no exercises configured yet. Choose a day below or edit the plan.</Text>
          )}
        </View>
      ) : null}

      <View style={styles.sectionTitle}>
        <Text style={styles.sectionHeading}>{view === "today" ? "PLAN SCHEDULE" : "TRAINING DAYS"}</Text>
        {selectedPlan ? <Text style={styles.sectionRight}>{selectedPlan.name.toUpperCase()}</Text> : null}
      </View>
      {selectedPlan && sortedDays.length ? sortedDays.map((day) => {
        const selected = day.id === selectedDayId;
        return (
          <View key={day.id} style={[styles.dayCard, selected && styles.dayCardSelected]}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setSelectedDayId(day.id)}
              style={styles.dayCardHead}
            >
              <View style={[styles.dayBadge, selected && styles.dayBadgeActive]}>
                <Text style={[styles.dayBadgeText, selected && styles.dayBadgeTextActive]}>{weekdays[day.weekday].slice(0, 3).toUpperCase()}</Text>
              </View>
              <View style={styles.dayInfo}>
                <Text style={styles.dayTitle}>{day.title}</Text>
                <Text style={styles.dayDetail}>{day.exercises.length ? formatTarget(day) : "No exercises configured"}</Text>
              </View>
              <Text style={styles.planArrow}>{selected ? "⌄" : "›"}</Text>
            </TouchableOpacity>
            {selected ? (
              <View style={styles.dayExpanded}>
                {day.exercises.length ? day.exercises.map((item) => (
                  <View key={item.id} style={styles.plannedExerciseRow}>
                    <View style={styles.dayInfo}>
                      <Text style={styles.dayTitle}>{item.exercise.name}</Text>
                      {item.notes ? <Text style={styles.dayDetail}>{item.notes}</Text> : null}
                    </View>
                    <Text style={styles.targetText}>{item.targetSets} × {item.repMin}–{item.repMax}</Text>
                  </View>
                )) : <Text style={styles.muted}>This is a recovery or open day. No workout logger is available until exercises are added to the plan.</Text>}
                {day.exercises.length ? <Action label="START THIS DAY" onPress={() => startWorkout(selectedPlan, day)} /> : null}
              </View>
            ) : null}
          </View>
        );
      }) : (
        <View style={styles.stateCard}>
          <Text style={styles.cardTitle}>No training days configured</Text>
          <Text style={styles.muted}>Edit this plan to add a day and its exercises.</Text>
        </View>
      )}

      {plansError ? <Text accessibilityRole="alert" style={styles.errorText}>{plansError}</Text> : null}
      {planNotice ? <Text style={styles.smallNote}>{planNotice}</Text> : null}
      <Action label="CREATE CUSTOM PLAN" secondary onPress={onCreatePlan} />
      <Action label={templateBusy ? "ADDING PLAN…" : "ADD READY-MADE PLAN"} secondary disabled={templateBusy} onPress={() => { void installTemplate(); }} />
      {view === "today" ? <HydrationCard waterMl={waterMl} waterGoalMl={waterGoalMl} waterError={waterError} onAddWater={onAddWater} /> : null}
      {view === "today" ? <Text style={styles.footerNote}>TRAIN WITH INTENTION · RECOVER WITH PURPOSE</Text> : null}
    </ScrollView>
  );
}

function SummaryMetric({ label, value }: { label: string; value: number | string }) {
  return (
    <View style={styles.summaryMetric}>
      <Text style={styles.summaryValue}>{value}</Text>
      <Text style={styles.summaryLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 22, paddingBottom: 40, gap: 16 },
  eyebrow: { color: palette.gold, fontSize: 9, fontWeight: "800", letterSpacing: 1.5 },
  title: { color: palette.ivory, fontSize: 32, lineHeight: 38, fontWeight: "700" },
  muted: { color: palette.muted, fontSize: 11, lineHeight: 17 },
  smallNote: { color: "#777B81", fontSize: 10, lineHeight: 16 },
  errorText: { color: palette.red, fontSize: 11, lineHeight: 16 },
  sectionTitle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 3 },
  sectionHeading: { color: palette.ivory, fontSize: 10, fontWeight: "800", letterSpacing: 1.2 },
  sectionRight: { color: palette.gold, fontSize: 9, fontWeight: "700", letterSpacing: 0.8 },
  stateCard: { backgroundColor: palette.panel, borderColor: palette.line, borderWidth: 1, borderRadius: 14, padding: 16, gap: 10 },
  waterCard: { backgroundColor: palette.panel, padding: 15, borderRadius: 14, borderWidth: 1, borderColor: palette.line, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  waterInfo: { flex: 1 },
  waterTitle: { color: palette.ivory, fontSize: 19, fontWeight: "700", marginTop: 7 },
  waterTrack: { height: 6, backgroundColor: palette.panel2, borderRadius: 3, overflow: "hidden", marginTop: 8 },
  waterFill: { height: 6, backgroundColor: palette.gold, borderRadius: 3 },
  footerNote: { color: "#62666C", fontSize: 8, letterSpacing: 1.5, textAlign: "center", marginVertical: 7 },
  cardTitle: { color: palette.ivory, fontSize: 15, fontWeight: "700" },
  heroCard: { backgroundColor: palette.panel, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: "#34302A", gap: 11 },
  cardEyebrow: { color: palette.gold, fontSize: 8, fontWeight: "800", letterSpacing: 1.25 },
  heroTitle: { color: palette.ivory, fontSize: 23, fontWeight: "700" },
  heroDetail: { color: palette.muted, fontSize: 11, lineHeight: 16 },
  action: { backgroundColor: palette.gold, borderRadius: 9, minHeight: 46, paddingHorizontal: 12, paddingVertical: 12, alignItems: "center", justifyContent: "center", marginTop: 3 },
  actionText: { color: "#111210", fontSize: 9, fontWeight: "900", letterSpacing: 0.9, textAlign: "center" },
  secondaryAction: { backgroundColor: palette.panel2, borderWidth: 1, borderColor: palette.line },
  secondaryActionText: { color: palette.ivory },
  disabled: { opacity: 0.45 },
  planChoices: { gap: 9, paddingRight: 20 },
  planChoice: { width: 150, minHeight: 72, backgroundColor: palette.panel, borderRadius: 11, borderWidth: 1, borderColor: palette.line, padding: 11, justifyContent: "space-between" },
  planChoiceActive: { borderColor: palette.gold },
  planChoiceName: { color: palette.ivory, fontSize: 11, fontWeight: "700", lineHeight: 15 },
  planChoiceDetail: { color: palette.muted, fontSize: 9, marginTop: 6 },
  goldText: { color: palette.gold },
  dayCard: { backgroundColor: palette.panel, borderRadius: 13, borderWidth: 1, borderColor: palette.line, overflow: "hidden" },
  dayCardSelected: { borderColor: "#66563E" },
  dayCardHead: { minHeight: 66, paddingHorizontal: 12, paddingVertical: 11, flexDirection: "row", alignItems: "center", gap: 10 },
  dayBadge: { width: 38, height: 36, borderRadius: 8, backgroundColor: palette.panel2, alignItems: "center", justifyContent: "center" },
  dayBadgeActive: { backgroundColor: palette.gold },
  dayBadgeText: { color: palette.gold, fontSize: 8, fontWeight: "800" },
  dayBadgeTextActive: { color: palette.bg },
  dayInfo: { flex: 1, gap: 4 },
  dayTitle: { color: palette.ivory, fontSize: 12, fontWeight: "700" },
  dayDetail: { color: palette.muted, fontSize: 9, lineHeight: 14 },
  planArrow: { color: palette.gold, fontSize: 20, paddingHorizontal: 4 },
  dayExpanded: { borderTopWidth: 1, borderTopColor: palette.line, padding: 12, gap: 9 },
  plannedExerciseList: { gap: 8, marginTop: 3 },
  plannedExerciseRow: { minHeight: 38, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, borderTopWidth: 1, borderTopColor: palette.line, paddingTop: 8 },
  targetText: { color: palette.gold, fontSize: 10, fontWeight: "700" },
  timerCard: { backgroundColor: palette.panel, borderWidth: 1, borderColor: palette.line, padding: 15, borderRadius: 14, flexDirection: "row", justifyContent: "space-between", gap: 12 },
  timer: { color: palette.ivory, fontSize: 21, fontWeight: "700", marginTop: 5, fontVariant: ["tabular-nums"] },
  exerciseNavigator: { gap: 9 },
  exerciseChips: { gap: 7, paddingRight: 20 },
  exerciseChip: { minHeight: 40, maxWidth: 180, justifyContent: "center", backgroundColor: palette.panel, borderWidth: 1, borderColor: palette.line, borderRadius: 8, paddingHorizontal: 11 },
  exerciseChipActive: { borderColor: palette.gold, backgroundColor: palette.panel2 },
  exerciseChipText: { color: palette.muted, fontSize: 9, fontWeight: "700" },
  exerciseChipTextActive: { color: palette.ivory },
  exerciseCard: { backgroundColor: palette.panel, borderWidth: 1, borderColor: palette.line, borderRadius: 14, padding: 14 },
  exerciseName: { color: palette.ivory, fontSize: 16, fontWeight: "700", marginBottom: 5 },
  exerciseNotes: { color: palette.muted, fontSize: 10, lineHeight: 15, marginTop: 7 },
  setHeader: { flexDirection: "row", alignItems: "center", paddingTop: 15, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: palette.line },
  setHead: { flex: 1, color: palette.muted, fontSize: 7, letterSpacing: 0.5, textAlign: "center" },
  setRow: { minHeight: 50, flexDirection: "row", alignItems: "center", paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: "#292C30", gap: 5 },
  setRowCompleted: { backgroundColor: "#9EB49A0D" },
  setCell: { flex: 0.55, color: palette.ivory, fontSize: 11, textAlign: "center" },
  setInput: { flex: 1, minHeight: 40, color: palette.ivory, fontSize: 12, borderWidth: 1, borderColor: palette.line, borderRadius: 6, paddingVertical: 5, paddingHorizontal: 4, textAlign: "center" },
  weightInputCell: { flex: 1.35, flexDirection: "row", alignItems: "center", minWidth: 0 },
  weightInput: { flex: 1, minWidth: 0, minHeight: 40, color: palette.ivory, fontSize: 12, borderWidth: 1, borderColor: palette.line, borderRadius: 6, paddingVertical: 5, paddingHorizontal: 2, textAlign: "center" },
  weightWheelOpen: { width: 30, height: 40, borderRadius: 7, backgroundColor: palette.panel2, alignItems: "center", justifyContent: "center", marginLeft: 3 },
  weightWheelOpenText: { color: palette.gold, fontSize: 17, fontWeight: "700" },
  check: { width: 38, height: 38, borderRadius: 8, borderWidth: 1, borderColor: palette.gold, alignItems: "center", justifyContent: "center" },
  checkDone: { backgroundColor: palette.gold },
  checkText: { color: palette.bg, fontSize: 16, fontWeight: "900" },
  addSetButton: { minHeight: 44, alignItems: "center", justifyContent: "center", marginTop: 6 },
  addSetText: { color: palette.gold, fontSize: 9, fontWeight: "800", letterSpacing: 1 },
  restCard: { backgroundColor: palette.panel2, borderColor: palette.gold, borderWidth: 1, borderRadius: 12, padding: 13, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  restControls: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 12, maxWidth: "62%" },
  previousPerformance: { color: palette.gold, fontSize: 10, lineHeight: 15, marginTop: 5 },
  weightBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "#000B" },
  weightSheetKeyboard: { width: "100%" },
  weightSheet: { backgroundColor: palette.panel, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, borderColor: palette.line, paddingHorizontal: 20, paddingTop: 20, paddingBottom: 28, gap: 12 },
  weightSheetHeading: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  weightSheetTitle: { color: palette.ivory, fontSize: 20, fontWeight: "700", marginTop: 5 },
  weightClose: { width: 44, height: 44, borderRadius: 22, backgroundColor: palette.panel2, alignItems: "center", justifyContent: "center" },
  weightCloseText: { color: palette.ivory, fontSize: 26, lineHeight: 28 },
  weightSelected: { color: palette.ivory, fontSize: 30, fontWeight: "800", textAlign: "center", fontVariant: ["tabular-nums"] },
  weightWheelFrame: { height: 220, position: "relative", overflow: "hidden", borderRadius: 12, backgroundColor: palette.bg },
  weightWheelContent: { paddingVertical: 88 },
  weightWheelItem: { height: 44, alignItems: "center", justifyContent: "center" },
  weightWheelValue: { color: palette.muted, fontSize: 18, fontWeight: "600", opacity: 0.65, fontVariant: ["tabular-nums"] },
  weightWheelValueSelected: { color: palette.gold, fontSize: 24, fontWeight: "800", opacity: 1 },
  weightWheelValueFaded: { opacity: 0.25 },
  weightWheelSelection: { position: "absolute", left: 18, right: 18, top: 88, height: 44, borderTopWidth: 1, borderBottomWidth: 1, borderColor: palette.gold, borderRadius: 6 },
  weightSheetActions: { flexDirection: "row", gap: 10 },
  exerciseControls: { flexDirection: "row", gap: 8 },
  backButton: { minHeight: 42, justifyContent: "center", alignSelf: "flex-start", paddingRight: 12 },
  summaryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginVertical: 4 },
  summaryMetric: { width: "48%", flexGrow: 1, minHeight: 68, backgroundColor: palette.panel2, borderRadius: 9, padding: 10, justifyContent: "center", gap: 5 },
  summaryValue: { color: palette.ivory, fontSize: 18, fontWeight: "700" },
  summaryLabel: { color: palette.muted, fontSize: 7, fontWeight: "800", letterSpacing: 0.8 },
});
