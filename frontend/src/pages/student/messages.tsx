import { useAuth } from "../../auth/auth-context";
import { PageHeader } from "../../components/common/page-header";
import { MessagesScreen } from "../../features/messaging/messages-screen";

export function StudentMessagesPage() {
  const { profile } = useAuth();
  return (
    <>
      <PageHeader title="Messages" description="Class groups and direct conversations." />
      {profile && <MessagesScreen currentUser={{ id: profile.id, name: profile.fullName, avatarPath: profile.avatarPath, role: "STUDENT" }} />}
    </>
  );
}
