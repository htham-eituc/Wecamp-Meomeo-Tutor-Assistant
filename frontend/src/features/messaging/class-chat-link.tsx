import { useConversations } from "./queries";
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
export function ClassChatLink({ classId, iconOnly = false }: { classId: string; iconOnly?: boolean }) {
  const profile = useOptionalProfile();
  const userId = profile?.id;
  const userName = profile?.fullName;
  const role = profile?.role;

  const service = userId && userName && role ? getMessagingService({ id: userId, name: userName, role }) : null;
  const query = useConversations(service);
  const unread = query.data?.find(conversation => conversation.classId === classId)?.unreadCount ?? 0;

  if (!role) return null;
  return (
    <Link to={classChatPath(role, classId)} className={`pw-btn pw-btn--secondary${iconOnly ? ' pw-btn--sm pw-btn--icon-only class-card__chat-button' : ''}`} aria-label={unread > 0 ? `Messages, ${unread} unread` : 'Messages'} title={unread > 0 ? `Messages, ${unread} unread` : 'Messages'}>
      <Icon name="message" size={iconOnly ? 16 : 20} />
      {iconOnly ? unread > 0 && <span className="class-card__chat-unread" aria-hidden="true" /> : <span>{unread > 0 ? `Messages, ${unread} unread` : "Messages"}</span>}
    </Link>
  );
}
