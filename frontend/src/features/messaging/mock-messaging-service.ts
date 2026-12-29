import { validateImage } from "./attachment-validation";
import { messageText } from "./rich-message";
import { GROUP_MIN_RECIPIENTS } from "./constants";
import { createSeed, FIXTURE_DIRECTORY, FLAKY_ATTACHMENT_ID, type Directory } from "./fixtures";
import { countUnread } from "./messages";
import type { MessagingService } from "./messaging-service";
import { defaultGroupName, validateNewChat } from "./new-chat";
import { runSearch } from "./search";
import type {
  AttachmentStatus,
  Conversation,
  ConversationFilter,
  ConversationKind,
  ConversationMember,
  CurrentUser,
  Message,
  MessageAttachment,
  SendMessageInput,
  UploadedImage,
} from "./types";

/** Switches that force failures so the error states can be tested. */
export type MockFailures = {
  /** The next upload fails. */
  failNextUpload: boolean;
  /** The next send fails. */
  failNextSend: boolean;
  /** The next signed-URL request fails, whatever the attachment. */
  failNextUrl: boolean;
  /** Uploads of files whose name contains this text fail. Empty turns it off. */
  uploadNameIncludes: string;
  /** The first send with exactly this body fails. Empty turns it off. */
  sendBodyOnce: string;
  /** Attachments whose first signed-URL request fails. */
  urlFailsOnce: Set<string>;
};

export function mockFailures(overrides: Partial<MockFailures> = {}): MockFailures {
  return {
    failNextUpload: false,
    failNextSend: false,
    failNextUrl: false,
    uploadNameIncludes: "",
    sendBodyOnce: "",
    urlFailsOnce: new Set([FLAKY_ATTACHMENT_ID]),
    ...overrides,
  };
}

type MockOptions = {
  user: CurrentUser;
  failures?: MockFailures;
  delay?: number;
  now?: () => Date;
  /** Classes and students the mock is built from. Defaults to the fixtures. */
  loadDirectory?: () => Promise<Directory>;
  /** When true, the other person answers a direct message a few seconds later. */
  autoReply?: boolean;
  autoReplyDelay?: number;
};

type StoredAttachment = MessageAttachment & { status: AttachmentStatus; url: string };

type StoredMember = ConversationMember & { leftAt: string | null };

type StoredConversation = {
  id: string;
  kind: ConversationKind;
  name: string;
  classId: string | null;
  members: StoredMember[];
  lastReadAt: string | null;
};

/** A grey placeholder, so the mock needs no network. */
function placeholderImage(label: string): string {
  const safe = label.replace(/[<>&"]/g, "");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">` +
    `<rect width="320" height="200" fill="#e5e5e5"/>` +
    `<text x="160" y="105" font-family="sans-serif" font-size="16" text-anchor="middle" fill="#555">${safe}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function createMockMessagingService(options: MockOptions): MessagingService {
  const { user } = options;
  const failures = options.failures ?? mockFailures();
  const delay = options.delay ?? 250;
  const now = options.now ?? (() => new Date());
  const wait = () => new Promise<void>((resolve) => setTimeout(resolve, delay));

  const me: ConversationMember = { id: user.id, name: user.name, role: user.role };
  const messages: Message[] = [];
  const conversations: StoredConversation[] = [];
  const attachments = new Map<string, StoredAttachment>();
  // Same sender and clientRequestId always map to the one stored message.
  const byRequest = new Map<string, Message>();
  let students: Directory["students"] = [];

  let sequence = 0;
  let lastStamp = 0;
  /** Strictly increasing, so "since" never skips or repeats a message. */
  function stamp(): string {
    lastStamp = Math.max(lastStamp + 1, now().getTime());
    return new Date(lastStamp).toISOString();
  }

  // The directory loads once. A failed or empty load falls back to the fixtures.
  const ready: Promise<void> = Promise.resolve()
    .then(() => (options.loadDirectory ? options.loadDirectory() : FIXTURE_DIRECTORY))
    .catch(() => FIXTURE_DIRECTORY)
    .then((loaded) => {
      const directory = loaded.classes.length === 0 && loaded.students.length === 0 ? FIXTURE_DIRECTORY : loaded;
      const seed = createSeed(user, now(), directory);
      students = directory.students;
      for (const item of seed.conversations) {
        conversations.push({
          id: item.id,
          kind: item.kind,
          name: item.name,
          classId: item.classId,
          members: item.members.map((member) => ({ ...member, leftAt: null })),
          lastReadAt: item.readMinutesAgo === null ? null : new Date(now().getTime() - item.readMinutesAgo * 60_000).toISOString(),
        });
      }
      for (const message of seed.messages) {
        messages.push(message);
        byRequest.set(`${message.senderId}:${message.clientRequestId}`, message);
        lastStamp = Math.max(lastStamp, Date.parse(message.createdAt));
        if (message.attachment) {
          attachments.set(message.attachment.id, {
            ...message.attachment,
            status: "READY",
            url: placeholderImage(message.attachment.fileName),
          });
        }
      }
    });

  function find(conversationId: string): StoredConversation {
    const conversation = conversations.find((item) => item.id === conversationId);
    const self = conversation?.members.find((member) => member.id === user.id);
    if (!conversation || !self || self.leftAt) throw new Error("This conversation could not be found.");
    return conversation;
  }

  function insert(
    conversationId: string,
    sender: { id: string; name: string },
    input: SendMessageInput,
    attachment: MessageAttachment | null,
    system = false,
  ): Message {
    sequence += 1;
    const message: Message = {
      id: `msg-${sequence}`,
      conversationId,
      clientRequestId: input.clientRequestId,
      senderId: sender.id,
      senderName: sender.name,
      body: system ? input.body : input.body.trim(),
      attachment,
      ...(system ? { system: true } : {}),
      createdAt: stamp(),
    };
    messages.push(message);
    byRequest.set(`${sender.id}:${input.clientRequestId}`, message);
    return message;
  }

  function insertSystem(conversationId: string, body: string) {
    sequence += 1;
    insert(conversationId, { id: "system", name: "" }, { conversationId, clientRequestId: `system-${sequence}`, body, attachmentId: null }, null, true);
  }

  function activeMembers(conversation: StoredConversation): ConversationMember[] {
    return conversation.members
      .filter((member) => !member.leftAt)
      .map(({ id, name, role }) => ({ id, name, role }));
  }

  function threadOf(conversation: StoredConversation) {
    return messages
      .filter((message) => message.conversationId === conversation.id)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }

  function view(conversation: StoredConversation): Conversation {
    const thread = threadOf(conversation);
    const last = thread[thread.length - 1];
    return {
      id: conversation.id,
      kind: conversation.kind,
      name: conversation.name,
      classId: conversation.classId,
      members: activeMembers(conversation),
      lastMessagePreview: last ? messageText(last.body) || "Sent an image" : "",
      lastMessageSenderName: last?.senderName ?? null,
      lastMessageHasAttachment: !!last?.attachment,
      lastMessageAt: last?.createdAt ?? null,
      lastReadAt: conversation.lastReadAt,
      unreadCount: countUnread(thread, conversation.lastReadAt, user.id),
    };
  }

  function visibleConversations(): Conversation[] {
    return conversations
      .filter((conversation) => conversation.members.some((member) => member.id === user.id && !member.leftAt))
      .map(view)
      .sort((a, b) => Date.parse(b.lastMessageAt ?? "1970-01-01") - Date.parse(a.lastMessageAt ?? "1970-01-01"));
  }

  function requireTutor() {
    if (user.role !== "TUTOR") throw new Error("Only a tutor can do this.");
  }

  function requireGroup(conversationId: string): StoredConversation {
    const conversation = find(conversationId);
    if (conversation.kind !== "GROUP") throw new Error("This only works in a group chat.");
    return conversation;
  }

  function linkedStudents(studentIds: string[]) {
    return [...new Set(studentIds)].map((id) => students.find((student) => student.id === id)!);
  }

  return {
    async listConversations() {
      await ready;
      await wait();
      return visibleConversations();
    },

    async listMessages(conversationId, since) {
      await ready;
      await wait();
      const conversation = find(conversationId);
      const after = since === null ? Number.NEGATIVE_INFINITY : Date.parse(since);
      return threadOf(conversation).filter((message) => Date.parse(message.createdAt) > after);
    },

    async sendMessage(input) {
      await ready;
      await wait();
      const conversation = find(input.conversationId);
      const existing = byRequest.get(`${user.id}:${input.clientRequestId}`);
      if (existing) return existing;

      const attachment = input.attachmentId ? attachments.get(input.attachmentId) : undefined;
      if (input.attachmentId && !attachment) throw new Error("This image could not be found. Attach it again.");
      if (attachment && attachment.status !== "READY") throw new Error("The image is not ready yet.");
      if (input.body.trim() === "" && !attachment) throw new Error("Write a message or attach an image to send.");

      if (failures.failNextSend || (failures.sendBodyOnce !== "" && input.body.trim() === failures.sendBodyOnce)) {
        failures.failNextSend = false;
        failures.sendBodyOnce = "";
        throw new Error("The message could not be sent.");
      }

      const message = insert(
        conversation.id,
        user,
        input,
        attachment ? { id: attachment.id, fileName: attachment.fileName, mimeType: attachment.mimeType } : null,
      );

      const replier = conversation.members.find((member) => member.id !== user.id);
      if (options.autoReply && conversation.kind === "DIRECT" && replier) {
        setTimeout(() => {
          sequence += 1;
          insert(
            conversation.id,
            replier,
            { conversationId: conversation.id, clientRequestId: `auto-reply-${sequence}`, body: "Thank you, I will check and reply soon.", attachmentId: null },
            null,
          );
        }, options.autoReplyDelay ?? 3000);
      }
      return message;
    },

    async markRead(conversationId) {
      await ready;
      await wait();
      find(conversationId).lastReadAt = stamp();
    },

    async uploadImage(file): Promise<UploadedImage> {
      await ready;
      sequence += 1;
      const id = `att-${sequence}`;
      const url = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : placeholderImage(file.name);
      const stored: StoredAttachment = { id, fileName: file.name, mimeType: file.type, status: "UPLOADING", url };
      attachments.set(id, stored);
      await wait();

      const rejected = validateImage(file);
      const forced =
        failures.failNextUpload ||
        (failures.uploadNameIncludes !== "" && file.name.toLowerCase().includes(failures.uploadNameIncludes));
      failures.failNextUpload = false;
      if (rejected || forced) {
        stored.status = "FAILED";
        throw new Error(rejected ?? "The image could not be uploaded.");
      }
      stored.status = "READY";
      return { id, fileName: file.name, mimeType: file.type, status: "READY" };
    },

    async getAttachmentUrl(attachmentId) {
      await ready;
      await wait();
      const attachment = attachments.get(attachmentId);
      if (!attachment) throw new Error("This image could not be found.");
      if (failures.failNextUrl || failures.urlFailsOnce.has(attachmentId)) {
        failures.failNextUrl = false;
        failures.urlFailsOnce.delete(attachmentId);
        throw new Error("The image link could not be loaded.");
      }
      return attachment.url;
    },

    async searchMessages(query: string, filter: ConversationFilter = "ALL") {
      await ready;
      await wait();
      // Only conversations the user can still see are searched.
      const items = visibleConversations().map((conversation) => ({
        conversation,
        messages: threadOf(find(conversation.id)),
      }));
      return runSearch(items, query, filter);
    },

    async listMediaForConversation(conversationId) {
      await ready;
      await wait();
      const conversation = find(conversationId);
      return threadOf(conversation)
        .filter((message) => message.attachment !== null)
        .map((message) => ({
          messageId: message.id,
          attachment: message.attachment as MessageAttachment,
          senderName: message.senderName,
          createdAt: message.createdAt,
        }))
        .reverse();
    },

    async listSelectableStudents() {
      await ready;
      await wait();
      requireTutor();
      return students.map((student) => ({ ...student }));
    },

    async createConversation(input) {
      await ready;
      await wait();
      requireTutor();
      const problem = validateNewChat(input, students);
      if (problem) throw new Error(problem);
      const chosen = linkedStudents(input.studentIds);

      if (chosen.length < GROUP_MIN_RECIPIENTS) {
        // One direct thread per tutor and student pair.
        const student = chosen[0];
        const existing = conversations.find(
          (conversation) =>
            conversation.kind === "DIRECT" &&
            conversation.members.some((member) => member.id === student.id && !member.leftAt),
        );
        if (existing) return view(existing);
        const created: StoredConversation = {
          id: `conv-new-${++sequence}`,
          kind: "DIRECT",
          name: student.name,
          classId: null,
          members: [{ ...me, leftAt: null }, { id: student.id, name: student.name, role: "STUDENT", leftAt: null }],
          lastReadAt: stamp(),
        };
        conversations.push(created);
        return view(created);
      }

      const created: StoredConversation = {
        id: `conv-new-${++sequence}`,
        kind: "GROUP",
        name: input.name.trim() || defaultGroupName(chosen.map((student) => student.name)),
        classId: null,
        members: [
          { ...me, leftAt: null },
          ...chosen.map((student): StoredMember => ({ id: student.id, name: student.name, role: "STUDENT", leftAt: null })),
        ],
        lastReadAt: stamp(),
      };
      conversations.push(created);
      return view(created);
    },

    async renameConversation(conversationId, name) {
      await ready;
      await wait();
      requireTutor();
      const conversation = requireGroup(conversationId);
      if (name.trim() === "") throw new Error("Give the group a name.");
      conversation.name = name.trim();
      return view(conversation);
    },

    async addMembers(conversationId, studentIds) {
      await ready;
      await wait();
      requireTutor();
      const conversation = requireGroup(conversationId);
      const problem = validateNewChat({ studentIds, name: "" }, students);
      if (problem) throw new Error(problem);
      for (const student of linkedStudents(studentIds)) {
        const existing = conversation.members.find((member) => member.id === student.id);
        if (existing && !existing.leftAt) continue;
        if (existing) existing.leftAt = null;
        else conversation.members.push({ id: student.id, name: student.name, role: "STUDENT", leftAt: null });
        insertSystem(conversation.id, `${student.name} was added to the group`);
      }
      return view(conversation);
    },

    async leaveConversation(conversationId) {
      await ready;
      await wait();
      const conversation = requireGroup(conversationId);
      const self = conversation.members.find((member) => member.id === user.id)!;
      insertSystem(conversation.id, `${user.name} left the group`);
      self.leftAt = stamp();
    },
  };
}
