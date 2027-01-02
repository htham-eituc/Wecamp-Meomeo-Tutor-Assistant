import type { User } from "@supabase/supabase-js";
import type { Profile } from "./profile-service.js";

type Claims = Record<string, unknown>;
type VerifyClaims = (token: string) => Promise<{ data: { claims: Claims } | null; error: unknown }>;
export type SessionIdentity = { user: User; profile: Profile | null; hasVerifiedMfa?: boolean };
export type SessionUserLookup = (sessionId: string, userId: string) => Promise<SessionIdentity | User | null>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// getClaims must verify the signature; decoding a JWT alone is never sufficient.
export function createSessionVerifier(verifyClaims: VerifyClaims, findSessionUser: SessionUserLookup, issuer: string) {
  return async (token: string) => {
    const { data, error } = await verifyClaims(token);
    // Preserve retryable SDK failures for the middleware's 503 response.
    if (error) return { data: { user: null }, error };
    const claims = data?.claims;
    const now = Date.now() / 1000;
    const audience = claims?.aud;
    if (!claims || claims.iss !== issuer ||
      !(audience === "authenticated" || (Array.isArray(audience) && audience.includes("authenticated"))) ||
      claims.role !== "authenticated" ||
      typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp <= now ||
      (claims.nbf !== undefined && (typeof claims.nbf !== "number" || !Number.isFinite(claims.nbf) || claims.nbf > now)) ||
      typeof claims.sub !== "string" || !uuid.test(claims.sub) ||
      typeof claims.session_id !== "string" || !uuid.test(claims.session_id)) {
      return { data: { user: null, profile: null }, error: new Error("Invalid access token.") };
    }

    // Do not cache this lookup: deletion on sign-out must affect the next request.
    const identity = await findSessionUser(claims.session_id, claims.sub);
    if (!identity) return { data: { user: null, profile: null }, error: new Error("Session is no longer active.") };
    if ('user' in identity && identity.profile?.role === 'TUTOR' && identity.hasVerifiedMfa && claims.aal !== 'aal2') {
      const error = new Error('MFA verification required.');
      error.name = 'MfaRequiredError';
      return { data: { user: null, profile: null }, error };
    }
    if ("user" in identity) return { data: { user: identity.user, profile: identity.profile }, error: null };
    // Legacy/test verifiers provide no joined profile, so middleware loads it from ProfileStore.
    return { data: { user: identity }, error: null };
  };
}
