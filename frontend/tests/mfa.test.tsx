import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from './test-utils';
import { MfaSecurity } from '../src/components/common/mfa-security';
import { MfaGate } from '../src/auth/mfa-gate';
import { SettingsPage } from '../src/pages/tutor/settings';
import { apiRequest, ApiError } from '../src/services/api';
vi.mock('../src/services/api', async importOriginal => ({ ...await importOriginal<typeof import('../src/services/api')>(), apiRequest: vi.fn() }));
vi.mock('../src/features/profile/profile-form', () => ({ ProfileForm: () => <p>Profile form</p> }));
const mock = vi.hoisted(() => ({
  role: 'TUTOR' as 'TUTOR' | 'STUDENT',
  factors: [] as { id: string; status: string }[],
  enroll: vi.fn(), challenge: vi.fn(), verify: vi.fn(), unenroll: vi.fn(),
}));
vi.mock('../src/auth/auth-context', async importOriginal => ({ ...await importOriginal<typeof import("../src/auth/auth-context")>(), useAuth: () => ({ session: { access_token: 'token' }, profile: { role: mock.role }, initialized: true, signOut: vi.fn() }) }));
vi.mock('../src/components/common/change-password', () => ({ ChangePassword: () => <p>Password settings</p> }));
vi.mock('../src/lib/supabase', () => ({ authClient: () => ({ auth: { mfa: {
  listFactors: async () => ({ data: { totp: mock.factors }, error: null }),
  getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1' }, error: null }),
  enroll: mock.enroll, challenge: mock.challenge, verify: mock.verify, unenroll: mock.unenroll,
} } }) }));
beforeEach(() => {
  vi.clearAllMocks(); mock.factors = []; mock.role = 'TUTOR';
  vi.mocked(apiRequest).mockResolvedValue({ profile: { role: 'STUDENT' } });
  mock.enroll.mockResolvedValue({ data: { id: 'factor', totp: { qr_code: '<svg/>', secret: 'manual-secret' } }, error: null });
  mock.challenge.mockResolvedValue({ data: { id: 'fresh-challenge' }, error: null });
  mock.verify.mockImplementation(async () => { mock.factors = [{ id: 'factor', status: 'verified' }]; return { error: null }; });
  mock.unenroll.mockImplementation(async () => { mock.factors = []; return { error: null }; });
});
afterEach(cleanup);
async function enterCode() { fireEvent.paste(await screen.findByLabelText('Digit 1 of 6'), { clipboardData: { getData: () => '123456' } }); }
it('supports six digit boxes, auto-advance, paste, keyboard navigation and incomplete-code protection', async () => {
  mock.factors = [{ id: 'factor', status: 'verified' }];
  render(<MfaSecurity />);
  const first = await screen.findByLabelText('Digit 1 of 6');
  const second = screen.getByLabelText('Digit 2 of 6');
  const button = screen.getByRole('button', { name: 'Verify and remove authenticator' });
  expect(button).toHaveProperty('disabled', true);
  fireEvent.change(first, { target: { value: '1' } });
  expect(document.activeElement).toBe(second);
  fireEvent.keyDown(second, { key: 'Backspace' });
  expect(first).toHaveProperty('value', '');
  expect(document.activeElement).toBe(first);
  fireEvent.paste(first, { clipboardData: { getData: () => '123 456' } });
  expect(screen.getAllByRole('textbox').map(input => (input as HTMLInputElement).value)).toEqual(['1', '2', '3', '4', '5', '6']);
  expect(button).toHaveProperty('disabled', false);
  fireEvent.keyDown(screen.getByLabelText('Digit 6 of 6'), { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(screen.getByLabelText('Digit 5 of 6'));
});
it('offers MFA settings to tutors only', async () => {
  const page = render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));
  expect(await screen.findByText('Multi-factor authentication')).toBeTruthy();
  page.unmount(); mock.role = 'STUDENT';
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));
  expect(screen.queryByText('Multi-factor authentication')).toBeNull();
});
it('enrolls through Supabase and shows QR and manual secret before verifying', async () => {
  render(<MfaSecurity />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enable MFA' })).toHaveProperty('disabled', false));
  fireEvent.click(screen.getByRole('button', { name: 'Enable MFA' }));
  expect(await screen.findByText('manual-secret')).toBeTruthy();
  expect(screen.getByAltText('Scan with your authenticator app')).toBeTruthy();
  await enterCode(); fireEvent.click(screen.getByRole('button', { name: 'Verify and enable MFA' }));
  expect(await screen.findByText('MFA enabled.')).toBeTruthy();
  expect(mock.verify).toHaveBeenCalledWith({ factorId: 'factor', challengeId: 'fresh-challenge', code: '123456' });
  expect(screen.queryByText('manual-secret')).toBeNull();
});
it('requires OTP at login and keeps application children hidden at aal1', async () => {
  vi.mocked(apiRequest).mockRejectedValue(new ApiError(401, 'Verify MFA', { code: 'MFA_REQUIRED' }));
  mock.factors = [{ id: 'factor', status: 'verified' }];
  render(<MfaGate><p>Protected application</p></MfaGate>);
  expect(await screen.findByText('Verify your identity')).toBeTruthy();
  expect(screen.queryByText('Protected application')).toBeNull();
});
it('verifies a login code through a fresh native challenge before continuing', async () => {
  mock.factors = [{ id: 'factor', status: 'verified' }];
  const success = vi.fn();
  render(<MfaSecurity login onSuccess={success} />);
  await enterCode(); fireEvent.click(screen.getByRole('button', { name: 'Verify and continue' }));
  await waitFor(() => expect(success).toHaveBeenCalledOnce());
  expect(mock.challenge).toHaveBeenCalledWith({ factorId: 'factor' });
});
it('allows users without enrolled MFA through the optional gate', async () => {
  render(<MfaGate><p>Protected application</p></MfaGate>);
  expect(await screen.findByText('Protected application')).toBeTruthy();
});
it('verifies before disabling a registered factor', async () => {
  mock.factors = [{ id: 'factor', status: 'verified' }];
  render(<MfaSecurity />); await enterCode();
  fireEvent.click(screen.getByRole('button', { name: 'Verify and remove authenticator' }));
  expect(await screen.findByText('Authenticator removed.')).toBeTruthy();
  expect(mock.unenroll).toHaveBeenCalledWith({ factorId: 'factor' });
  expect(mock.verify.mock.invocationCallOrder[0]).toBeLessThan(mock.unenroll.mock.invocationCallOrder[0]);
});
it('invalid or expired OTP never removes the factor and permits retry', async () => {
  mock.factors = [{ id: 'factor', status: 'verified' }];
  mock.verify.mockResolvedValue({ error: { message: 'expired' } });
  render(<MfaSecurity />); await enterCode();
  fireEvent.click(screen.getByRole('button', { name: 'Verify and remove authenticator' }));
  expect(await screen.findByText(/Invalid code or expired challenge/)).toBeTruthy();
  expect(mock.unenroll).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Verify and remove authenticator' })).toHaveProperty('disabled', false);
});
