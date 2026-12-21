export const API_REQUEST_TIMEOUT_MS = 30_000;

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function fetchJson<T>(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = API_REQUEST_TIMEOUT_MS,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetcher(input, { ...init, signal: controller.signal });
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const serverMessage = isRecord(payload) && typeof payload.error === "string"
        ? payload.error.trim().slice(0, 300)
        : "";
      const message = serverMessage || (response.status >= 500
        ? "The OBSIDIAN service is temporarily unavailable. Please try again."
        : "The request could not be completed. Please check the details and try again.");
      throw new ApiError(message, response.status);
    }

    if (!isRecord(payload)) {
      throw new ApiError("The OBSIDIAN service returned an unexpected response. Please try again.", 502);
    }
    return payload as T;
  } catch (cause) {
    if (cause instanceof ApiError) throw cause;
    if (timedOut || controller.signal.aborted) {
      throw new ApiError("The OBSIDIAN service took too long to respond. Check your connection and try again.", 408);
    }
    throw new ApiError("Could not reach the OBSIDIAN service. Check your connection and try again.", 503);
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = API_REQUEST_TIMEOUT_MS,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetcher(input, { ...init, signal: controller.signal });
  } catch {
    if (timedOut || controller.signal.aborted) {
      throw new ApiError("The OBSIDIAN service took too long to respond. Check your connection and try again.", 408);
    }
    throw new ApiError("Could not reach the OBSIDIAN service. Check your connection and try again.", 503);
  } finally {
    clearTimeout(timeout);
  }
}
