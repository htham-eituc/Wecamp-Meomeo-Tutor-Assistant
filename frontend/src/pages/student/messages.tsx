import { useAuth } from "../../auth/auth-context";
import { MessagesScreen } from "../../features/messaging/messages-screen";

export function StudentMessagesPage() {
  const { profile } = useAuth();
  return (
    <>
      {profile && <MessagesScreen currentUser={{ id: profile.id, name: profile.fullName, avatarPath: profile.avatarPath, role: "STUDENT" }} />}
    </>
  );
}
