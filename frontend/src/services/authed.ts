import { apiRequest } from "./api";
import { authClient } from "../lib/supabase";

/** Calls the backend as the signed-in user. Handles empty (204) responses. */
export async function authedRequest<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const { data } = await authClient().auth.getSession();
  return apiRequest<T>(path, {
    signal: init.signal,
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${data.session?.access_token}`,
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}
