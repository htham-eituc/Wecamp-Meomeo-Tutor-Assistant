import { useEffect, useState } from 'react';
import { authClient } from '../../lib/supabase';
import { verifiedFactors, verifyTotp, disableTotp } from '../../auth/mfa';
import { Card } from '../ui/card';
import { Button } from '../ui/button';
import { OtpCodeInput } from '../ui/otp-code-input';
import { Banner } from '../ui/banner';
import { Select } from '../ui/select';

export function MfaSecurity({ login = false, onSuccess }: { login?: boolean; onSuccess?: () => void }) {
  const [factors, setFactors] = useState<{ id: string }[]>([]);
  const [setup, setSetup] = useState<{ id: string; secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  async function load() { setBusy(true); setError(''); try { setFactors(await verifiedFactors()); } catch { setError('Unable to load MFA settings. Retry.'); } finally { setBusy(false); } }
  useEffect(() => {
    let active = true;
    void verifiedFactors().then(items => { if (active) setFactors(items); })
      .catch(() => { if (active) setError('Unable to load MFA settings. Retry.'); })
      .finally(() => { if (active) setBusy(false); });
    const changed = () => { void load(); };
    window.addEventListener('meodesk:mfa-changed', changed);
    return () => { active = false; window.removeEventListener('meodesk:mfa-changed', changed); };
  }, []);
  async function action(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try { await operation(); setCode(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to complete MFA verification.'); }
    finally { setBusy(false); }
  }
  return <Card as="section" className={login ? 'mfa-gate__card' : undefined} padding="lg" style={{ maxWidth: 560, display: 'grid', gap: 'var(--space-4)' }}>
    {login ? <header className="mfa-gate__intro">
      <span className="mfa-gate__badge">Two-step verification</span>
      <h1 className="heading">Verify your identity</h1>
      <p>One more step to your workspace. Enter the six-digit code from your authenticator app.</p>
    </header> : <>
      <h2 className="heading">Multi-factor authentication</h2>
      <p>Add an authenticator app for an extra sign-in verification step.</p>
    </>}
    {error && <Banner tone="danger">{error}</Banner>}
    {message && <Banner tone="success">{message}</Banner>}
    {!login && factors.length > 0 && <p>MFA is enabled. Removing the last authenticator disables MFA.</p>}
    {error && !setup && <Button disabled={busy} onClick={() => void load()}>Retry MFA settings</Button>}
    {setup && <div style={{ display: 'grid', justifyItems: 'center', gap: 'var(--space-3)', textAlign: 'center', minWidth: 0 }}>
      <img src={setup.qr.startsWith('data:') ? setup.qr : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.qr)}`} alt="Scan with your authenticator app" width={220} style={{ maxWidth: '100%', height: 'auto' }} />
      <p>Scan the QR code, or enter this setup key manually:</p>
      <code style={{ overflowWrap: 'anywhere', maxWidth: '100%' }}>{setup.secret}</code>
    </div>}
    {factors.length > 0 || setup ? <form aria-busy={busy} onSubmit={e => { e.preventDefault(); void action(async () => {
      const id = setup?.id ?? factors.find(f => f.id === selected)?.id ?? factors[0].id;
      if (login || setup) { await verifyTotp(id, code); setSetup(null); setFactors(await verifiedFactors()); setMessage(login ? 'Identity verified.' : 'MFA enabled.'); onSuccess?.(); }
      else { await disableTotp(id, code); setFactors(await verifiedFactors()); setMessage('Authenticator removed.'); }
    }); }} style={{ display: 'grid', gap: 'var(--space-3)' }}>
      {factors.length > 1 && !setup && <Select label="Authenticator" disabled={busy} value={factors.find(f => f.id === selected)?.id ?? factors[0].id} onChange={e => setSelected(e.target.value)} options={factors.map((f, i) => ({ value: f.id, label: `Authenticator ${i + 1}` }))} />}
      <OtpCodeInput value={code} onChange={setCode} disabled={busy} />
      <Button type="submit" loading={busy} disabled={busy || !/^\d{6}$/.test(code)}>{login ? 'Verify and continue' : setup ? 'Verify and enable MFA' : 'Verify and remove authenticator'}</Button>
    </form> : !login && <Button disabled={busy || !!error} loading={busy} onClick={() => void action(async () => {
      const { data, error } = await authClient().auth.mfa.enroll({ factorType: 'totp', friendlyName: `MeoDesk ${Date.now()}` });
      if (error) throw error;
      setSetup({ id: data.id, secret: data.totp.secret, qr: data.totp.qr_code });
    })}>Enable MFA</Button>}
    {setup && <Button variant="secondary" disabled={busy} onClick={() => void action(async () => {
      const { error } = await authClient().auth.mfa.unenroll({ factorId: setup.id });
      if (error) throw error;
      setSetup(null);
    })}>Cancel setup</Button>}
  </Card>;
}
