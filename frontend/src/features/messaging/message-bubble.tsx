import { Avatar, Button } from "../../components/ui";
import { AttachmentImage } from "./attachment-image";
import { MessageContent } from './message-content';
import { formatMessageTime } from "./messages";
import type { MessagingService } from "./messaging-service";
import type { ConversationKind, MessageAttachment } from "./types";
import { TutorProfileButton } from '../profile/tutor-profile-button';

export type BubbleData = {
  tutorProfileId?: string;
  senderAvatarPath?: string | null;
  key: string;
  messageId: string | null;
  system: boolean;
  mine: boolean;
  senderName: string;
  body: string;
  attachment: MessageAttachment | null;
  createdAt: string;
  sendState: "SENT" | "SENDING" | "FAILED";
};

type Props = {
  data: BubbleData;
  kind: ConversationKind;
  service: MessagingService;
  onRetry: (key: string) => void;
  onAiReply?: (id: string) => void;
};

export function MessageBubble({ data, kind, service, onRetry, onAiReply }: Props) {
  const showSender = kind !== "DIRECT";
  if (data.system) {
    return (
      <li className="msg-system" data-message-id={data.messageId ?? undefined}>
        {data.body}
      </li>
    );
  }
  return (
    <li className={`msg-item ${data.mine ? "msg-item--mine" : "msg-item--theirs"}`}>
      {data.tutorProfileId ? <TutorProfileButton tutorId={data.tutorProfileId} name={data.senderName} avatarPath={data.senderAvatarPath} avatarOnly /> : <Avatar name={data.senderName} avatarPath={data.senderAvatarPath} size="sm" className="msg-message-avatar" />}
      <div className="msg-bubble" data-message-id={data.messageId ?? undefined} tabIndex={-1}>
        {showSender && <p className="msg-sender">{data.mine ? "You" : data.senderName}</p>}
        {data.attachment && (
          <AttachmentImage service={service} attachmentId={data.attachment.id} fileName={data.attachment.fileName} />
        )}
        {data.body && <MessageContent body={data.body} />}
        <p className="msg-meta">
          <time dateTime={data.createdAt}>{formatMessageTime(data.createdAt)}</time>
          {data.sendState === "SENDING" && <span>Sending...</span>}
          {data.sendState === "FAILED" && (
            <>
              <span>Not sent.</span>
              <Button variant="ghost" size="sm" aria-label="Retry sending message" onClick={() => onRetry(data.key)}>
                Retry
              </Button>
            </>
          )}
        </p>
      </div>
      {onAiReply && data.messageId && <Button className="msg-ai-action" variant="ghost" size="sm" aria-label="AI Reply" title="Draft an AI reply" onClick={() => onAiReply(data.messageId!)}><span aria-hidden="true">✦</span></Button>}
    </li>
  );
}
