import type { User } from "@supabase/supabase-js";

export type Role = "TUTOR" | "STUDENT";
export type Profile = { id: string; fullName: string; role: Role };
export class AccessError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export interface ProfileStore {
  findUnique(args: { where: { id: string } }): Promise<Profile | null>;
  upsert(args: { where: { id: string }; create: Profile; update: Record<string, never> }): Promise<Profile>;
}
export async function ensureProfile(user: User, store: ProfileStore, initialize = true, knownProfile?: Profile | null): Promise<Profile> {
  if (!user.email || !user.email_confirmed_at || user.is_anonymous) {
    throw new AccessError(403, "Verify your email before accessing the application.");
  }
  const existing = knownProfile === undefined
    ? await store.findUnique({ where: { id: user.id } })
    : knownProfile;
  if (existing) return existing;
  // New Google users choose a role in onboarding before profile creation,
  // including when stale metadata exists from an abandoned attempt.
  // Verified email registrations already supplied these fields at sign-up.
  if (!initialize && user.app_metadata.provider !== "email") {
    throw new AccessError(422, "Choose Tutor or Student to finish setting up your MeoDesk account.");
  }
  const fullName = typeof user.user_metadata.full_name === "string" ? user.user_metadata.full_name.trim() : "";
  const role = user.user_metadata.account_type;
  if (!fullName || fullName.length > 100 || (role !== "TUTOR" && role !== "STUDENT")) {
    throw new AccessError(422, "Complete your full name and choose Tutor or Student to continue.");
  }
  // Empty update preserves the authoritative database role, including concurrent first requests.
  return store.upsert({ where: { id: user.id }, create: { id: user.id, fullName, role }, update: {} });
}

// --- Profile editing -------------------------------------------------------
// The session verifier keeps `Profile` narrow because it is read on every
// authenticated request. These are the fields the owner may edit themselves.

export type ProfileFields = {
  fullName: string;
  avatarPath: string | null;
  bio: string | null;
  credentialSummary: string | null;
  timeZone: string;
};

export type FullProfile = Profile & ProfileFields;

export const PROFILE_LIMITS = {
  fullName: 100, avatarPath: 500, bio: 2000, credentialSummary: 1000, timeZone: 64,
} as const;

export interface ProfileEditStore {
  findUnique(args: { where: { id: string } }): Promise<FullProfile | null>;
  update(args: { where: { id: string }; data: Partial<ProfileFields> }): Promise<FullProfile>;
}

/** An IANA zone the runtime knows, e.g. Asia/Ho_Chi_Minh. */
export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Mirrors the Storage policy on the avatars bucket: a user owns only the folder
 * named after their own id, so a path outside it could never have been uploaded.
 */
function parseAvatarPath(value: unknown, userId: string, errors: Record<string, string>): string | null | undefined {
  if (value == null) return null;
  if (typeof value !== "string") {
    errors.avatarPath = "Must be text.";
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  const unsafe = trimmed.length > PROFILE_LIMITS.avatarPath
    || trimmed.includes("..") || trimmed.startsWith("/") || trimmed.startsWith("\\");
  if (unsafe || !trimmed.startsWith(`${userId}/`)) {
    errors.avatarPath = "Invalid image path.";
    return undefined;
  }
  return trimmed;
}

/** Returns the cleaned fields, or the per-field errors. Fields not sent are left untouched. */
export function parseProfileInput(
  body: Record<string, unknown>,
  userId: string,
  role: Role,
): { value: Partial<ProfileFields>; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const value: Partial<ProfileFields> = {};

  if ("fullName" in body) {
    const name = typeof body.fullName === "string" ? body.fullName.trim() : "";
    if (!name) errors.fullName = "Enter your name.";
    else if (name.length > PROFILE_LIMITS.fullName) errors.fullName = `Use ${PROFILE_LIMITS.fullName} characters or fewer.`;
    else if (name.length < 2 || !/\p{L}/u.test(name)) errors.fullName = "Use at least 2 characters, including a letter.";
    else value.fullName = name;
  }

  if ("avatarPath" in body) {
    const path = parseAvatarPath(body.avatarPath, userId, errors);
    if (path !== undefined) value.avatarPath = path;
  }

  for (const field of ["bio", "credentialSummary"] as const) {
    if (!(field in body)) continue;
    // Students have no public credentials to show, so the column stays theirs to read only.
    if (field === "credentialSummary" && role !== "TUTOR") {
      errors.credentialSummary = "Only a tutor profile has credentials.";
      continue;
    }
    const raw = body[field];
    if (raw == null) { value[field] = null; continue; }
    if (typeof raw !== "string") { errors[field] = "Must be text."; continue; }
    const trimmed = raw.trim();
    if (trimmed.length > PROFILE_LIMITS[field]) errors[field] = `Use ${PROFILE_LIMITS[field]} characters or fewer.`;
    else value[field] = trimmed || null;
  }

  if ("timeZone" in body) {
    const zone = typeof body.timeZone === "string" ? body.timeZone.trim() : "";
    if (!zone || zone.length > PROFILE_LIMITS.timeZone || !isValidTimeZone(zone)) {
      errors.timeZone = "Choose a valid time zone.";
    } else value.timeZone = zone;
  }

  // The database trigger app_users_stable_identity rejects these too; say so clearly first.
  for (const field of ["id", "role"] as const) {
    if (field in body) errors[field] = "This cannot be changed.";
  }

  return { value, errors };
}
