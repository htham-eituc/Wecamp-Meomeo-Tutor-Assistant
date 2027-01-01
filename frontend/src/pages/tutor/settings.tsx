import { ChangePassword } from "../../components/common/change-password";
import { PageHeader } from "../../components/common/page-header";
import { MfaSecurity } from '../../components/common/mfa-security';
import { useAuth } from '../../auth/auth-context';

export function SettingsPage() {
  const { profile } = useAuth();
  return <>
    <PageHeader title="Settings" description="Account security and privacy." />
    <ChangePassword />
    {profile?.role === 'TUTOR' && <div style={{ paddingTop: 'var(--space-6)' }}><MfaSecurity /></div>}
  </>;
}
