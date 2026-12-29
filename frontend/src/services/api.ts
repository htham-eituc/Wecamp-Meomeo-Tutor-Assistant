export type BlockingLesson = {
  lessonId: string;
  className: string;
  startsAt: string;
  endsAt: string;
  ongoing: boolean;
};

export class ApiError extends Error {
  status: number;
  /** The API's error code, e.g. "VALIDATION_ERROR", when the server sent one. */
  code?: string;
  /** Per-field messages, keyed by the request's field names, when the server sent them. */
  fields?: Record<string, string>;
  lessons?: BlockingLesson[];
  constructor(status: number, message: string, details: { lessons?: BlockingLesson[]; code?: string; fields?: Record<string, string> } = {}) {
    super(message);
    this.lessons = details.lessons;
    this.status = status;
    this.code = details.code;
    this.fields = details.fields;
  }
}
const pendingGetRequests = new Map<string, Promise<unknown>>();

async function performRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const error = body?.error;
    const message = typeof error === "string" ? error : error?.message ?? `Request failed (${response.status}).`;
    throw new ApiError(response.status, message, {
      lessons: Array.isArray(error?.lessons) ? error.lessons : undefined,
      code: typeof error?.code === "string" ? error.code : undefined,
      fields: error && typeof error.fields === "object" ? error.fields : undefined,
    });
  }
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

/** Shares only concurrent GETs for the same URL, session and request options. */
export function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const origin = import.meta.env.VITE_SERVER_ORIGIN ?? "";
  const url = `${origin}${path}`;
  const method = (init?.method ?? "GET").toUpperCase();
  if (method !== "GET" || init?.signal) return performRequest<T>(url, init);

  const headers = new Headers(init?.headers);
  const headerEntries: [string, string][] = [];
  headers.forEach((value, name) => headerEntries.push([name, value]));
  headerEntries.sort(([a], [b]) => a.localeCompare(b));

  const key = JSON.stringify([
    method,
    url,
    headerEntries,
    init?.credentials,
    init?.mode,
    init?.cache,
    init?.redirect,
    init?.referrer,
    init?.referrerPolicy,
    init?.integrity,
  ]);
  const pending = pendingGetRequests.get(key);
  if (pending) return pending as Promise<T>;

  const request = performRequest<T>(url, init).finally(() => {
    if (pendingGetRequests.get(key) === request) pendingGetRequests.delete(key);
  });
  pendingGetRequests.set(key, request);
  return request;
}
