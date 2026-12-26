import { googleOAuthOptions } from "../../auth/oauth";
import { PASSWORD_REQUIREMENTS, validateEmail, validateRegistration } from "../../auth/validation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "../../components/ui/button";
import { TextField } from "../../components/ui/text-field";
import { PasswordField } from "../../components/ui/password-field";
import { AccountTypePicker } from "../../components/common/account-type-picker";
import { GoogleIcon } from "../../components/ui/google-icon";
import { Avatar } from "../../components/ui/avatar";
import { Banner } from "../../components/ui/banner";
import { authClient } from "../../lib/supabase";
import { homeFor, useAuth } from "../../auth/auth-context";
import "./sign-in.css";

export function SignInPage({ register = false }: { register?: boolean }) {
  return <SignInForm key={register ? "register" : "sign-in"} register={register} />;
}

function SignInForm({ register }: { register: boolean }) {
  const { profile, loading, needsOnboarding, error: profileError, signOut, session, recovering } = useAuth();
  const [params] = useSearchParams();
  const [busyAction, setBusyAction] = useState<"google" | "password" | "account" | null>(null);
  const busy = busyAction !== null;
  const [error, setError] = useState("");
  const [emailError, setEmailError] = useState("");
  const [existingAccount, setExistingAccount] = useState(false);
  const navigate = useNavigate();
  const [authenticatedUserId, setAuthenticatedUserId] = useState<string | null>(null);
  const [accountType, setAccountType] = useState("");
  const [password, setPassword] = useState("");
  const [formStarted, setFormStarted] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [avatarFailed, setAvatarFailed] = useState(false);
  const avatarUrl = session?.user.user_metadata?.avatar_url;
  const googleAttempt = useRef(0);
  const signOutPending = useRef<Promise<void> | null>(null);
  async function prepareIdentity() {
    if (!profile) return;
    // Switching methods shares any sign-out already in progress.
    if (!signOutPending.current) signOutPending.current = Promise.resolve(signOut("local")).catch((error: unknown) => {
      signOutPending.current = null;
      throw error;
    });
    await signOutPending.current;
  }
  useEffect(() => {
    // Back navigation can restore this page from the browser's page cache.
    const resetGoogle = () => {
      googleAttempt.current += 1;
      setBusyAction((action) => action === "google" ? null : action);
    };
    window.addEventListener("pageshow", resetGoogle);
    return () => { googleAttempt.current += 1; window.removeEventListener("pageshow", resetGoogle); };
  }, []);
  if (recovering) return <Navigate to="/reset-password" replace />;
  // A restored Google session is not evidence that this form submission succeeded.
  if (!busy && !error && !loading && profile?.id === authenticatedUserId && profile) return <Navigate to={homeFor(profile.role)} replace />;
  if (session && needsOnboarding && !loading && session.user.id === authenticatedUserId) return <Navigate to="/onboarding" replace />;
  async function createAnotherAccount() {
    setBusyAction("account"); setAccountError("");
    try {
      await signOut("local");
      setSwitchingAccount(true);
      navigate("/register");
    } catch { setAccountError("Unable to switch accounts. Please try again."); }
    finally { setBusyAction(null); }
  }
  if (profile && !register && !switchingAccount && !formStarted && !error && !authenticatedUserId) return <section className="auth-account" aria-labelledby="account-name">
    <div className="auth-account__identity">
      {profile.avatarPath ? <Avatar avatarPath={profile.avatarPath} name={profile.fullName} size="xl" className="auth-account__avatar" /> : typeof avatarUrl === "string" && avatarUrl.startsWith("https://") && !avatarFailed
        ? <img className="auth-account__avatar" src={avatarUrl} alt={profile.fullName} referrerPolicy="no-referrer" onError={() => setAvatarFailed(true)} />
        : <Avatar name={profile.fullName} className="auth-account__avatar" />}
      <h1 id="account-name" className="heading">{profile.fullName}</h1>
      <p className="auth-account__role">{profile.role === "TUTOR" ? "Tutor" : "Student"}</p>
    </div>
    {accountError && <Banner tone="danger">{accountError}</Banner>}
    <div className="auth-account__actions">
      <Button aria-label={`Continue as ${profile.fullName}`} disabled={busy || loading} onClick={() => { setAuthenticatedUserId(profile.id); }}>Continue</Button>
      <Button variant="secondary" disabled={busy} onClick={() => { setSwitchingAccount(true); setError(""); }}>Use another account</Button>
    </div>
    <Button className="auth-account__create" variant="ghost" loading={busyAction === "account"} disabled={loading || busy} onClick={() => { void createAnotherAccount(); }}>Create new account</Button>
  </section>;
  async function google() {
    const attempt = ++googleAttempt.current;
    setBusyAction("google"); setError("");
    try {
      await prepareIdentity();
      if (attempt !== googleAttempt.current) return;
      const options = googleOAuthOptions(window.location.origin);
      const { data, error } = await authClient().auth.signInWithOAuth({ ...options, options: { ...options.options, skipBrowserRedirect: true } });
      if (attempt !== googleAttempt.current) return;
      if (error) throw error;
      if (data.url) window.location.assign(data.url);
    } catch (error) { if (attempt === googleAttempt.current) setError(error instanceof Error ? error.message : "Unable to start Google sign-in."); }
    finally { if (attempt === googleAttempt.current) setBusyAction(null); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setExistingAccount(false); setAuthenticatedUserId(null);
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email")).trim();
    const password = String(data.get("password"));
    const fullName = String(data.get("fullName") ?? "").trim();
    const emailValidation = validateEmail(email);
    setEmailError(emailValidation);
    if (emailValidation) return;
    if (!password) { setError("Enter your password."); return; }
    if (register && !accountType) { setError("Choose your account type."); return; }
    const validation = register ? validateRegistration(fullName, password, String(data.get("confirmation"))) : "";
    if (validation) { setError(validation); return; }
    googleAttempt.current += 1;
    setBusyAction("password");
    try {
      await prepareIdentity();
      const client = authClient();
      if (register) {
        const { data: signup, error } = await client.auth.signUp({ email, password, options: {
          data: { full_name: fullName, account_type: data.get("accountType") },
          emailRedirectTo: `${window.location.origin}/email-verified`,
        } });
        if (error?.code === "user_already_exists" || error?.code === "email_exists" ||
          (!error && signup?.user?.identities?.length === 0)) {
          setExistingAccount(true);
          return;
        }
        if (error) throw error;
        if (!signup?.user) throw new Error("Unable to create your account. Please try again.");
        navigate("/resend-verification", { state: { email, sent: true } });
      } else {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) {
          if (error.code === "invalid_credentials") throw new Error("No account matches these credentials. Check your email and password, or create an account.");
          throw error;
        }
        if (!data.user || !data.session) throw new Error("Unable to sign in. Please try again.");
        setAuthenticatedUserId(data.user.id);
      }
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to authenticate. Try again."); }
    finally { setBusyAction(null); }
  }
  return <section style={{ display: "grid", gap: "var(--space-4)" }}>
    {switchingAccount && profile && !register && <Button className="auth-account__back" variant="ghost" icon="chevron-left" onClick={() => { setSwitchingAccount(false); setFormStarted(false); setError(""); }} disabled={busy}>Back to your account</Button>}
    {!register && params.get("password") === "updated" && <Banner tone="success">Password updated. Sign in with your new password.</Banner>}
    <h1 className="heading">{register ? "Create account" : "Sign in"}</h1>
    <Button type="button" variant="secondary" loading={busyAction === "google"} disabled={loading || busy} onClick={() => { void google(); }}><span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)" }}><GoogleIcon />Continue with Google</span></Button>
    <div className="auth-divider"><span>OR</span></div>
    <form noValidate onSubmit={submit} onChange={() => { setFormStarted(true); setError(""); setExistingAccount(false); }} style={{ display: "grid", gap: "var(--space-4)" }} aria-busy={busyAction === "password" || loading}>
    {register && <><TextField name="fullName" label="Full name" autoComplete="name" required maxLength={100} />
      <AccountTypePicker value={accountType} onChange={setAccountType} disabled={busyAction === "password"} /></>}
    <TextField name="email" label="Email" type="email" autoComplete="email" required maxLength={254} error={emailError} onBlur={(event) => setEmailError(validateEmail(event.currentTarget.value))} onChange={() => setEmailError("")} />
    <PasswordField name="password" label="Password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={register ? "new-password" : "current-password"} required minLength={register ? 8 : undefined} hint={register ? PASSWORD_REQUIREMENTS : undefined} />
    {register && <PasswordField name="confirmation" label="Confirm password" matchValue={password} autoComplete="new-password" required />}
    {(error || profileError) && <Banner tone="danger">{error || profileError}</Banner>}
    {existingAccount && <Banner tone="warning" title="This email is already registered">
      Use your existing account to <Link to="/sign-in">sign in</Link>.
    </Banner>}
    <Button type="submit" loading={busyAction === "password"} disabled={loading || busyAction === "password" || busyAction === "account"}>{register ? "Create account" : "Sign in"}</Button>
    </form>
    {!register && <Link to="/forgot-password">Forgot password?</Link>}
    <p>{register ? "Already have an account? " : "New to MeoDesk? "}<Link to={register ? "/sign-in" : "/register"}>{register ? "Sign in" : "Create an account"}</Link></p>
  </section>;
}
