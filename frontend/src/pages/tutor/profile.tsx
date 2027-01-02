import { PageHeader } from "../../components/common/page-header";
import { ProfileForm } from "../../features/profile/profile-form";

export function ProfilePage() {
  return <>
    <PageHeader title="Manage profile" />
    <ProfileForm />
  </>;
}
