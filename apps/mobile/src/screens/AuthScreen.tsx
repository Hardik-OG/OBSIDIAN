import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, SafeAreaView, ScrollView,
  StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import * as AppleAuthentication from "expo-apple-authentication";
import GoogleSignInButton from "../components/GoogleSignInButton";
import { ApiError, type AuthUser, registerAccount, signIn, signInWithProvider } from "../lib/api";
import { createSubmissionGate, runWithSubmissionState } from "../lib/submission-gate";

const colors = {
  bg: "#090A0B", panel: "#17191C", line: "#30343A",
  gold: "#BFA477", ivory: "#F2F0EA", muted: "#96999F",
};

type Props = { onAuthenticated: (user: AuthUser) => void };

export default function AuthScreen({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("GENERAL_FITNESS");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [socialBusy, setSocialBusy] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const submitGate = useRef(createSubmissionGate()).current;

  const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
  const googleAndroidClientId = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID;
  const googleWebClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  const activeGoogleClientId = Platform.OS === "ios"
    ? googleIosClientId
    : Platform.OS === "android"
      ? googleAndroidClientId
      : googleWebClientId;

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    let mounted = true;
    AppleAuthentication.isAvailableAsync()
      .then((available) => { if (mounted) setAppleAvailable(available); })
      .catch(() => { if (mounted) setAppleAvailable(false); });
    return () => { mounted = false; };
  }, []);

  const completeSocialSignIn = async (provider: "google" | "apple", identityToken: string) => {
    const user = await signInWithProvider(provider, identityToken);
    onAuthenticated(user);
  };

  const signInWithApple = async () => {
    if (socialBusy) return;
    setError("");
    setSocialBusy(true);
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        ],
      });
      if (!credential.identityToken) {
        throw new Error("Apple did not return an identity token. Please try again.");
      }
      await completeSocialSignIn("apple", credential.identityToken);
    } catch (cause) {
      if (cause instanceof Error && cause.message === "ERR_REQUEST_CANCELED") return;
      setError(cause instanceof Error ? cause.message : "Apple sign-in failed. Check the Apple capability configuration.");
    } finally {
      setSocialBusy(false);
    }
  };

  const submit = async () => submitGate(async () => {
    setError("");
    if (!email.trim() || !password) {
      setError("Enter your email and password to continue.");
      return;
    }
    if (mode === "register" && password.length < 10) {
      setError("Use a password with at least 10 characters.");
      return;
    }
    await runWithSubmissionState(setBusy, async () => {
      try {
        const user = mode === "register"
          ? await registerAccount(email.trim(), password, name.trim(), goal)
          : await signIn(email.trim(), password);
        setPassword("");
        onAuthenticated(user);
      } catch (cause) {
        setError(cause instanceof ApiError
          ? cause.message
          : "Could not reach OBSIDIAN. Check the API URL and connection.");
      }
    });
  });

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={colors.bg} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.brandRow}>
            <View style={styles.mark}><Text style={styles.markText}>◇</Text></View>
            <View>
              <Text style={styles.brand}>OBSIDIAN</Text>
              <Text style={styles.brandSub}>PERSONAL PERFORMANCE SYSTEM</Text>
            </View>
          </View>
          <View style={styles.intro}>
            <Text style={styles.eyebrow}>YOUR TRAINING. YOUR PROGRESS.</Text>
            <Text style={styles.title}>{mode === "login" ? "Welcome back." : "Build your baseline."}</Text>
            <Text style={styles.subtitle}>Train with intention. Track every session. Progress with purpose.</Text>
          </View>

          {mode === "register" ? <View style={styles.field}>
            <Text style={styles.label}>YOUR NAME</Text>
            <TextInput value={name} onChangeText={setName} placeholder="Name" placeholderTextColor={colors.muted} style={styles.input} autoCapitalize="words" />
          </View> : null}
          <View style={styles.field}>
            <Text style={styles.label}>EMAIL ADDRESS</Text>
            <TextInput value={email} onChangeText={setEmail} placeholder="you@example.com" placeholderTextColor={colors.muted} style={styles.input} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>PASSWORD</Text>
            <TextInput value={password} onChangeText={setPassword} placeholder={mode === "register" ? "At least 10 characters" : "Your password"} placeholderTextColor={colors.muted} style={styles.input} secureTextEntry autoCapitalize="none" />
          </View>

          {mode === "register" ? <View style={styles.field}>
            <Text style={styles.label}>PRIMARY GOAL</Text>
            {[
              ["GENERAL_FITNESS", "General fitness"],
              ["HYPERTROPHY", "Muscle building"],
              ["STRENGTH", "Strength"],
              ["FAT_LOSS", "Fat loss"],
            ].map(([value, label]) => <TouchableOpacity key={value} onPress={() => setGoal(value)} style={[styles.goal, goal === value && styles.goalActive]}>
              <Text style={[styles.goalText, goal === value && styles.gold]}>{label}</Text>
              <Text style={styles.goalState}>{goal === value ? "SELECTED" : ""}</Text>
            </TouchableOpacity>)}
          </View> : null}

          {error ? <Text style={styles.error}>{error}</Text> : null}
          <TouchableOpacity disabled={busy} onPress={() => { void submit(); }} style={[styles.button, busy && styles.buttonBusy]}>
            {busy ? <ActivityIndicator color={colors.bg} /> : <Text style={styles.buttonText}>{mode === "login" ? "SIGN IN  →" : "CREATE ACCOUNT  →"}</Text>}
          </TouchableOpacity>
          <View style={styles.socialDivider}><View style={styles.socialLine} /><Text style={styles.socialDividerText}>OR CONTINUE WITH</Text><View style={styles.socialLine} /></View>
          {activeGoogleClientId ? (
            <GoogleSignInButton
              iosClientId={googleIosClientId}
              androidClientId={googleAndroidClientId}
              webClientId={googleWebClientId}
              onIdentityToken={(token) => completeSocialSignIn("google", token)}
              onError={setError}
            />
          ) : (
            <Text style={styles.note}>Google sign-in needs the {Platform.OS === "ios" ? "iOS" : Platform.OS === "android" ? "Android" : "web"} OAuth client ID in the mobile build environment.</Text>
          )}
          {Platform.OS === "ios" && appleAvailable ? (
            <View style={styles.appleButtonWrap}>
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                cornerRadius={9}
                style={styles.appleButton}
                onPress={() => { void signInWithApple(); }}
              />
              {socialBusy ? <View style={styles.appleBusy}><ActivityIndicator color={colors.gold} /></View> : null}
            </View>
          ) : Platform.OS === "ios" ? (
            <Text style={styles.note}>Sign in with Apple is not available on this device or build yet.</Text>
          ) : (
            <Text style={styles.note}>Sign in with Apple is currently enabled in the native iOS app. Android users can use email or Google.</Text>
          )}
          <TouchableOpacity style={styles.switch} onPress={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>
            <Text style={styles.switchText}>{mode === "login" ? "New to OBSIDIAN? " : "Already have an account? "}<Text style={styles.gold}>{mode === "login" ? "Create account" : "Sign in"}</Text></Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { flexGrow: 1, padding: 24, paddingTop: 34, paddingBottom: 44, justifyContent: "center", gap: 17 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  mark: { width: 38, height: 38, borderWidth: 1, borderColor: colors.gold, alignItems: "center", justifyContent: "center", transform: [{ rotate: "45deg" }] },
  markText: { color: colors.gold, fontSize: 25, transform: [{ rotate: "-45deg" }] },
  brand: { color: colors.ivory, fontSize: 16, fontWeight: "800", letterSpacing: 3 },
  brandSub: { color: colors.muted, fontSize: 7, letterSpacing: 1.3, marginTop: 4 },
  intro: { gap: 9, marginTop: 24, marginBottom: 8 },
  eyebrow: { color: colors.gold, fontSize: 9, fontWeight: "700", letterSpacing: 1.8 },
  title: { color: colors.ivory, fontSize: 34, lineHeight: 40, fontWeight: "700" },
  subtitle: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  field: { gap: 8 },
  label: { color: colors.gold, fontSize: 9, fontWeight: "700", letterSpacing: 1.5 },
  input: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 10, minHeight: 50, color: colors.ivory, paddingHorizontal: 14, fontSize: 14 },
  goal: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 12, flexDirection: "row", justifyContent: "space-between" },
  goalActive: { borderColor: colors.gold },
  goalText: { color: colors.ivory, fontSize: 12 },
  goalState: { color: colors.gold, fontSize: 8, letterSpacing: 1 },
  error: { color: "#E39B91", fontSize: 12, lineHeight: 17 },
  button: { backgroundColor: colors.gold, borderRadius: 9, minHeight: 48, paddingVertical: 14, alignItems: "center", justifyContent: "center", marginTop: 4 },
  buttonBusy: { opacity: 0.7 },
  buttonText: { color: "#111210", fontSize: 11, fontWeight: "800", letterSpacing: 1.3 },
  switch: { alignItems: "center", paddingVertical: 7 },
  switchText: { color: colors.muted, fontSize: 12 },
  gold: { color: colors.gold },
  note: { color: "#73777D", fontSize: 10, lineHeight: 16, textAlign: "center", marginTop: 5 },
  socialDivider: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 4 },
  socialLine: { flex: 1, height: 1, backgroundColor: colors.line },
  socialDividerText: { color: colors.muted, fontSize: 8, letterSpacing: 1.1, fontWeight: "700" },
  appleButtonWrap: { position: "relative" },
  appleButton: { height: 48, width: "100%" },
  appleBusy: { ...StyleSheet.absoluteFillObject, backgroundColor: "#090A0B55", alignItems: "center", justifyContent: "center", borderRadius: 9 },
});
