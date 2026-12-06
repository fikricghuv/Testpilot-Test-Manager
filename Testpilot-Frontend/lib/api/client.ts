export const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:7000";

type RequestInitWithBody = Omit<RequestInit, "body"> & { body?: unknown };

export type ApiErrorBody = { error?: string; detail?: string; message?: string; errors?: { field?: string; message?: string }[] };

/**
 * A response with no `error`/`errors`/`message` body is never something the endpoint chose to say
 * to a user — every hand-written throw in the backend sets one (see legacy.service.ts's
 * BadRequestException({ error: ... }) calls). It means the request failed somewhere that never
 * got a chance to phrase it for a person: a rate limiter, a proxy's 502/504, or an unhandled
 * exception. Falling back to `String(status)` used to hand the caller a bare "500" or "429" as
 * the entire message — this is the friendly sentence for that case, keyed off the status class.
 */
function genericStatusMessage(status: number): string {
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You don't have permission to do this.";
  if (status === 404) return "That could not be found. It may have been deleted or moved.";
  if (status === 409) return "This couldn't be saved because it conflicts with a recent change. Refresh and try again.";
  if (status === 429) return "Too many requests. Please wait a moment and try again.";
  if (status >= 500) return "Something went wrong on our end. Please try again.";
  return "Something went wrong. Please try again.";
}

const GENERIC_HTTP_LABELS = new Set([
  "Bad Request",
  "Unauthorized",
  "Forbidden",
  "Not Found",
  "Conflict",
  "Unprocessable Entity",
  "Too Many Requests",
  "Internal Server Error",
]);

export function formatApiError(status: number, body: ApiErrorBody): string {
  if (!body.error && body.errors?.length) {
    return body.errors.map((e) => e.message).filter(Boolean).join(", ") || genericStatusMessage(status);
  }
  const rawMessage = Array.isArray(body.message)
    ? body.message.filter(Boolean).join("; ")
    : body.message;
  const errorIsGeneric = typeof body.error === "string" && GENERIC_HTTP_LABELS.has(body.error);
  const msg = (errorIsGeneric && rawMessage ? rawMessage : body.error) || rawMessage || genericStatusMessage(status);
  const detail = body.detail?.trim();
  if (detail) return `${msg}: ${detail}`;
  return msg;
}

function isNetworkFetchError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : "Network request failed";
  return (
    // Recent Chrome appends the host — "Failed to fetch (api-app-stage.testpilot.io)" — so an exact
    // match silently stopped recognising network errors and surfaced the raw TypeError text.
    msg.startsWith("Failed to fetch") ||
    msg === "Load failed" ||
    msg.includes("NetworkError") ||
    msg.includes("network")
  );
}

// Only ever thrown by a `signal` an individual call opted into (e.g. AbortSignal.timeout(...) on
// the integration Connect/Sync/Disconnect calls) — api() itself sets no default timeout, so this
// never fires for a call that didn't ask for one.
function isAbortError(e: unknown): boolean {
  return e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
}

export async function fetchWithNetworkErrorMessage(
  input: string,
  init: RequestInit
): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (e) {
    if (isAbortError(e)) throw new Error("The request took too long. Please check your connection and try again.");
    if (!isNetworkFetchError(e)) throw e instanceof Error ? e : new Error(String(e));
    // A browser keep-alive connection left idle past the server/proxy's keep-alive window fails
    // on the next write before any bytes reach the server — the request was never delivered, so
    // retrying once (a fresh connection) is safe even for a POST body. `init.body` here is always
    // an already-serialized JSON string (see `api()` below), never a one-shot stream, so it can be
    // resent. This is what a manual page refresh already did to "fix" the error; automate that one
    // retry instead of surfacing it.
    try {
      return await fetch(input, init);
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : "Network request failed";
      throw new Error(
        `${msg} — browser blocked or could not reach the API. Confirm NEXT_PUBLIC_API_URL, HTTPS, and that the backend allows this page’s origin in CORS_ALLOWED_ORIGINS.`
      );
    }
  }
}

/**
 * Collapses concurrent identical in-flight requests (e.g. two components mounting at once, each
 * calling the same read) into one network call — every caller shares the same promise instead of
 * each firing its own fetch. Purely an overlap-collapse, not a cache: the map entry is removed
 * before the shared promise settles for any of its callers (the `.finally` below runs first), so a
 * call issued after the in-flight one has already resolved always goes out fresh, never serving a
 * stale value.
 */
const inFlightRequests = new Map<string, Promise<unknown>>();

export function dedupeInFlight<T>(key: string, run: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key);
  if (existing) return existing as Promise<T>;
  const promise = run().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, promise);
  return promise;
}

export async function api<T = unknown>(
  path: string,
  options: RequestInitWithBody = {}
): Promise<T> {
  const method = (options.method ?? "GET").toString().toUpperCase();
  // Scoped strictly to GET — two "identical" mutating calls are not guaranteed interchangeable, so
  // dedup must never silently collapse a POST/PUT/PATCH/DELETE. Also skipped whenever the caller
  // supplies its own AbortSignal (e.g. getIntegrationAuthUrl's 20s timeout): sharing one in-flight
  // request across callers means only the FIRST caller's `options` — signal included — actually
  // reaches fetch(), so a second caller's own cancellation/timeout would otherwise be silently
  // dropped in favor of a different caller's. Every other GET in this file passes no signal, so this
  // exclusion costs nothing for them.
  if (method !== "GET" || options.signal) return apiRequest<T>(path, options);
  return dedupeInFlight(`GET:${path}`, () => apiRequest<T>(path, options));
}

async function apiRequest<T = unknown>(path: string, options: RequestInitWithBody): Promise<T> {
  const { body, ...rest } = options;
  const headers: HeadersInit = {
    "Content-Type": "application/json",
    ...(rest.headers as Record<string, string>),
  };
  const res = await fetchWithNetworkErrorMessage(`${API_BASE}${path}`, {
    ...rest,
    headers,
    credentials: "include",
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(formatApiError(res.status, err));
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text.trim()) return undefined as T;
  return JSON.parse(text) as T;
}

export async function downloadFileFromApi(
  path: string,
  fallbackFileName: string,
  options: { method?: "GET" | "POST"; body?: unknown } = {}
): Promise<void> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {};
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const res = await fetchWithNetworkErrorMessage(`${API_BASE}${path}`, {
    method,
    credentials: "include",
    headers,
    body,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(formatApiError(res.status, err));
  }
  const cd = res.headers.get("content-disposition") || "";
  const match = /filename="([^"]+)"/.exec(cd);
  const fileName = match?.[1] || fallbackFileName;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

