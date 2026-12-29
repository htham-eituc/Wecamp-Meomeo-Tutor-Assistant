import { useId } from 'react';
import { Avatar } from "../../components/ui";
import { conversationPreview, formatMessageTime, kindLabel, unreadLabel } from "./messages";
import type { Conversation } from "./types";

type Props = {
  conversations: Conversation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

export function ConversationList({ conversations, selectedId, onSelect }: Props) {
  const listId = useId();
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
              aria-label={`${conversation.name}, ${kindLabel(conversation.kind)}${unread ? `, ${unread}` : ''}`}
              aria-describedby={`${listId}-${conversation.id}-preview`}
              onClick={() => onSelect(conversation.id)}
            >
              <Avatar name={conversation.name} avatarPath={conversation.avatarPath} />
              <span className="msg-row__main">
                <span className={`msg-row__name${unread ? " msg-row__name--unread" : ""}`}>{conversation.name}</span>
                <span className="msg-row__kind">{kindLabel(conversation.kind)}</span>
                <span id={`${listId}-${conversation.id}-preview`} className="msg-row__preview">{conversationPreview(conversation)}</span>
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
