import * as SecureStore from "expo-secure-store";

const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");
const ACCESS_KEY = "obsidian.accessToken";
const REFRESH_KEY = "obsidian.refreshToken";

export type AuthUser = {
  id: string;
  email: string;
  createdAt: string;
  profile?: {
    displayName?: string | null;
    goal?: string;
  } | null;
};

export type TokenPair = {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresIn: number;
};

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof payload?.error === "string" ? payload.error : "Request failed";
    throw new ApiError(message, response.status);
  }
  return payload as T;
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

    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // A temporary network failure must not destroy a valid stored session.
      return null;
    }

    if (response.status === 401 || response.status === 403) {
      await clearTokens();
      return null;
    }
    if (!response.ok) return null;

    try {
      const result = await parseResponse<TokenPair & { refreshExpiresAt: string }>(response);
      await saveTokenPair(result);
      return result.accessToken;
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
    const response = await fetch(`${API_BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 401) {
      accessToken = await refreshAccessToken();
      if (!accessToken) return null;
      const retry = await fetch(`${API_BASE_URL}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const result = await parseResponse<{ user: AuthUser }>(retry);
      return result.user;
    }
    const result = await parseResponse<{ user: AuthUser }>(response);
    return result.user;
  } catch {
    return null;
  }
}

export async function signIn(email: string, password: string): Promise<AuthUser> {
  const response = await fetch(`${API_BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const result = await parseResponse<{ user: AuthUser } & TokenPair>(response);
  await saveTokenPair(result);
  return result.user;
}

export async function registerAccount(
  email: string,
  password: string,
  displayName: string,
  goal: string,
): Promise<AuthUser> {
  const response = await fetch(`${API_BASE_URL}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password,
      ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
      goal,
    }),
  });
  const result = await parseResponse<{ user: AuthUser } & TokenPair>(response);
  await saveTokenPair(result);
  return result.user;
}

export async function signOut(): Promise<void> {
  const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
  if (refreshToken) {
    await fetch(`${API_BASE_URL}/api/v1/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
  }
  await clearTokens();
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  let accessToken = await SecureStore.getItemAsync(ACCESS_KEY);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

  let response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  if (response.status === 401) {
    accessToken = await refreshAccessToken();
    if (accessToken) {
      headers.set("Authorization", `Bearer ${accessToken}`);
      response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
    }
  }
  return parseResponse<T>(response);
}

export function apiBaseUrl(): string {
  return API_BASE_URL;
}
