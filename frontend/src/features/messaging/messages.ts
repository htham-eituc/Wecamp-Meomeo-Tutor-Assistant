import type { AttachmentStatus, Conversation, ConversationKind, Message, PendingMessage } from "./types";

export function conversationPreview(conversation: Conversation): string {
  const preview = conversation.lastMessagePreview.trim() || (conversation.lastMessageHasAttachment || conversation.lastMessageAt ? 'Sent an image' : 'No messages yet');
  return conversation.kind !== 'DIRECT' && conversation.lastMessageSenderName
    ? `${conversation.lastMessageSenderName}: ${preview}` : preview;
}

/** Messages from other people that arrived after the user last read the thread. */
export function countUnread(
  messages: readonly Pick<Message, "senderId" | "createdAt" | "system">[],
  lastReadAt: string | null,
  currentUserId: string,
): number {
  const readAt = lastReadAt === null ? Number.NEGATIVE_INFINITY : Date.parse(lastReadAt);
  return messages.filter(
    (message) => !message.system && message.senderId !== currentUserId && Date.parse(message.createdAt) > readAt,
  ).length;
}

export function unreadLabel(count: number): string {
  return count > 0 ? `${count} unread` : "";
}

/** Adds new messages to a thread. A message already there (same id or clientRequestId) is kept once. */
export function mergeMessages(existing: readonly Message[], incoming: readonly Message[]): Message[] {
  const byKey = new Map<string, Message>();
  for (const message of [...existing, ...incoming]) {
    const key = message.clientRequestId || message.id;
    if (!byKey.has(key)) byKey.set(key, message);
  }
  return [...byKey.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** Pending sends the thread does not contain yet. */
export function unconfirmed(pending: readonly PendingMessage[], messages: readonly Message[]): PendingMessage[] {
  const confirmed = new Set(messages.map((message) => message.clientRequestId));
  return pending.filter((item) => !confirmed.has(item.clientRequestId));
}

export type SendCheck = { ok: true } | { ok: false; reason: string };

/** The rule behind the Send button: text or a ready image, and never an unfinished upload. */
export function checkCanSend(text: string, attachment: { status: AttachmentStatus } | null): SendCheck {
  if (attachment?.status === "UPLOADING") {
    return { ok: false, reason: "Wait for the image to finish uploading before you send." };
  }
  if (attachment?.status === "FAILED") {
    return { ok: false, reason: "The image did not upload. Retry it or remove it to send." };
  }
  if (text.trim() === "" && attachment === null) {
    return { ok: false, reason: "Write a message or attach an image to send." };
  }
  return { ok: true };
}

export function formatMessageTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString([], { day: "numeric", month: "short" });
}

export function newClientRequestId(): string {
  return crypto.randomUUID();
}

export function kindLabel(kind: ConversationKind): string {
  if (kind === "CLASS") return "Class group";
  if (kind === "GROUP") return "Group chat";
  return "Direct";
}
