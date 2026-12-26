import { createContext, useContext } from "react";
import type { Session } from "@supabase/supabase-js";
import { pendingInvite } from "./pending-invite";
export type Role = "TUTOR" | "STUDENT";
export type Profile = {
  id: string; fullName: string; role: Role;
  avatarPath: string | null; bio: string | null;
  credentialSummary: string | null; timeZone: string;
};
export const AuthContext = createContext<{
  session: Session | null; profile: Profile | null; loading: boolean; error: string; needsOnboarding: boolean; callbackFailure: string; recovering: boolean; initialized: boolean;
  retry: () => void; signOut: (scope?: "local" | "global") => Promise<void>;
} | null>(null);
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("AuthProvider is required.");
  return context;
}
// A student who signed in from an invitation link resumes it. Signing in alone never accepts it.
export function homeFor(role: Profile["role"]) {
  if (role === "STUDENT") return pendingInvite() ?? "/student/schedule";
  return "/tutor/dashboard";
}
