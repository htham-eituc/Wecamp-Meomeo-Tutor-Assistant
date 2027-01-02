import { useServerQuery } from "../hooks/use-server-query";
import type { Profile } from "./auth-context";
import { cacheTimes } from "../lib/query-client";
import { useState, type ReactNode } from 'react';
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
  const [signoutError, setSignoutError] = useState("");
  const query = useServerQuery(["me"], signal => apiRequest<{ profile: Profile }>("/api/me", { signal, headers: { Authorization: `Bearer ${token}` } }), { enabled: Boolean(initialized && token), staleTime: cacheTimes.reference });
  const denied = query.error instanceof ApiError && [401, 403, 404, 422].includes(query.error.status);
  const required = Boolean(query.error && (!denied || query.error instanceof ApiError && query.error.code === "MFA_REQUIRED"));
  const state = { required, error: signoutError || (required && !(query.error instanceof ApiError && query.error.code === "MFA_REQUIRED") ? "Unable to verify MFA status. Please retry." : "") };
  if (!initialized || token && query.isPending) return <LogoLoader fullScreen />;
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
        <Button onClick={() => void query.refetch()}>Retry</Button>
      </Card> : <MfaSecurity login onSuccess={() => void query.refetch()} />}
      <footer className="mfa-gate__footer">
        <p>Want to use a different account?</p>
        <Button variant="ghost" onClick={() => { void signOut('local').catch(() => setSignoutError('Unable to sign out. Retry.')); }}>Sign out</Button>
      </footer>
    </div>
  </main>;
}
