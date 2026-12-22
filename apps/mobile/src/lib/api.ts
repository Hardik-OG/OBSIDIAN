import * as SecureStore from "expo-secure-store";
import { ApiError, fetchJson, fetchWithTimeout } from "./http";

export { ApiError } from "./http";

const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/$/, "");

function apiUrl(path: string): string {
  if (!API_BASE_URL) {
    throw new ApiError("OBSIDIAN API is not configured. Set EXPO_PUBLIC_API_URL and rebuild the app.", 503);
  }
  return `${API_BASE_URL}${path}`;
}
const ACCESS_KEY = "obsidian.accessToken";
const REFRESH_KEY = "obsidian.refreshToken";

export type AuthUser = {
  id: string;
  email: string;
  createdAt: string;
  profile?: {
    displayName?: string | null;
    heightCm?: number | null;
    goal?: "HYPERTROPHY" | "STRENGTH" | "FAT_LOSS" | "GENERAL_FITNESS" | string;
    experience?: string | null;
    trainingDays?: number;
    equipment?: string[];
    limitations?: string | null;
    hydrationGoalMl?: number | null;
  } | null;
};

export type TokenPair = {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresIn: number;
};

function requireTokenPair(value: unknown): TokenPair & { refreshExpiresAt?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError("The OBSIDIAN service returned an unexpected authentication response.", 502);
  }
  const result = value as Partial<TokenPair> & { refreshExpiresAt?: unknown };
  if (
    typeof result.accessToken !== "string" || !result.accessToken ||
    typeof result.refreshToken !== "string" || !result.refreshToken ||
    result.tokenType !== "Bearer" ||
    typeof result.expiresIn !== "number" || result.expiresIn <= 0
  ) {
    throw new ApiError("The OBSIDIAN service returned an unexpected authentication response.", 502);
  }
  return {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    tokenType: "Bearer",
    expiresIn: result.expiresIn,
    ...(typeof result.refreshExpiresAt === "string" ? { refreshExpiresAt: result.refreshExpiresAt } : {}),
  };
}

function requireAuthUser(value: unknown): AuthUser {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError("The OBSIDIAN service returned an unexpected authentication response.", 502);
  }
  const user = value as Partial<AuthUser>;
  if (typeof user.id !== "string" || !user.id || typeof user.email !== "string" || !user.email) {
    throw new ApiError("The OBSIDIAN service returned an unexpected authentication response.", 502);
  }
  return user as AuthUser;
}

export async function saveTokenPair(tokens: TokenPair): Promise<void> {
  await SecureStore.setItemAsync(ACCESS_KEY, tokens.accessToken);
  await SecureStore.setItemAsync(REFRESH_KEY, tokens.refreshToken);
}

export async function clearTokens(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_KEY),
    SecureStore.deleteItemAsync(REFRESH_KEY),
  ]);
}

let refreshInFlight: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
    if (!refreshToken) return null;

    let result: unknown;
    try {
      result = await fetchJson<TokenPair & { refreshExpiresAt: string }>(apiUrl("/api/v1/auth/refresh"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
    } catch (cause) {
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) await clearTokens();
      // A temporary network failure must not destroy a valid stored session.
      return null;
    }

    try {
      const tokens = requireTokenPair(result);
      await saveTokenPair(tokens);
      return tokens.accessToken;
    } catch {
      return null;
    }
  })().finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

export async function restoreSession(): Promise<AuthUser | null> {
  let accessToken = await SecureStore.getItemAsync(ACCESS_KEY);
  if (!accessToken) accessToken = await refreshAccessToken();
  if (!accessToken) return null;

  try {
    const result = await fetchJson<{ user: AuthUser }>(apiUrl("/api/v1/auth/me"), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return requireAuthUser(result.user);
  } catch (cause) {
    if (!(cause instanceof ApiError) || cause.status !== 401) return null;
    accessToken = await refreshAccessToken();
    if (!accessToken) return null;
    try {
      const retry = await fetchJson<{ user: AuthUser }>(apiUrl("/api/v1/auth/me"), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      return requireAuthUser(retry.user);
    } catch {
      return null;
    }
  }
}

export async function signIn(email: string, password: string): Promise<AuthUser> {
  const response = await fetchJson<unknown>(apiUrl("/api/v1/auth/login"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const tokens = requireTokenPair(response);
  const user = requireAuthUser((response as { user?: unknown }).user);
  await saveTokenPair(tokens);
  return user;
}

export async function registerAccount(
  email: string,
  password: string,
  displayName: string,
  goal: string,
): Promise<AuthUser> {
  const response = await fetchJson<unknown>(apiUrl("/api/v1/auth/register"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password,
      ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
      goal,
    }),
  });
  const tokens = requireTokenPair(response);
  const user = requireAuthUser((response as { user?: unknown }).user);
  await saveTokenPair(tokens);
  return user;
}


export async function signInWithProvider(
  provider: "google" | "apple",
  identityToken: string,
): Promise<AuthUser> {
  const response = await fetchJson<unknown>(apiUrl(`/api/v1/auth/${provider}`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identityToken }),
  });
  const tokens = requireTokenPair(response);
  const user = requireAuthUser((response as { user?: unknown }).user);
  await saveTokenPair(tokens);
  return user;
}

export async function signOut(): Promise<void> {
  const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
  if (refreshToken) {
    try {
      await fetchWithTimeout(apiUrl("/api/v1/auth/logout"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // Always clear local credentials, even when the API is offline.
    }
  }
  await clearTokens();
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  let accessToken = await SecureStore.getItemAsync(ACCESS_KEY);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

  try {
    return await fetchJson<T>(apiUrl(path), { ...init, headers });
  } catch (cause) {
    if (!(cause instanceof ApiError) || cause.status !== 401) throw cause;
    accessToken = await refreshAccessToken();
    if (!accessToken) throw cause;
    headers.set("Authorization", `Bearer ${accessToken}`);
    return fetchJson<T>(apiUrl(path), { ...init, headers });
  }
}

export async function apiUpload<T>(path: string, body: FormData): Promise<T> {
  const headers = new Headers();
  let accessToken = await SecureStore.getItemAsync(ACCESS_KEY);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

  try {
    return await fetchJson<T>(apiUrl(path), { method: "POST", headers, body });
  } catch (cause) {
    if (!(cause instanceof ApiError) || cause.status !== 401) throw cause;
    accessToken = await refreshAccessToken();
    if (!accessToken) throw cause;
    headers.set("Authorization", `Bearer ${accessToken}`);
    return fetchJson<T>(apiUrl(path), { method: "POST", headers, body });
  }
}

export function apiBaseUrl(): string {
  return API_BASE_URL;
}
