import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator, Image, KeyboardAvoidingView, Platform, ScrollView,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Polyline } from "react-native-svg";
import { ApiError, apiUpload } from "../lib/api";

const colors = { bg: "#090A0B", panel: "#17191C", panel2: "#202328", line: "#30343A", gold: "#BFA477", ivory: "#F2F0EA", muted: "#96999F", green: "#9EB49A" };

export type SharedActivityFile = { uri: string; fileName: string; mimeType: string; size: number | null };
export type SharedActivity = { text: string; track: SharedActivityFile | null; image: SharedActivityFile | null; error?: string };

type RoutePoint = { latitude: number; longitude: number; elevationM?: number; timestamp?: string };
type Preview = {
  source: "STRAVA_SHARE" | "ACTIVITY_FILE";
  sourceUrl: string | null;
  name: string | null;
  sportType: string | null;
  startDate: string | null;
  distanceMeters: number | null;
  movingTimeSeconds: number | null;
  elapsedTimeSeconds: number | null;
  averageSpeedMps: number | null;
  totalElevationGainM: number | null;
  averageHeartrateBpm: number | null;
  maxHeartrateBpm: number | null;
  routePoints: RoutePoint[] | null;
  hasImage: boolean;
  needsExportedFile: boolean;
  duplicate: boolean;
};

type Props = { shared: SharedActivity; onCancel: () => void; onImported: (duplicate: boolean) => void };

function formDataFor(shared: SharedActivity, metadata?: { name: string; sportType: string; startDate: string }): FormData {
  const form = new FormData();
  if (shared.text) form.append("sharedText", shared.text);
  if (shared.track) form.append("track", { uri: shared.track.uri, name: shared.track.fileName, type: shared.track.mimeType || "application/octet-stream" } as unknown as Blob);
  if (shared.image) form.append("image", { uri: shared.image.uri, name: shared.image.fileName, type: shared.image.mimeType } as unknown as Blob);
  if (metadata?.name.trim()) form.append("name", metadata.name.trim());
  if (metadata?.sportType.trim()) form.append("sportType", metadata.sportType.trim());
  if (metadata?.startDate.trim()) {
    const date = new Date(`${metadata.startDate.trim()}Z`);
    if (!Number.isFinite(date.getTime())) throw new Error("Enter a valid date and time in UTC.");
    form.append("startDate", date.toISOString());
  }
  return form;
}

function formatDistance(meters: number | null): string {
  return meters === null ? "Not available" : `${(meters / 1000).toFixed(2)} km`;
}
function formatDuration(seconds: number | null): string {
  if (seconds === null) return "Not available";
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m ${String(remainder).padStart(2, "0")}s`;
}
function formatPace(speed: number | null): string {
  if (speed === null || speed <= 0) return "Not available";
  const seconds = Math.round(1000 / speed);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} /km`;
}

function RoutePreview({ points }: { points: RoutePoint[] }) {
  const line = useMemo(() => {
    const latitudes = points.map((point) => point.latitude);
    const longitudes = points.map((point) => point.longitude);
    const minLat = Math.min(...latitudes), maxLat = Math.max(...latitudes);
    const minLon = Math.min(...longitudes), maxLon = Math.max(...longitudes);
    const width = Math.max(maxLon - minLon, 0.000001), height = Math.max(maxLat - minLat, 0.000001);
    return points.map((point) => `${10 + ((point.longitude - minLon) / width) * 180},${110 - ((point.latitude - minLat) / height) * 100}`).join(" ");
  }, [points]);
  return <View style={styles.routeFrame}><Svg width="100%" height="120" viewBox="0 0 200 120"><Polyline points={line} fill="none" stroke={colors.gold} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" /></Svg></View>;
}

export default function ActivityImportScreen({ shared, onCancel, onImported }: Props) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [name, setName] = useState("");
  const [sportType, setSportType] = useState("");
  const [startDate, setStartDate] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(shared.error ?? "");

  useEffect(() => {
    let active = true;
    if (shared.error) { setLoading(false); return; }
    apiUpload<{ preview: Preview }>("/api/v1/activity-imports/preview", formDataFor(shared))
      .then((result) => {
        if (!active) return;
        setPreview(result.preview);
        setName(result.preview.name ?? "");
        setSportType(result.preview.sportType ?? "");
        setStartDate(result.preview.startDate ? result.preview.startDate.slice(0, 19) : "");
      })
      .catch((cause) => { if (active) setError(cause instanceof ApiError ? cause.message : "The activity preview could not be loaded."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [shared]);

  const confirm = async () => {
    if (saving || !preview) return;
    setSaving(true);
    setError("");
    try {
      const result = await apiUpload<{ duplicate: boolean }>("/api/v1/activity-imports", formDataFor(shared, { name, sportType, startDate }));
      onImported(result.duplicate);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The activity could not be saved. Your shared file is still available; retry when connected.");
    } finally {
      setSaving(false);
    }
  };

  return <SafeAreaView style={styles.safe}>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.eyebrow}>RUNNING · ACTIVITY IMPORT</Text>
        <Text style={styles.title}>Review your activity.</Text>
        <Text style={styles.subtitle}>OBSIDIAN will keep this in your private activity history and sync it across your devices.</Text>
        {loading ? <View style={styles.loading}><ActivityIndicator color={colors.gold} /><Text style={styles.muted}>Reading the shared activity…</Text></View> : null}
        {!loading && preview ? <>
          <View style={styles.card}>
            <View style={styles.badgeRow}><Text style={styles.badge}>{preview.source === "ACTIVITY_FILE" ? "ACTIVITY FILE" : "STRAVA SHARE"}</Text>{preview.duplicate ? <Text style={styles.duplicate}>ALREADY IMPORTED</Text> : null}</View>
            {preview.needsExportedFile ? <Text style={styles.note}>The shared link is saved, but detailed activity data is private to Strava. Share an exported GPX, TCX, or FIT file to include metrics and route data.</Text> : null}
            <View style={styles.metrics}>
              <Metric label="DISTANCE" value={formatDistance(preview.distanceMeters)} />
              <Metric label="DURATION" value={formatDuration(preview.movingTimeSeconds ?? preview.elapsedTimeSeconds)} />
              <Metric label="AVG PACE" value={formatPace(preview.averageSpeedMps)} />
              <Metric label="ELEVATION" value={preview.totalElevationGainM === null ? "Not available" : `${Math.round(preview.totalElevationGainM)} m`} />
            </View>
            {preview.routePoints?.length ? <><Text style={styles.section}>ROUTE PREVIEW</Text><RoutePreview points={preview.routePoints} /></> : null}
            {shared.image ? <><Text style={styles.section}>SHARED IMAGE</Text><Image source={{ uri: shared.image.uri }} resizeMode="cover" style={styles.image} /></> : null}
            {preview.averageHeartrateBpm !== null ? <Text style={styles.note}>Average heart rate {Math.round(preview.averageHeartrateBpm)} bpm{preview.maxHeartrateBpm === null ? "" : ` · max ${Math.round(preview.maxHeartrateBpm)} bpm`}</Text> : null}
          </View>
          <View style={styles.card}>
            <Text style={styles.section}>EDIT ACTIVITY DETAILS</Text>
            <Text style={styles.fieldLabel}>Name</Text><TextInput value={name} onChangeText={setName} maxLength={120} placeholder="Activity" placeholderTextColor={colors.muted} style={styles.input} />
            <Text style={styles.fieldLabel}>Activity type</Text><TextInput value={sportType} onChangeText={setSportType} maxLength={60} placeholder="Run, ride, walk…" placeholderTextColor={colors.muted} style={styles.input} />
            <Text style={styles.fieldLabel}>Date and time · UTC</Text><TextInput value={startDate} onChangeText={setStartDate} placeholder="YYYY-MM-DDTHH:mm:ss" placeholderTextColor={colors.muted} autoCapitalize="none" style={styles.input} />
          </View>
        </> : null}
        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        <TouchableOpacity disabled={loading || saving || !preview} onPress={() => { void confirm(); }} style={[styles.primary, (loading || saving || !preview) && styles.disabled]}>
          {saving ? <ActivityIndicator color={colors.bg} /> : <Text style={styles.primaryText}>{preview?.duplicate ? "UPDATE IMPORTED ACTIVITY" : "CONFIRM IMPORT"}</Text>}
        </TouchableOpacity>
        <TouchableOpacity disabled={saving} onPress={onCancel} style={styles.secondary}><Text style={styles.secondaryText}>CANCEL</Text></TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <View style={styles.metric}><Text style={styles.metricLabel}>{label}</Text><Text style={styles.metricValue}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg }, flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 34, gap: 13 },
  eyebrow: { color: colors.gold, fontSize: 9, fontWeight: "800", letterSpacing: 1.6 },
  title: { color: colors.ivory, fontSize: 29, fontWeight: "700" },
  subtitle: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  card: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 14, padding: 15, gap: 10 },
  badgeRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  badge: { color: colors.gold, fontSize: 8, fontWeight: "800", letterSpacing: 1.2 },
  duplicate: { color: colors.green, fontSize: 8, fontWeight: "800", letterSpacing: 1 },
  note: { color: colors.muted, fontSize: 10, lineHeight: 16 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
  metric: { width: "47%", flexGrow: 1, backgroundColor: colors.panel2, borderRadius: 8, padding: 11, gap: 5 },
  metricLabel: { color: colors.muted, fontSize: 8, letterSpacing: 1 },
  metricValue: { color: colors.ivory, fontSize: 14, fontWeight: "700" },
  section: { color: colors.gold, fontSize: 9, fontWeight: "800", letterSpacing: 1.1, marginTop: 3 },
  routeFrame: { borderRadius: 9, overflow: "hidden", backgroundColor: "#101215", borderWidth: 1, borderColor: colors.line, padding: 4 },
  image: { width: "100%", height: 190, borderRadius: 8, backgroundColor: colors.panel2 },
  fieldLabel: { color: colors.muted, fontSize: 9, marginTop: 4 },
  input: { minHeight: 43, borderRadius: 8, borderColor: colors.line, borderWidth: 1, color: colors.ivory, backgroundColor: colors.panel2, paddingHorizontal: 11, fontSize: 12 },
  loading: { minHeight: 170, alignItems: "center", justifyContent: "center", gap: 12 },
  muted: { color: colors.muted, fontSize: 11 },
  error: { color: "#E39B91", fontSize: 11, lineHeight: 16 },
  primary: { minHeight: 47, backgroundColor: colors.gold, borderRadius: 9, alignItems: "center", justifyContent: "center", padding: 12 },
  primaryText: { color: colors.bg, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  secondary: { minHeight: 45, borderColor: colors.line, borderWidth: 1, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  secondaryText: { color: colors.ivory, fontSize: 9, fontWeight: "800", letterSpacing: 1 },
  disabled: { opacity: 0.55 },
});
