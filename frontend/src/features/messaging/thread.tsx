import { useEffect, useRef, useState } from "react";

import { EmptyState } from "../../components/common/empty-state";
import { Avatar, Banner, Button } from "../../components/ui";
import { Composer } from "./composer";
import { MessageBubble, type BubbleData } from "./message-bubble";
import { kindLabel, unconfirmed } from "./messages";
import type { MessagingService } from "./messaging-service";
import type { Conversation, CurrentUser } from "./types";
import { useThread } from "./use-thread";
import { TutorProfileButton } from '../profile/tutor-profile-button';

type Props = {
  service: MessagingService;
  conversation: Conversation;
  currentUser: CurrentUser;
  /** Set on narrow screens, where the thread replaces the list. */
  onBack?: () => void;
  onChanged: () => void;
  infoOpen: boolean;
  onToggleInfo: () => void;
  /** A message to scroll to once the thread has loaded (from a search result). */
  focusMessageId?: string | null;
};

export function Thread({ service, conversation, currentUser, onBack, onChanged, infoOpen, onToggleInfo, focusMessageId }: Props) {
  const { status, messages, pending, announcement, send, retry, reload } = useThread({
    service,
    conversationId: conversation.id,
    currentUser,
    onChanged,
  });
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [aiMessageId, setAiMessageId] = useState<string | null>(null);
  const memberRoles = new Map(conversation.members.map(member => [member.id, member.role]));
  const directTutor = currentUser.role === 'STUDENT' && conversation.kind === 'DIRECT' ? conversation.members.find(member => member.role === 'TUTOR') : undefined;
  const studentMessageIds = new Set(messages.filter(m => !m.system && (m.senderRole ?? memberRoles.get(m.senderId)) === 'STUDENT').map(m => m.id));

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const bubbles: BubbleData[] = [
    ...messages.map((m): BubbleData => ({
      key: m.clientRequestId,
      messageId: m.id,
      tutorProfileId: currentUser.role === 'STUDENT' && (m.senderRole ?? memberRoles.get(m.senderId)) === 'TUTOR' ? m.senderId : undefined,
      system: m.system === true,
      mine: m.senderId === currentUser.id,
      senderName: m.senderName,
      senderAvatarPath: m.senderAvatarPath ?? conversation.members.find(member => member.id === m.senderId)?.avatarPath,
      body: m.body,
      attachment: m.attachment,
      createdAt: m.createdAt,
      sendState: "SENT",
    })),
    ...unconfirmed(pending, messages).map((p): BubbleData => ({
      key: p.clientRequestId,
      messageId: null,
      system: false,
      mine: true,
      senderName: currentUser.name,
      senderAvatarPath: currentUser.avatarPath,
      body: p.body,
      attachment: p.attachment,
      createdAt: p.createdAt,
      sendState: p.state,
    })),
  ];

  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [bubbles.length, status]);

  // Coming from a search result: bring the matching message into view and focus it.
  useEffect(() => {
    if (status !== "ready" || !focusMessageId) return;
    const target = Array.from(scroller.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? []).find(
      (element) => element.dataset.messageId === focusMessageId,
    );
    target?.scrollIntoView?.({ block: "center" });
    target?.focus();
  }, [status, focusMessageId]);

  return (
    <section className="msg-thread" aria-label={`Conversation with ${conversation.name}`}>
      <header className="msg-thread__header">
        {onBack && (
          <Button variant="ghost" size="sm" icon="chevron-left" onClick={onBack}>
            Back
          </Button>
        )}
        {directTutor ? <TutorProfileButton tutorId={directTutor.id} name={directTutor.name} avatarPath={directTutor.avatarPath ?? conversation.avatarPath} avatarOnly /> : <Avatar name={conversation.name} avatarPath={conversation.avatarPath} size="sm" />}
        <div className="msg-thread__title">
          <h2 className="msg-thread__name" ref={heading} tabIndex={-1}>
            {conversation.name}
          </h2>
          <p className="msg-thread__kind">{kindLabel(conversation.kind)}</p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          icon="info"
          className="msg-thread__info"
          aria-expanded={infoOpen}
          onClick={onToggleInfo}
        >
          Info
        </Button>
      </header>

      <div className="msg-thread__scroll" ref={scroller} role="region" aria-label="Messages" tabIndex={0}>
        {status === "error" && (
          <Banner
            tone="danger"
            title="Could not load messages"
            action={
              <Button variant="secondary" size="sm" onClick={reload}>
                Retry
              </Button>
            }
          />
        )}
        {status === "ready" && bubbles.length === 0 && (
          <EmptyState title="No messages yet" body="Send the first message in this conversation." art={null} />
        )}
        {status === "ready" && bubbles.length > 0 && (
          <ul className="msg-messages">
            {bubbles.map((bubble) => (
              <MessageBubble key={bubble.key} data={bubble} kind={conversation.kind} service={service} onRetry={retry}
                onAiReply={currentUser.role === 'TUTOR' && bubble.messageId && studentMessageIds.has(bubble.messageId) ? setAiMessageId : undefined} />
            ))}
          </ul>
        )}
      </div>

      {/* Announces only batches of new messages from other people, never every poll. */}
      <div className="pw-visually-hidden" role="status" aria-live="polite">
        {announcement.text && <span key={announcement.id}>{announcement.text}</span>}
      </div>

      <Composer service={service} conversationId={conversation.id} onSend={send} aiMessageId={aiMessageId} onCloseAi={() => setAiMessageId(null)} />
    </section>
  );
}
