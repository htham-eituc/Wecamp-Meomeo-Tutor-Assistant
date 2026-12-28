import { Avatar, Button } from "../../components/ui";
import { AttachmentImage } from "./attachment-image";
import { richHtml } from "./rich-message";
import { formatMessageTime } from "./messages";
import type { MessagingService } from "./messaging-service";
import type { ConversationKind, MessageAttachment } from "./types";

export type BubbleData = {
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
};

export function MessageBubble({ data, kind, service, onRetry }: Props) {
  const showSender = kind !== "DIRECT";
  const html = richHtml(data.body);
  if (data.system) {
    return (
      <li className="msg-system" data-message-id={data.messageId ?? undefined}>
        {data.body}
      </li>
    );
  }
  return (
    <li className={`msg-item ${data.mine ? "msg-item--mine" : "msg-item--theirs"}`}>
      <Avatar name={data.senderName} avatarPath={data.senderAvatarPath} size="sm" className="msg-message-avatar" />
      <div className="msg-bubble" data-message-id={data.messageId ?? undefined} tabIndex={-1}>
        {showSender && <p className="msg-sender">{data.mine ? "You" : data.senderName}</p>}
        {data.attachment && (
          <AttachmentImage service={service} attachmentId={data.attachment.id} fileName={data.attachment.fileName} />
        )}
        {data.body && (html === null ? <p className="msg-body">{data.body}</p> : <div className="msg-body msg-rich" dangerouslySetInnerHTML={{ __html: html }} />)}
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
    </li>
  );
}
