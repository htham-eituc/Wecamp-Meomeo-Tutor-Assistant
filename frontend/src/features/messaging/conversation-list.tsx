import { Avatar } from "../../components/ui";
import { formatMessageTime, kindLabel, unreadLabel } from "./messages";
import type { Conversation } from "./types";

type Props = {
  conversations: Conversation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

export function ConversationList({ conversations, selectedId, onSelect }: Props) {
  return (
    <ul className="msg-list" aria-label="Conversations">
      {conversations.map((conversation) => {
        const unread = unreadLabel(conversation.unreadCount);
        return (
          <li key={conversation.id}>
            <button
              type="button"
              className="msg-row"
              aria-current={conversation.id === selectedId ? "true" : undefined}
              onClick={() => onSelect(conversation.id)}
            >
              <Avatar name={conversation.name} avatarPath={conversation.avatarPath} />
              <span className="msg-row__main">
                <span className={`msg-row__name${unread ? " msg-row__name--unread" : ""}`}>{conversation.name}</span>
                <span className="msg-row__kind">{kindLabel(conversation.kind)}</span>
                <span className="msg-row__preview">{conversation.lastMessagePreview || "No messages yet"}</span>
              </span>
              <span className="msg-row__side">
                {conversation.lastMessageAt && (
                  <time dateTime={conversation.lastMessageAt}>{formatMessageTime(conversation.lastMessageAt)}</time>
                )}
                {unread && <span className="msg-row__unread">{unread}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
