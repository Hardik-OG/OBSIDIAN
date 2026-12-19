import React, { useState } from "react";
import { ActivityIndicator, Text, TouchableOpacity, StyleSheet } from "react-native";
import * as Google from "expo-auth-session/providers/google";
import * as WebBrowser from "expo-web-browser";

WebBrowser.maybeCompleteAuthSession();

type Props = {
  iosClientId?: string;
  androidClientId?: string;
  webClientId?: string;
  onIdentityToken: (token: string) => Promise<void>;
  onError: (message: string) => void;
};

export default function GoogleSignInButton({
  iosClientId,
  androidClientId,
  webClientId,
  onIdentityToken,
  onError,
}: Props) {
  const [request, , promptAsync] = Google.useIdTokenAuthRequest({
    iosClientId,
    androidClientId,
    webClientId,
    scopes: ["openid", "profile", "email"],
  });
  const [busy, setBusy] = useState(false);

  const start = async () => {
    if (!request || busy) return;
    setBusy(true);
    try {
      const result = await promptAsync();
      if (result.type === "cancel" || result.type === "dismiss") return;
      if (result.type !== "success") {
        onError("Google sign-in did not complete. Please try again.");
        return;
      }
      const identityToken = result.params.id_token;
      if (!identityToken) {
        onError("Google did not return an ID token. Check the OAuth client configuration.");
        return;
      }
      await onIdentityToken(identityToken);
    } catch {
      onError("Google sign-in failed. Check the client IDs and app redirect configuration.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      disabled={!request || busy}
      onPress={() => { void start(); }}
      style={[styles.button, (!request || busy) && styles.disabled]}
    >
      {busy ? <ActivityIndicator color="#F2F0EA" /> : (
        <>
          <Text style={styles.googleG}>G</Text>
          <Text style={styles.label}>CONTINUE WITH GOOGLE</Text>
        </>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: "#44474D",
    backgroundColor: "#17191C",
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 12,
  },
  disabled: { opacity: 0.55 },
  googleG: { color: "#F2F0EA", fontSize: 17, fontWeight: "800" },
  label: { color: "#F2F0EA", fontSize: 10, fontWeight: "800", letterSpacing: 1.1 },
});
