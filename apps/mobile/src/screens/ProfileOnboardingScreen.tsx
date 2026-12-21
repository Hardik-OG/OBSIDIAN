import React, { useMemo, useState } from "react";
import {
  ActivityIndicator, Image, ScrollView, StatusBar, StyleSheet,
  Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError, type AuthUser, apiRequest } from "../lib/api";

const colors = { bg: "#090A0B", panel: "#17191C", panel2: "#202328", line: "#30343A", gold: "#BFA477", ivory: "#F2F0EA", muted: "#96999F" };
const goals = [
  ["HYPERTROPHY", "Muscle building"],
  ["STRENGTH", "Strength"],
  ["FAT_LOSS", "Fat loss"],
  ["GENERAL_FITNESS", "General fitness"],
] as const;
const experiences = ["Beginner", "Intermediate", "Advanced"];
const equipmentOptions = ["Bodyweight", "Dumbbells", "Barbell", "Cable", "Machines", "Resistance bands"];

type Props = { user: AuthUser; onComplete: (user: AuthUser) => void; onCancel?: () => void };

export default function ProfileOnboardingScreen({ user, onComplete, onCancel }: Props) {
  const [name, setName] = useState(user.profile?.displayName ?? "");
  const [height, setHeight] = useState(user.profile?.heightCm ? String(user.profile.heightCm) : "");
  const [goal, setGoal] = useState<string>(user.profile?.goal ?? "GENERAL_FITNESS");
  const [experience, setExperience] = useState(user.profile?.experience ?? "Beginner");
  const [trainingDays, setTrainingDays] = useState(user.profile?.trainingDays ?? 4);
  const [equipment, setEquipment] = useState<string[]>(user.profile?.equipment ?? ["Dumbbells", "Machines"]);
  const [limitations, setLimitations] = useState(user.profile?.limitations ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const selectedGoal = useMemo(() => goals.find(([value]) => value === goal)?.[1] ?? "General fitness", [goal]);

  const toggleEquipment = (value: string) => {
    setEquipment((current) => current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value]);
  };

  const save = async () => {
    setError("");
    const heightCm = Number.parseFloat(height);
    if (!Number.isFinite(heightCm) || heightCm < 100 || heightCm > 230) {
      setError("Enter a height between 100 and 230 cm.");
      return;
    }
    if (!equipment.length) {
      setError("Select at least one equipment option.");
      return;
    }

    setBusy(true);
    try {
      const result = await apiRequest<{ profile: NonNullable<AuthUser["profile"]> }>("/api/v1/profile", {
        method: "PUT",
        body: JSON.stringify({
          displayName: name.trim() || undefined,
          heightCm,
          goal,
          experience,
          trainingDays,
          equipment,
          limitations: limitations.trim() || null,
        }),
      });
      onComplete({ ...user, profile: result.profile });
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not save your profile. Check the API connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={colors.bg} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.brandRow}>
          <Image source={require("../../assets/branding/obsidian-master.png")} accessibilityLabel="OBSIDIAN" resizeMode="contain" style={styles.brandImage} />
        </View>
        <Text style={styles.eyebrow}>01 / YOUR BASELINE</Text>
        <Text style={styles.title}>Let's set you up.</Text>
        <Text style={styles.subtitle}>Your training plan should fit your body, goals, equipment and experience. You can change these details any time.</Text>

        <View style={styles.panel}>
          <Text style={styles.label}>YOUR NAME</Text>
          <TextInput value={name} onChangeText={setName} placeholder="What should we call you?" placeholderTextColor={colors.muted} style={styles.input} />
          <Text style={styles.label}>HEIGHT · CM</Text>
          <TextInput value={height} onChangeText={setHeight} keyboardType="decimal-pad" placeholder="e.g. 175" placeholderTextColor={colors.muted} style={styles.input} />
        </View>

        <View style={styles.panel}>
          <Text style={styles.label}>PRIMARY FITNESS GOAL</Text>
          {goals.map(([value, label]) => <TouchableOpacity key={value} onPress={() => setGoal(value)} style={[styles.option, goal === value && styles.optionActive]}>
            <Text style={[styles.optionText, goal === value && styles.gold]}>{label}</Text>
            <Text style={styles.optionState}>{goal === value ? "SELECTED" : ""}</Text>
          </TouchableOpacity>)}
          <Text style={styles.hint}>Selected: {selectedGoal}</Text>
        </View>

        <View style={styles.panel}>
          <Text style={styles.label}>TRAINING EXPERIENCE</Text>
          <View style={styles.row}>
            {experiences.map((value) => <TouchableOpacity key={value} onPress={() => setExperience(value)} style={[styles.chip, experience === value && styles.chipActive]}>
              <Text style={[styles.chipText, experience === value && styles.darkText]}>{value.toUpperCase()}</Text>
            </TouchableOpacity>)}
          </View>
          <Text style={styles.label}>DAYS AVAILABLE PER WEEK</Text>
          <View style={styles.row}>
            {[2, 3, 4, 5, 6, 7].map((value) => <TouchableOpacity key={value} onPress={() => setTrainingDays(value)} style={[styles.dayChip, trainingDays === value && styles.chipActive]}>
              <Text style={[styles.chipText, trainingDays === value && styles.darkText]}>{value}</Text>
            </TouchableOpacity>)}
          </View>
        </View>

        <View style={styles.panel}>
          <Text style={styles.label}>AVAILABLE EQUIPMENT</Text>
          <View style={styles.wrap}>
            {equipmentOptions.map((value) => <TouchableOpacity key={value} onPress={() => toggleEquipment(value)} style={[styles.chip, equipment.includes(value) && styles.chipActive]}>
              <Text style={[styles.chipText, equipment.includes(value) && styles.darkText]}>{value.toUpperCase()}</Text>
            </TouchableOpacity>)}
          </View>
          <Text style={styles.label}>INJURIES, LIMITATIONS OR MOVEMENTS TO AVOID · OPTIONAL</Text>
          <TextInput
            value={limitations}
            onChangeText={setLimitations}
            placeholder="Share anything that should shape your plan"
            placeholderTextColor={colors.muted}
            style={[styles.input, styles.multiline]}
            multiline
            textAlignVertical="top"
          />
        </View>

        {error ? <Text style={styles.error}>{error}</Text> : null}
        {onCancel ? <TouchableOpacity disabled={busy} onPress={onCancel} style={[styles.cancelButton, busy && styles.disabled]}><Text style={styles.cancelText}>CANCEL</Text></TouchableOpacity> : null}
        <TouchableOpacity disabled={busy} onPress={() => { void save(); }} style={[styles.button, busy && styles.disabled]}>
          {busy ? <ActivityIndicator color={colors.bg} /> : <Text style={styles.buttonText}>{onCancel ? "SAVE PROFILE  →" : "SAVE PROFILE & CONTINUE  →"}</Text>}
        </TouchableOpacity>
        <Text style={styles.footnote}>Your profile is private to your account. Training suggestions are guidance, not a substitute for professional advice or qualified coaching.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 22, paddingTop: 28, paddingBottom: 44, gap: 16 },
  brandRow: { flexDirection: "row", alignItems: "center", marginBottom: 14 },
  brandImage: { width: 118, height: 118, marginLeft: -10 },
  eyebrow: { color: colors.gold, fontSize: 9, fontWeight: "800", letterSpacing: 1.6 },
  title: { color: colors.ivory, fontSize: 32, fontWeight: "700" },
  subtitle: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  panel: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 13, padding: 14, gap: 10 },
  label: { color: colors.gold, fontSize: 9, fontWeight: "800", letterSpacing: 1.1, marginTop: 3 },
  input: { backgroundColor: colors.panel2, borderWidth: 1, borderColor: colors.line, borderRadius: 8, minHeight: 44, paddingHorizontal: 12, color: colors.ivory, fontSize: 13 },
  multiline: { minHeight: 84, paddingTop: 12 },
  option: { backgroundColor: colors.panel2, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 11, flexDirection: "row", justifyContent: "space-between" },
  optionActive: { borderColor: colors.gold },
  optionText: { color: colors.ivory, fontSize: 12 },
  optionState: { color: colors.gold, fontSize: 8, letterSpacing: 0.8 },
  hint: { color: colors.muted, fontSize: 9 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { backgroundColor: colors.panel2, borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 10 },
  dayChip: { backgroundColor: colors.panel2, borderWidth: 1, borderColor: colors.line, borderRadius: 8, minWidth: 38, alignItems: "center", paddingVertical: 10 },
  chipActive: { backgroundColor: colors.gold, borderColor: colors.gold },
  chipText: { color: colors.muted, fontSize: 8, fontWeight: "800", letterSpacing: 0.6 },
  darkText: { color: colors.bg },
  gold: { color: colors.gold },
  error: { color: "#E39B91", fontSize: 11, lineHeight: 16 },
  button: { backgroundColor: colors.gold, borderRadius: 9, minHeight: 48, alignItems: "center", justifyContent: "center", padding: 14 },
  disabled: { opacity: 0.65 },
  cancelButton: { minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 9, borderWidth: 1, borderColor: colors.line },
  cancelText: { color: colors.muted, fontSize: 10, fontWeight: "700", letterSpacing: 1 },
  buttonText: { color: colors.bg, fontSize: 10, fontWeight: "800", letterSpacing: 1.1 },
  footnote: { color: "#73777D", fontSize: 9, lineHeight: 15, textAlign: "center" },
});
