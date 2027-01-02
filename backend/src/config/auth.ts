import type { User } from "@supabase/supabase-js";
import { prisma } from "./prisma.js";
import { supabase } from "./supabase.js";
import { env } from "./env.js";
import { createSessionVerifier, type SessionIdentity } from "../services/session-service.js";
import type { Profile, Role } from "../services/profile-service.js";

// Supabase owns these tables. Read them with parameterized SQL rather than
// including them in application migrations or granting browser access.
export const verifySessionUser = createSessionVerifier(
  (token) => supabase.auth.getClaims(token),
  async (sessionId, userId) => {
    type SessionRow = User & {
      profileId: string | null;
      profileFullName: string | null;
      profileRole: Role | null;
      hasVerifiedMfa: boolean;
    };
    const users = await prisma.$queryRaw<SessionRow[]>`
      SELECT u.id, 'authenticated'::text AS aud,
        u.email, u.email_confirmed_at::text, u.created_at::text,
        coalesce(u.raw_app_meta_data, '{}'::jsonb) AS app_metadata,
        coalesce(u.raw_user_meta_data, '{}'::jsonb) AS user_metadata, u.is_anonymous,
        app.id AS "profileId", app.full_name AS "profileFullName", app.role::text AS "profileRole",
        EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status='verified') AS "hasVerifiedMfa"
      FROM auth.sessions AS s
      JOIN auth.users AS u ON u.id = s.user_id
      LEFT JOIN app_users AS app ON app.id = u.id
      WHERE s.id = ${sessionId}::uuid AND s.user_id = ${userId}::uuid
        AND (s.not_after IS NULL OR s.not_after > now())
        AND u.deleted_at IS NULL
        AND (u.banned_until IS NULL OR u.banned_until <= now())
      LIMIT 1
    `;
    const row = users[0];
    if (!row) return null;
    const { profileId, profileFullName, profileRole, hasVerifiedMfa, ...user } = row;
    const profile: Profile | null = profileId && profileFullName && profileRole
      ? { id: profileId, fullName: profileFullName, role: profileRole }
      : null;
    return { user: user as User, profile, hasVerifiedMfa } satisfies SessionIdentity;
  },
  `${env.supabaseUrl.replace(/\/$/, "")}/auth/v1`,
);
