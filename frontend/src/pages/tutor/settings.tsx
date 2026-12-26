import { ChangePassword } from "../../components/common/change-password";
import { PageHeader } from "../../components/common/page-header";
import { ProfileForm } from "../../features/profile/profile-form";
export function SettingsPage() {
  return <>
    <PageHeader title="Settings" description="Account and workspace settings." />
    <div style={{ display: "grid", gap: "var(--space-5)" }}>
      <ProfileForm />
      <ChangePassword />
    </div>
  </>;
}
