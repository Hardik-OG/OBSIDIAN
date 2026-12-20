export type AuthMode = "login" | "register";

export type AuthResponse<User> = {
  user: User;
  accessToken: string;
  refreshToken: string;
};

export type AuthRequestOptions = {
  apiUrl: string;
  mode: AuthMode;
  email: string;
  password: string;
  displayName?: string;
  goal?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export function createSubmissionGate() {
  let submitting = false;
  return {
    enter(): boolean {
      if (submitting) return false;
      submitting = true;
      return true;
    },
    leave(): void {
      submitting = false;
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function submitAuthRequest<User>(options: AuthRequestOptions): Promise<AuthResponse<User>> {
  const {
    apiUrl,
    mode,
    email,
    password,
    displayName,
    goal,
    timeoutMs = 30_000,
    fetchImpl = fetch,
  } = options;
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const path = mode === "login" ? "/api/v1/auth/login" : "/api/v1/auth/register";
  const body = mode === "login" ? { email, password } : { email, password, displayName, goal };

  try {
    let response: Response;
    try {
      response = await fetchImpl(apiUrl.replace(/\/$/, "") + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      if (timedOut) throw new Error("The request timed out. Please try again.");
      throw new Error("Unable to reach the OBSIDIAN API. Check your connection and try again.");
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      if (timedOut) throw new Error("The request timed out. Please try again.");
      if (response.ok) throw new Error("The API returned an invalid authentication response. Please try again.");
      payload = null;
    }

    if (!response.ok) {
      const message = isRecord(payload) && typeof payload.error === "string" ? payload.error : "";
      throw new Error(message || `The API returned an error (${response.status}). Please try again.`);
    }

    if (
      !isRecord(payload) ||
      !isRecord(payload.user) ||
      typeof payload.user.id !== "string" ||
      typeof payload.user.email !== "string" ||
      typeof payload.accessToken !== "string" ||
      payload.accessToken.length === 0 ||
      typeof payload.refreshToken !== "string" ||
      payload.refreshToken.length === 0
    ) {
      throw new Error("The API returned an invalid authentication response. Please try again.");
    }

    return payload as AuthResponse<User>;
  } finally {
    clearTimeout(timeout);
  }
}
