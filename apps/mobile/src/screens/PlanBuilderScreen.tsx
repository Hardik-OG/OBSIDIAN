import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator, ScrollView, StatusBar, StyleSheet,
  Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError, apiRequest } from "../lib/api";

const colors = { bg: "#090A0B", panel: "#17191C", panel2: "#202328", line: "#30343A", gold: "#BFA477", ivory: "#F2F0EA", muted: "#96999F" };
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type CatalogueExercise = { id: string; name: string; muscles: string[]; equipment: string | null };

type DraftDay = {
  weekday: number;
  title: string;
  exercises: { exerciseSlug: string; order: number; targetSets: number; repMin: number; repMax: number; restSeconds: number }[];
};
type Props = { onCancel: () => void; onSaved: () => void };

export default function PlanBuilderScreen({ onCancel, onSaved }: Props) {
  const [name, setName] = useState("My Custom Plan");
  const [weekday, setWeekday] = useState(1);
  const [dayTitle, setDayTitle] = useState("Training Day");
  const [selected, setSelected] = useState<string[]>([]);
  const [days, setDays] = useState<DraftDay[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sets, setSets] = useState("3");
  const [repMin, setRepMin] = useState("8");
  const [repMax, setRepMax] = useState("12");
  const [restSeconds, setRestSeconds] = useState("90");
  const [catalogue, setCatalogue] = useState<CatalogueExercise[]>([]);
  const [catalogueLoading, setCatalogueLoading] = useState(true);
  const [catalogueError, setCatalogueError] = useState("");

  const remainingDays = useMemo(() => weekdays.map((label, index) => ({ label, index })).filter((day) => !days.some((item) => item.weekday === day.index)), [days]);

  const loadCatalogue = useCallback(async () => {
    setCatalogueLoading(true);
    setCatalogueError("");
    try {
      const result = await apiRequest<{ data: CatalogueExercise[] }>("/api/v1/exercises");
      setCatalogue(result.data);
    } catch (cause) {
      setCatalogueError(cause instanceof ApiError ? cause.message : "Could not load the exercise library. Check the API connection.");
    } finally {
      setCatalogueLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalogue();
  }, [loadCatalogue]);

  const toggleExercise = (slug: string) => {
    setSelected((current) => current.includes(slug) ? current.filter((item) => item !== slug) : [...current, slug]);
  };

  const addDay = () => {
    if (!selected.length) {
      setError("Choose at least one exercise before adding this day.");
      return;
    }
    if (days.some((day) => day.weekday === weekday)) {
      setError("This weekday is already in the plan.");
      return;
    }
    const setCount = Number.parseInt(sets, 10);
    const min = Number.parseInt(repMin, 10);
    const max = Number.parseInt(repMax, 10);
    const rest = Number.parseInt(restSeconds, 10);
    if (![setCount, min, max, rest].every(Number.isFinite) || setCount < 1 || setCount > 12 || min < 1 || max < min || max > 100 || rest < 15 || rest > 600) {
      setError("Check sets, rep range and rest time. Rep maximum must be at least the minimum.");
      return;
    }
    setDays((current) => [...current, {
      weekday,
      title: dayTitle.trim() || "Training Day",
      exercises: selected.map((exerciseSlug, order) => ({
        exerciseSlug, order, targetSets: setCount, repMin: min, repMax: max, restSeconds: rest,
      })),
    }].sort((a, b) => a.weekday - b.weekday));
    setSelected([]);
    setDayTitle("Training Day");
    setError("");
    if (remainingDays.length) setWeekday(remainingDays[0].index === weekday ? (remainingDays[1]?.index ?? 1) : remainingDays[0].index);
  };

  const savePlan = async () => {
    if (!name.trim() || !days.length) {
      setError("Add a plan name and at least one training day.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await apiRequest("/api/v1/plans", {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), days }),
      });
      onSaved();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not save your plan. Check the API connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={colors.bg} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TouchableOpacity onPress={onCancel}><Text style={styles.back}>← BACK TO PLANNER</Text></TouchableOpacity>
        <Text style={styles.eyebrow}>CUSTOM PROGRAMMING</Text>
        <Text style={styles.title}>Build your plan.</Text>
        <Text style={styles.subtitle}>Create training days and choose the exercises, sets, reps and rest that fit your goal.</Text>

        <View style={styles.panel}>
          <Text style={styles.label}>PLAN NAME</Text>
          <TextInput value={name} onChangeText={setName} style={styles.input} placeholder="My Custom Plan" placeholderTextColor={colors.muted} />
        </View>

        <View style={styles.panel}>
          <Text style={styles.label}>TRAINING DAY</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {remainingDays.map((day) => <TouchableOpacity key={day.index} onPress={() => setWeekday(day.index)} style={[styles.chip, weekday === day.index && styles.chipActive]}>
              <Text style={[styles.chipText, weekday === day.index && styles.darkText]}>{day.label.slice(0, 3).toUpperCase()}</Text>
            </TouchableOpacity>)}
          </ScrollView>
          <TextInput value={dayTitle} onChangeText={setDayTitle} style={styles.input} placeholder="Day focus, e.g. Upper body" placeholderTextColor={colors.muted} />
        </View>

        <View style={styles.panel}>
          <Text style={styles.label}>SET TARGETS FOR THIS DAY</Text>
          <View style={styles.targetRow}>
            <View style={styles.targetField}><Text style={styles.targetLabel}>SETS</Text><TextInput value={sets} onChangeText={setSets} keyboardType="number-pad" style={styles.targetInput} /></View>
            <View style={styles.targetField}><Text style={styles.targetLabel}>REP MIN</Text><TextInput value={repMin} onChangeText={setRepMin} keyboardType="number-pad" style={styles.targetInput} /></View>
            <View style={styles.targetField}><Text style={styles.targetLabel}>REP MAX</Text><TextInput value={repMax} onChangeText={setRepMax} keyboardType="number-pad" style={styles.targetInput} /></View>
            <View style={styles.targetField}><Text style={styles.targetLabel}>REST SEC</Text><TextInput value={restSeconds} onChangeText={setRestSeconds} keyboardType="number-pad" style={styles.targetInput} /></View>
          </View>
        </View>

        <View style={styles.panel}>
          <Text style={styles.label}>EXERCISE LIBRARY · {selected.length} SELECTED</Text>
          {catalogueLoading ? <View style={styles.catalogueState}><ActivityIndicator color={colors.gold} /><Text style={styles.muted}>Loading exercises…</Text></View> : null}
          {catalogueError ? <View style={styles.catalogueState}><Text style={styles.error}>{catalogueError}</Text><TouchableOpacity accessibilityRole="button" onPress={() => { void loadCatalogue(); }}><Text style={styles.retry}>RETRY</Text></TouchableOpacity></View> : null}
          {!catalogueLoading && !catalogueError && !catalogue.length ? <Text style={styles.muted}>No exercises are currently available.</Text> : null}
          {catalogue.map((exercise) => <TouchableOpacity key={exercise.id} onPress={() => toggleExercise(exercise.id)} style={styles.exerciseRow}>
            <View style={styles.exerciseInfo}>
              <Text style={styles.exerciseName}>{exercise.name}</Text>
              <Text style={styles.muted}>{exercise.muscles.join(" · ") || exercise.equipment || "Exercise"}</Text>
            </View>
            <View style={[styles.checkbox, selected.includes(exercise.id) && styles.checkboxActive]}>
              <Text style={styles.checkText}>{selected.includes(exercise.id) ? "✓" : ""}</Text>
            </View>
          </TouchableOpacity>)}
          <TouchableOpacity onPress={addDay} style={styles.secondaryButton}><Text style={styles.secondaryText}>ADD DAY TO PLAN  +</Text></TouchableOpacity>
        </View>

        <View style={styles.panel}>
          <Text style={styles.label}>PLAN OVERVIEW · {days.length} DAYS</Text>
          {days.length ? days.map((day) => <View key={day.weekday} style={styles.savedDay}>
            <View style={styles.savedDayTitle}><Text style={styles.exerciseName}>{weekdays[day.weekday]} · {day.title}</Text><TouchableOpacity onPress={() => setDays((current) => current.filter((item) => item.weekday !== day.weekday))}><Text style={styles.remove}>REMOVE</Text></TouchableOpacity></View>
            <Text style={styles.muted}>{day.exercises.length} exercises · {day.exercises[0]?.targetSets ?? 0} sets each · {day.exercises[0]?.repMin}–{day.exercises[0]?.repMax} reps</Text>
          </View>) : <Text style={styles.muted}>No days added yet. Add one or more training days above.</Text>}
        </View>

        {error ? <Text style={styles.error}>{error}</Text> : null}
        <TouchableOpacity disabled={busy} onPress={() => { void savePlan(); }} style={[styles.button, busy && styles.buttonBusy]}>
          {busy ? <ActivityIndicator color={colors.bg} /> : <Text style={styles.buttonText}>SAVE CUSTOM PLAN</Text>}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 22, paddingTop: 20, paddingBottom: 44, gap: 16 },
  back: { color: colors.gold, fontSize: 9, letterSpacing: 1.2, fontWeight: "700", marginBottom: 6 },
  eyebrow: { color: colors.gold, fontSize: 10, letterSpacing: 1.8, fontWeight: "700" },
  title: { color: colors.ivory, fontSize: 32, fontWeight: "700" },
  subtitle: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  panel: { backgroundColor: colors.panel, borderColor: colors.line, borderWidth: 1, borderRadius: 13, padding: 14, gap: 12 },
  label: { color: colors.gold, fontSize: 9, fontWeight: "700", letterSpacing: 1.4 },
  input: { color: colors.ivory, backgroundColor: colors.panel2, borderColor: colors.line, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, minHeight: 44, fontSize: 13 },
  chips: { gap: 8 },
  chip: { backgroundColor: colors.panel2, borderColor: colors.line, borderWidth: 1, borderRadius: 7, paddingHorizontal: 13, paddingVertical: 10 },
  chipActive: { backgroundColor: colors.gold, borderColor: colors.gold },
  chipText: { color: colors.muted, fontSize: 9, fontWeight: "800" },
  darkText: { color: colors.bg },
  targetRow: { flexDirection: "row", gap: 8 },
  targetField: { flex: 1, gap: 6 },
  targetLabel: { color: colors.muted, fontSize: 8, letterSpacing: 0.7 },
  targetInput: { color: colors.ivory, textAlign: "center", backgroundColor: colors.panel2, borderColor: colors.line, borderWidth: 1, borderRadius: 7, minHeight: 40, paddingHorizontal: 3 },
  exerciseRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderBottomColor: "#292C30", borderBottomWidth: 1, gap: 12 },
  catalogueState: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
  retry: { color: colors.gold, fontSize: 9, fontWeight: "800", letterSpacing: 1 },
  exerciseInfo: { flex: 1, gap: 3 },
  exerciseName: { color: colors.ivory, fontSize: 12, fontWeight: "700" },
  muted: { color: colors.muted, fontSize: 10, lineHeight: 15 },
  checkbox: { width: 23, height: 23, borderWidth: 1, borderColor: colors.gold, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  checkboxActive: { backgroundColor: colors.gold },
  checkText: { color: colors.bg, fontWeight: "800", fontSize: 13 },
  secondaryButton: { backgroundColor: colors.panel2, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 13, alignItems: "center", marginTop: 8 },
  secondaryText: { color: colors.ivory, fontSize: 9, fontWeight: "800", letterSpacing: 1.1 },
  savedDay: { paddingVertical: 11, borderBottomColor: "#292C30", borderBottomWidth: 1, gap: 6 },
  savedDayTitle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  remove: { color: "#CF8D84", fontSize: 8, fontWeight: "700", letterSpacing: 0.8 },
  error: { color: "#E39B91", fontSize: 11, lineHeight: 16 },
  button: { backgroundColor: colors.gold, borderRadius: 9, minHeight: 48, alignItems: "center", justifyContent: "center", padding: 14 },
  buttonBusy: { opacity: 0.7 },
  buttonText: { color: colors.bg, fontSize: 10, fontWeight: "800", letterSpacing: 1.2 },
});
