import { useServerAction } from "../../hooks/use-server-query";
import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { useAuth, homeFor } from "../../auth/auth-context";
import { validateOnboarding } from "../../auth/oauth";
import { authClient } from "../../lib/supabase";
import { TextField } from "../../components/ui/text-field";
import { AccountTypePicker } from "../../components/common/account-type-picker";
import { Banner } from "../../components/ui/banner";
import "./oauth.css";
import { Button } from "../../components/ui/button";
import { LogoLoader } from "../../components/common/logo-loader";
import { apiRequest } from "../../services/api";
export function OnboardingPage() {
  const mutate = useServerAction([["me"]]);
  const { session, profile, loading, recovering, retry, signOut, needsOnboarding, error: profileError } = useAuth();
  const [role, setRole] = useState("");
  const [busyAction, setBusyAction] = useState<"save" | "signout" | null>(null);
  const busy = busyAction !== null;
  const [error, setError] = useState("");
  if (recovering) return <Navigate to="/reset-password" replace />;
  if (loading) return <LogoLoader message="Getting your profile ready..." />;
  if (!session) return <Navigate to="/sign-in" replace />;
  if (profile) return <Navigate to={homeFor(profile.role)} replace />;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const fullName = String(data.get("fullName")).trim();
    const validation = validateOnboarding(fullName, role);
    if (validation) { setError(validation); return; }
    setBusyAction("save"); setError("");
    try {
      const { error } = await authClient().auth.updateUser({ data: { full_name: fullName, account_type: role } });
      if (error) throw error;
      const { data, error: sessionError } = await authClient().auth.getSession();
      if (sessionError || !data.session) throw new Error("Your session expired. Please register again.");
      await mutate(() => apiRequest("/api/me/profile", { method: "POST", headers: { Authorization: `Bearer ${data.session!.access_token}` } }));
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to complete your profile."); }
    finally { setBusyAction(null); }
  }
  async function switchAccount() {
    if (busy) return;
    setBusyAction("signout"); setError("");
    try { await signOut(); }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to switch accounts. Please try again."); }
    finally { setBusyAction(null); }
  }
  return <form onSubmit={submit} className="oauth-panel" aria-labelledby="onboarding-title">
    <div className="oauth-heading">
      <h1 id="onboarding-title">How will you use MeoDesk?</h1>
      <p>Whether you are teaching or learning, let us make this space yours.</p>
    </div>
    {needsOnboarding ? <>
      <AccountTypePicker name="role" value={role} onChange={setRole} disabled={busy} />
      <TextField label="Your full name" name="fullName" autoComplete="name" required maxLength={100}
        hint="The name you would like to use in your workspace."
        defaultValue={typeof session.user.user_metadata.full_name === "string" ? session.user.user_metadata.full_name : typeof session.user.user_metadata.name === "string" ? session.user.user_metadata.name : ""} />
      {error && <Banner tone="danger">{error}</Banner>}
      <Button type="submit" size="lg" loading={busyAction === "save"} disabled={!role} aria-disabled={busyAction === "signout" || undefined} iconAfter="chevron-right">Continue to my workspace</Button>
    </> : <><Banner tone="danger">{profileError || "Unable to load your profile."}</Banner><Button onClick={retry}>Retry</Button>{error && <Banner tone="danger">{error}</Banner>}</>}
    <Button variant="ghost" loading={busyAction === "signout"} aria-disabled={busyAction === "save" || undefined} onClick={() => { void switchAccount(); }}>Use a different account</Button>
  </form>;
}
