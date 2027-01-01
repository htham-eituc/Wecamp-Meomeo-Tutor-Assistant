import { useEffect, useState, type ReactNode } from 'react';
import { useAuth } from './auth-context';
import { apiRequest, ApiError } from '../services/api';
import { MfaSecurity } from '../components/common/mfa-security';
import { Button } from '../components/ui/button';
import { LogoLoader } from '../components/common/logo-loader';
import { Card } from '../components/ui/card';
import { Banner } from '../components/ui/banner';
import logoUrl from '../assets/meodesk-logo-round-yellow.svg';
import './mfa-gate.css';

export function MfaGate({ children }: { children: ReactNode }) {
  const { session, initialized, signOut } = useAuth();
  const token = session?.access_token;
  const [state, setState] = useState<{ token?: string; required: boolean; error?: string }>({ required: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    if (!token) return;
    // The backend uses the stored role, never editable browser/user metadata.
    void apiRequest('/api/me', { headers: { Authorization: `Bearer ${token}` } }).then(() => {
      if (active) setState({ token, required: false });
    }).catch((error: unknown) => {
      if (!active) return;
      if (error instanceof ApiError && error.code === 'MFA_REQUIRED') setState({ token, required: true });
      else if (error instanceof ApiError && [401, 403, 404, 422].includes(error.status)) setState({ token, required: false }); // Existing auth/onboarding guards handle denial.
      else setState({ token, required: true, error: 'Unable to verify MFA status. Please retry.' });
    });
    return () => { active = false; };
  }, [token, attempt]);
  if (!initialized || token && state.token !== token) return <LogoLoader fullScreen />;
  if (!token || !state.required) return children;
  return <main className="mfa-gate">
    <div className="mfa-gate__content">
      <header className="mfa-gate__brand">
        <img src={logoUrl} alt="MeoDesk" width={88} height={88} />
        <span>MeoDesk</span>
      </header>
      {state.error ? <Card className="mfa-gate__error" padding="lg">
        <h1 className="heading">Verify your identity</h1>
        <Banner tone="danger">{state.error}</Banner>
        <Button onClick={() => setAttempt(n => n + 1)}>Retry</Button>
      </Card> : <MfaSecurity login onSuccess={() => setAttempt(n => n + 1)} />}
      <footer className="mfa-gate__footer">
        <p>Want to use a different account?</p>
        <Button variant="ghost" onClick={() => { void signOut('local').catch(() => setState({ token, required: true, error: 'Unable to sign out. Retry.' })); }}>Sign out</Button>
      </footer>
    </div>
  </main>;
}
