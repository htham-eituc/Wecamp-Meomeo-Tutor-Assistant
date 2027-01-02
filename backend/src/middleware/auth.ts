import type { RequestHandler } from "express";
import type { User } from "@supabase/supabase-js";
import { AccessError, ensureProfile, type Profile, type ProfileStore, type Role } from "../services/profile-service.js";

declare global {
  // Express exposes response locals through this global interface.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Locals { profile?: Profile; email?: string } }
}
export function authenticate(verifyUser: (token: string) => Promise<{ data: { user: User | null; profile?: Profile | null }; error: unknown }>, store: ProfileStore, initialize = false): RequestHandler {
  return async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const match = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization ?? "");
    if (!match) { res.status(401).json({ error: "A Bearer access token is required." }); return; }
    try {
      const { data, error } = await verifyUser(match[1]);
      if (error) {
        if ((error as { name?: string }).name === 'MfaRequiredError') {
          res.status(401).json({ error: { code: 'MFA_REQUIRED', message: 'Verify your authenticator code to continue.' } }); return;
        }
        const failure = error as { status?: number; name?: string };
        const temporary = failure.name === "AuthRetryableFetchError" || failure.status === 0 || failure.status === 408 || failure.status === 429 || (typeof failure.status === "number" && failure.status >= 500);
        if (temporary) { res.status(503).json({ error: "Authentication service is temporarily unavailable. Please retry." }); return; }
        res.status(401).json({ error: "Your session is invalid or expired." }); return;
      }
      if (!data.user) { res.status(401).json({ error: "Your session is invalid or expired." }); return; }
      res.locals.profile = await ensureProfile(data.user, store, initialize, data.profile);
      // ensureProfile has already required a confirmed address.
      res.locals.email = data.user.email;
    } catch (error) {
      if (error instanceof AccessError) { res.status(error.status).json({ error: error.message }); return; }
      console.error("Authentication/profile lookup failed.");
      res.status(503).json({ error: "Unable to load your account. Please retry." }); return;
    }
    // Call next only after identity, verification and profile checks have succeeded.
    next();
  };
}
export function requireRole(...roles: Role[]): RequestHandler {
  return (_req, res, next) => {
    if (!res.locals.profile) { res.status(401).json({ error: "Authentication required." }); return; }
    if (!roles.includes(res.locals.profile.role)) { res.status(403).json({ error: "You do not have access to this resource." }); return; }
    next();
  };
}
