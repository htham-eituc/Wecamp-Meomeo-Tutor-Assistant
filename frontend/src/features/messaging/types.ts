/**
 * CLASS: the one group thread each class has. DIRECT: one tutor and one student.
 * GROUP: a custom group chat started by a tutor.
 * PROPOSAL: GROUP is frontend-only for now. It needs PO and backend approval
 * (including a database kind) before the real API can store it.
 */
export type ConversationKind = "CLASS" | "DIRECT" | "GROUP";

export type ConversationFilter = "ALL" | "UNREAD" | "GROUPS";

export type ConversationMember = {
  avatarPath?: string | null;
  id: string;
  name: string;
  role: "TUTOR" | "STUDENT";
};

export type AttachmentStatus = "UPLOADING" | "READY" | "FAILED";

export type CurrentUser = {
  avatarPath?: string | null;
  id: string;
  name: string;
  role: "TUTOR" | "STUDENT";
};

export type Conversation = {
  avatarPath?: string | null;
  id: string;
  kind: ConversationKind;
  /** Class name for a class thread, the other person's name for a direct one, the group name for a group chat. */
  name: string;
  /** The class a CLASS thread belongs to, null for the other kinds. */
  classId: string | null;
  /** People still in the thread. Someone who left is not listed. */
  members: ConversationMember[];
  lastMessagePreview: string;
  lastMessageSenderName?: string | null;
  lastMessageHasAttachment?: boolean;
  /** ISO time of the last message, null when the thread is empty. */
  lastMessageAt: string | null;
  /** ISO time the current user last opened the thread, null when never. */
  lastReadAt: string | null;
  unreadCount: number;
};

export type MessageAttachment = {
  id: string;
  fileName: string;
  mimeType: string;
};

export type Message = {
  senderAvatarPath?: string | null;
  id: string;
  conversationId: string;
  /** Client-generated id; the same id is never stored twice. */
  clientRequestId: string;
  senderId: string;
  /** Included by the API so historical student messages remain eligible for AI drafts. */
  senderRole?: 'TUTOR' | 'STUDENT';
  senderName: string;
  body: string;
  attachment: MessageAttachment | null;
  /** A plain line such as "Leo left the group". It has no sender and never counts as unread. */
  system?: boolean;
  /** ISO time set by the service. */
  createdAt: string;
};

export type SendMessageInput = {
  conversationId: string;
  clientRequestId: string;
  body: string;
  attachmentId: string | null;
};

/** Result of a finished upload. A failed upload is reported by rejecting. */
export type UploadedImage = MessageAttachment & { status: "READY" };

/** A message the user sent that the service has not confirmed yet. */
export type PendingMessage = {
  clientRequestId: string;
  conversationId: string;
  body: string;
  attachment: MessageAttachment | null;
  createdAt: string;
  state: "SENDING" | "FAILED";
};

/** A search result: a conversation whose name matched (message null), or one message that matched. */
export type SearchHit = {
  conversation: Conversation;
  message: Message | null;
};

export type MediaItem = {
  messageId: string;
  attachment: MessageAttachment;
  senderName: string;
  createdAt: string;
};

export type SelectableStudent = {
  id: string;
  name: string;
  /** Only a student with a connected account can be chatted with. */
  linked: boolean;
};

export type CreateConversationInput = {
  studentIds: string[];
  /** Group name. Ignored for a direct chat, optional for a group chat. */
  name: string;
};
