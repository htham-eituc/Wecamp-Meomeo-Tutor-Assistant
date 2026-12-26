import { apiRequest } from "./api";
import { authClient } from "../lib/supabase";
import type { Profile } from "../auth/auth-context";

/** Only the fields that are sent are changed; `null` clears an optional one. */
export type ProfilePayload = {
  fullName?: string;
  avatarPath?: string | null;
  bio?: string | null;
  credentialSummary?: string | null;
  timeZone?: string;
};

async function authHeaders(): Promise<HeadersInit> {
  const { data } = await authClient().auth.getSession();
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${data.session?.access_token}`,
  };
}

export async function updateMyProfile(payload: ProfilePayload): Promise<Profile> {
  const headers = await authHeaders();
  const { profile } = await apiRequest<{ profile: Profile }>("/api/me", {
    method: "PATCH",
    headers,
    body: JSON.stringify(payload),
  });
  return profile;
}
