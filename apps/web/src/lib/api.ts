const rawApiUrl =
  typeof import.meta !== "undefined" && import.meta.env?.VITE_API_URL
    ? import.meta.env.VITE_API_URL
    : "http://localhost:4000";

export const API_URL = rawApiUrl.replace(/\/$/, "");
export const ACCESS_KEY = "obsidian.web.access";
export const REFRESH_KEY = "obsidian.web.refresh";

export type TokenPair = {
  accessToken: string;
  refreshToken: string;
};

let refreshInFlight: Promise<string | null> | null = null;
let authExpiredHandler: (() => void) | null = null;
let authExpiredNotified = false;

export function setAuthExpiredHandler(handler: (() => void) | null): void {
  authExpiredHandler = handler;
}

function notifyAuthExpired(): void {
  if (authExpiredNotified) return;
  authExpiredNotified = true;
  authExpiredHandler?.();
}

export function saveTokens(payload: TokenPair): void {
  sessionStorage.setItem(ACCESS_KEY, payload.accessToken);
  sessionStorage.setItem(REFRESH_KEY, payload.refreshToken);
  authExpiredNotified = false;
}

export function clearTokens(): void {
  sessionStorage.removeItem(ACCESS_KEY);
  sessionStorage.removeItem(REFRESH_KEY);
}

async function refreshAccessToken(failedAccessToken: string | null): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const currentAccess = sessionStorage.getItem(ACCESS_KEY);
    if (currentAccess && currentAccess !== failedAccessToken) {
      return currentAccess;
    }

    const refreshToken = sessionStorage.getItem(REFRESH_KEY);
    if (!refreshToken) {
      clearTokens();
      notifyAuthExpired();
      return null;
    }

    let response: Response;
    try {
      response = await fetch(API_URL + "/api/v1/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // A temporary network failure must not destroy a valid stored session.
      return null;
    }

    if (response.status === 401 || response.status === 403) {
      clearTokens();
      notifyAuthExpired();
      return null;
    }

    if (!response.ok) {
      return null;
    }

    const tokens = await response.json().catch(() => null);
    if (
      !tokens ||
      typeof tokens.accessToken !== "string" ||
      typeof tokens.refreshToken !== "string"
    ) {
      return null;
    }

    saveTokens({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
    return tokens.accessToken;
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (init.body && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const access = sessionStorage.getItem(ACCESS_KEY);
  if (access) {
    headers.set("Authorization", "Bearer " + access);
  }

  let response = await fetch(API_URL + path, { ...init, headers });

  if (response.status === 401) {
    const nextAccess = await refreshAccessToken(access);
    if (nextAccess) {
      headers.set("Authorization", "Bearer " + nextAccess);
      response = await fetch(API_URL + path, { ...init, headers });
    }
  }

  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "The request could not be completed.");
  }
  return payload as T;
}
