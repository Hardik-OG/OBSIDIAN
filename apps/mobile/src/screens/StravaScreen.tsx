import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator, Linking, SafeAreaView, ScrollView, StatusBar,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { ApiError, apiRequest } from "../lib/api";

const colors = { bg: "#090A0B", panel: "#17191C", panel2: "#202328", line: "#30343A", gold: "#BFA477", ivory: "#F2F0EA", muted: "#96999F" };

type Connection = { athleteId: string; athleteUsername?: string | null; connectedAt: string; scope: string; expiresAt: string; requiresReconnect?: boolean };
type Activity = {
  id: string;
  stravaActivityId: string;
  name: string;
  sportType?: string | null;
  startDate: string;
  distanceMeters: number;
  movingTimeSeconds: number;
  elapsedTimeSeconds: number;
  averageSpeedMps?: number | null;
  totalElevationGainM?: number | null;
  averageHeartrateBpm?: number | null;
  caloriesKcal?: number | null;
};

type Props = { refreshSignal?: number };

function duration(value: number): string {
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0
    ? `${hours}h ${minutes % 60}m`
    : `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function pace(speed?: number | null): string {
  if (!speed || speed <= 0) return "—";
  const secondsPerKm = 1000 / speed;
  return `${Math.floor(secondsPerKm / 60)}:${String(Math.round(secondsPerKm % 60)).padStart(2, "0")} /km`;
}

export default function StravaScreen({ refreshSignal = 0 }: Props) {
  const [connected, setConnected] = useState(false);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [sharedUrl, setSharedUrl] = useState("");
  const [busy, setBusy] = useState<"connect" | "sync" | "import" | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    const [state, items] = await Promise.all([
      apiRequest<{ connected: boolean; connection: Connection | null }>("/api/v1/strava/status"),
      apiRequest<{ data: Activity[] }>("/api/v1/strava/activities"),
    ]);
    setConnected(state.connected);
    setConnection(state.connection);
    setActivities(items.data);
  }, []);

  useEffect(() => {
    void refresh().catch(() => setError("Could not load Strava status. Check your API connection."));
  }, [refresh, refreshSignal]);

  const connect = async () => {
    setBusy("connect");
    setError("");
    setStatus("");
    try {
      const result = await apiRequest<{ authorizationUrl: string }>("/api/v1/strava/connect-url");
      await Linking.openURL(result.authorizationUrl);
      setStatus("Finish authorization on Strava, then return to OBSIDIAN.");
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not open Strava authorization.");
    } finally {
      setBusy(null);
    }
  };

  const sync = async () => {
    setBusy("sync");
    setError("");
    setStatus("");
    try {
      const result = await apiRequest<{ importedCount: number }>("/api/v1/strava/sync", { method: "POST", body: JSON.stringify({}) });
      await refresh();
      setStatus(`Imported or updated ${result.importedCount} Strava activities.`);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Activity sync failed.");
    } finally {
      setBusy(null);
    }
  };

  const importShared = async () => {
    if (!sharedUrl.trim()) {
      setError("Paste a Strava activity link to import it.");
      return;
    }
    setBusy("import");
    setError("");
    setStatus("");
    try {
      const result = await apiRequest<{ activity: Activity }>("/api/v1/strava/import", {
        method: "POST",
        body: JSON.stringify({ url: sharedUrl.trim() }),
      });
      setSharedUrl("");
      await refresh();
      setStatus(`Imported “${result.activity.name}”.`);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not import that Strava activity.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={colors.bg} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.eyebrow}>RUN · STRAVA INTEGRATION</Text>
        <Text style={styles.title}>Your miles.{"\n"}Your momentum.</Text>
        <Text style={styles.subtitle}>Bring your Strava runs into OBSIDIAN and see your running history alongside your gym training.</Text>

        <View style={styles.connectionCard}>
          <View style={styles.connectionHeader}>
            <View style={styles.connectionMark}><Text style={styles.stravaMark}>S</Text></View>
            <View style={styles.connectionInfo}>
              <Text style={styles.connectionTitle}>Strava</Text>
              <Text style={styles.muted}>{connected ? connection?.requiresReconnect ? "Reconnect required" : `Connected${connection?.athleteUsername ? ` · @${connection.athleteUsername}` : ""}` : "Not connected"}</Text>
            </View>
            <View style={[styles.indicator, connected && styles.indicatorOn]} />
          </View>
          <TouchableOpacity disabled={busy !== null} onPress={() => { void (connected && !connection?.requiresReconnect ? sync() : connect()); }} style={styles.primaryButton}>
            {busy === "connect" || busy === "sync" ? <ActivityIndicator color={colors.bg} /> : <Text style={styles.primaryButtonText}>{connected ? connection?.requiresReconnect ? "RECONNECT STRAVA" : "SYNC STRAVA ACTIVITIES" : "CONNECT STRAVA"}</Text>}
          </TouchableOpacity>
          {connected ? <Text style={styles.footnote}>Activity read access is authorized. Your Strava password is never shared with OBSIDIAN.</Text> : <Text style={styles.footnote}>Connect using Strava's official authorization page. Private activity details require activity read permission.</Text>}
        </View>

        <View style={styles.panel}>
          <Text style={styles.label}>IMPORT A SHARED ACTIVITY</Text>
          <Text style={styles.panelDescription}>In Strava, open a run, tap Share, copy its activity link, then paste it here. OBSIDIAN will fetch the activity using your connected Strava account.</Text>
          <TextInput
            value={sharedUrl}
            onChangeText={setSharedUrl}
            placeholder="https://www.strava.com/activities/..."
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={styles.input}
          />
          <TouchableOpacity disabled={busy !== null || !connected} onPress={() => { void importShared(); }} style={[styles.secondaryButton, (!connected || busy !== null) && styles.disabled]}>
            {busy === "import" ? <ActivityIndicator color={colors.ivory} /> : <Text style={styles.secondaryButtonText}>IMPORT ACTIVITY URL</Text>}
          </TouchableOpacity>
          {!connected ? <Text style={styles.footnote}>Connect Strava first. A shared URL alone cannot reveal private activity metrics.</Text> : null}
        </View>

        {status ? <Text style={styles.successText}>{status}</Text> : null}
        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <View style={styles.sectionTitle}>
          <Text style={styles.sectionHeading}>RUNNING HISTORY</Text>
          <Text style={styles.sectionCount}>{activities.length} ACTIVITIES</Text>
        </View>
        {activities.length ? activities.map((activity) => (
          <View key={activity.id} style={styles.activityCard}>
            <View style={styles.activityHeader}>
              <Text style={styles.activityName}>{activity.name}</Text>
              <Text style={styles.activityType}>{activity.sportType ?? "Activity"}</Text>
            </View>
            <Text style={styles.activityDate}>{new Date(activity.startDate).toLocaleDateString()}</Text>
            <View style={styles.metricsRow}>
              <View style={styles.metric}><Text style={styles.metricValue}>{(activity.distanceMeters / 1000).toFixed(2)}</Text><Text style={styles.metricLabel}>KM</Text></View>
              <View style={styles.metric}><Text style={styles.metricValue}>{pace(activity.averageSpeedMps)}</Text><Text style={styles.metricLabel}>AVG PACE</Text></View>
              <View style={styles.metric}><Text style={styles.metricValue}>{duration(activity.movingTimeSeconds)}</Text><Text style={styles.metricLabel}>MOVING TIME</Text></View>
            </View>
            <Text style={styles.activityExtra}>
              {activity.totalElevationGainM != null ? `${Math.round(activity.totalElevationGainM)} m elevation` : "Elevation unavailable"}
              {activity.averageHeartrateBpm != null ? ` · ${Math.round(activity.averageHeartrateBpm)} bpm avg HR` : ""}
              {activity.caloriesKcal != null ? ` · ${Math.round(activity.caloriesKcal)} kcal` : ""}
            </Text>
          </View>
        )) : <View style={styles.emptyCard}><Text style={styles.emptyTitle}>Your running story starts here.</Text><Text style={styles.muted}>Connect Strava and sync your activities, or import a shared activity link.</Text></View>}
        <Text style={styles.footnote}>OBSIDIAN complements Strava. It does not record GPS runs or replace Strava's training platform.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 22, paddingTop: 22, paddingBottom: 40, gap: 15 },
  eyebrow: { color: colors.gold, fontSize: 9, fontWeight: "800", letterSpacing: 1.5 },
  title: { color: colors.ivory, fontSize: 33, fontWeight: "700", lineHeight: 39 },
  subtitle: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  connectionCard: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 14, padding: 15, gap: 12 },
  connectionHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  connectionMark: { width: 38, height: 38, backgroundColor: "#FC4C02", borderRadius: 10, alignItems: "center", justifyContent: "center" },
  stravaMark: { color: "#FFFFFF", fontWeight: "900", fontSize: 18 },
  connectionInfo: { flex: 1, gap: 3 },
  connectionTitle: { color: colors.ivory, fontWeight: "700", fontSize: 13 },
  muted: { color: colors.muted, fontSize: 10, lineHeight: 15 },
  indicator: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#777777" },
  indicatorOn: { backgroundColor: "#9EB49A" },
  primaryButton: { minHeight: 46, borderRadius: 8, backgroundColor: colors.gold, alignItems: "center", justifyContent: "center", padding: 12 },
  primaryButtonText: { color: colors.bg, fontSize: 9, fontWeight: "900", letterSpacing: 1.1 },
  footnote: { color: "#747981", fontSize: 9, lineHeight: 14 },
  panel: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 14, padding: 15, gap: 10 },
  label: { color: colors.gold, fontSize: 9, fontWeight: "800", letterSpacing: 1.2 },
  panelDescription: { color: colors.muted, fontSize: 10, lineHeight: 16 },
  input: { minHeight: 44, backgroundColor: colors.panel2, borderColor: colors.line, borderWidth: 1, borderRadius: 8, paddingHorizontal: 11, color: colors.ivory, fontSize: 11 },
  secondaryButton: { minHeight: 44, borderRadius: 8, borderColor: colors.line, borderWidth: 1, backgroundColor: colors.panel2, justifyContent: "center", alignItems: "center" },
  secondaryButtonText: { color: colors.ivory, fontSize: 9, fontWeight: "800", letterSpacing: 1 },
  disabled: { opacity: 0.45 },
  successText: { color: "#9EB49A", fontSize: 11, lineHeight: 16 },
  errorText: { color: "#E39B91", fontSize: 11, lineHeight: 16 },
  sectionTitle: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 5 },
  sectionHeading: { color: colors.ivory, fontSize: 10, fontWeight: "800", letterSpacing: 1.2 },
  sectionCount: { color: colors.muted, fontSize: 8, letterSpacing: 1 },
  activityCard: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 13, padding: 14, gap: 7 },
  activityHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  activityName: { color: colors.ivory, fontSize: 13, fontWeight: "700", flex: 1 },
  activityType: { color: colors.gold, fontSize: 8, fontWeight: "800", letterSpacing: 0.8 },
  activityDate: { color: colors.muted, fontSize: 9 },
  metricsRow: { flexDirection: "row", paddingVertical: 8, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.line },
  metric: { flex: 1, gap: 4 },
  metricValue: { color: colors.ivory, fontSize: 15, fontWeight: "700" },
  metricLabel: { color: colors.muted, fontSize: 7, letterSpacing: 0.9 },
  activityExtra: { color: colors.muted, fontSize: 9, lineHeight: 14 },
  emptyCard: { backgroundColor: colors.panel, borderRadius: 13, borderWidth: 1, borderColor: colors.line, padding: 17, gap: 7 },
  emptyTitle: { color: colors.ivory, fontSize: 13, fontWeight: "700" },
});
