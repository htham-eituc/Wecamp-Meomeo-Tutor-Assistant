import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { useAuth } from "../../auth/auth-context";
import { Icon } from "../../components/ui";
import { classChatPath } from "./class-chat";
import { getMessagingService } from "./messaging-service";
import "./messaging.css";

/** The signed-in profile, or null where there is no auth provider (the link then renders nothing). */
function useOptionalProfile() {
  try {
    return useAuth().profile ?? null;
  } catch {
    return null;
  }
}

/** A "Messages" link from a class to its group thread, with the unread count as text. */
export function ClassChatLink({ classId }: { classId: string }) {
  const profile = useOptionalProfile();
  const [unread, setUnread] = useState(0);
  const userId = profile?.id;
  const userName = profile?.fullName;
  const role = profile?.role;

  useEffect(() => {
    if (!userId || !userName || !role) return;
    let cancelled = false;
    getMessagingService({ id: userId, name: userName, role })
      .listConversations()
      .then((conversations) => {
        const chat = conversations.find((conversation) => conversation.classId === classId);
        if (!cancelled) setUnread(chat?.unreadCount ?? 0);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [userId, userName, role, classId]);

  if (!role) return null;
  return (
    <Link to={classChatPath(role, classId)} className="pw-btn pw-btn--secondary pw-btn--sm">
      <Icon name="message" size={16} />
      <span>{unread > 0 ? `Messages, ${unread} unread` : "Messages"}</span>
    </Link>
  );
}
