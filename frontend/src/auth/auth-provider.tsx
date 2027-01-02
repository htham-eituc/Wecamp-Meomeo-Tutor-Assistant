import { resetComposerDrafts } from "../features/messaging/composer-drafts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cacheTimes, clearAccountCache, queryKeys } from "../lib/query-client";
import { resetMessagingServices } from "../features/messaging/messaging-service";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { AuthContext, type Profile } from "./auth-context";
import { authClient, supabase, oauthCallbackError } from "../lib/supabase";
import { ApiError, apiRequest } from "../services/api";
import { accountView } from "./profile-state";
import { shouldOfferOnboarding } from "./oauth";
import { isRecoverySession, rememberRecovery } from "./recovery-session";
export function AuthProvider({ children }: { children: ReactNode }) {
  const [recovering, setRecovering] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [initialized, setInitialized] = useState(!supabase);
  const [callbackFailure, setCallbackFailure] = useState(oauthCallbackError);
  const client = useQueryClient();
  const identity = useRef<string | null>(null);
  const userId = session?.user.id;
  const accessToken = session?.access_token;
  const acceptSession = useCallback((current: Session | null) => {
    const next = current?.user.id ?? null;
    if (identity.current !== next) {
      // Clear synchronously before rendering a different account. Cancelling queries
      // also prevents late reads from restoring the previous account's data.
      resetComposerDrafts();
      clearAccountCache(client);
      resetMessagingServices();
      identity.current = next;
    }
    setSession(current);
  }, [client]);
  const me = useQuery({
    queryKey: queryKeys.resource(userId ?? "anonymous", "me"),
    enabled: Boolean(initialized && userId && accessToken),
    staleTime: cacheTimes.reference,
    queryFn: ({ signal }) => apiRequest<{ profile: Profile }>("/api/me", {
      signal, headers: { Authorization: `Bearer ${accessToken}` },
    }),
  });
  const denied = me.error instanceof ApiError && [401, 403, 404, 422].includes(me.error.status);
  const profile = denied ? null : me.data?.profile ?? null;
  const needsOnboarding = me.error instanceof ApiError && shouldOfferOnboarding(me.error.status);
  const error = !supabase ? "Authentication is not configured." : me.error?.message ?? "";
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.initialize().then(async ({ error }) => {
      if (!active) return;
      if (error && !oauthCallbackError) setCallbackFailure("Unable to restore your sign-in. Please start again.");
      const restored = await supabase!.auth.getSession();
      if (!active) return;
      if (restored.error && !oauthCallbackError) setCallbackFailure("Unable to restore your sign-in. Please start again.");
      acceptSession(restored.data.session);
      setRecovering(isRecoverySession(restored.data.session));
      setInitialized(true);
    }).catch(() => { if (active) { setCallbackFailure("Unable to restore your sign-in. Please start again."); setInitialized(true); } });
    const { data } = supabase.auth.onAuthStateChange((event, current) => {
      if (event === "PASSWORD_RECOVERY") {
        rememberRecovery(current);
        setRecovering(true);
      } else if (!current) {
        rememberRecovery(null);
        setRecovering(false);
      } else if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
        // SIGNED_IN can also fire when a tab regains focus with the same session.
        const recovery = isRecoverySession(current);
        setRecovering(recovery);
        if (!recovery) rememberRecovery(null);
      }
      acceptSession(current);
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, [acceptSession]);
  const previousToken = useRef(accessToken);
  useEffect(() => {
    if (previousToken.current && accessToken && previousToken.current !== accessToken) {
      void client.invalidateQueries({ queryKey: queryKeys.resource(userId!, "me") });
    }
    previousToken.current = accessToken;
  }, [accessToken, client, userId]);
  const view = accountView({ userId, profile, initialized,
    pending: me.isPending, error, needsOnboarding });
  async function signOut(scope: "local" | "global" = "global") {
    const { error } = await authClient().auth.signOut({ scope });
    if (error) throw error;
    rememberRecovery(null);
    setRecovering(false); acceptSession(null);
  }
  return <AuthContext.Provider value={{ session, ...view, initialized, recovering, callbackFailure, retry: () => { void me.refetch(); }, signOut }}>{children}</AuthContext.Provider>;
}
