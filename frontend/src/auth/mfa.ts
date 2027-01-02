import { authClient } from '../lib/supabase';

export async function verifiedFactors() {
  const { data, error } = await authClient().auth.mfa.listFactors();
  if (error) throw error;
  return data.totp.filter(f => f.status === 'verified');
}

export async function verifyTotp(factorId: string, code: string) {
  if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code from your authenticator app.');
  const mfa = authClient().auth.mfa;
  const challenge = await mfa.challenge({ factorId });
  if (challenge.error) throw new Error('Unable to create a challenge. Please retry.');
  const result = await mfa.verify({ factorId, challengeId: challenge.data.id, code });
  if (result.error) throw new Error('Invalid code or expired challenge. Enter the current code and retry.');
}

export async function disableTotp(factorId: string, code: string) {
  await verifyTotp(factorId, code);
  const { error } = await authClient().auth.mfa.unenroll({ factorId });
  if (error) throw error;
  window.dispatchEvent(new Event('meodesk:mfa-changed'));
}
