import { createMockMessagingService, mockFailures } from "./mock-messaging-service";
import { createApiMessagingService } from './api-messaging-service';
import { fetchClasses } from "../../services/class-service";
import { listStudents } from "../students/student-service";
import { listStudentClasses } from "../student-portal/student-portal-service";
import type { Directory } from "./fixtures";
import type { Reply, ReplyOptions } from '@wecamp/messaging';
import type {
  Conversation,
  ConversationFilter,
  CreateConversationInput,
  CurrentUser,
  MediaItem,
  Message,
  SearchHit,
  SelectableStudent,
  SendMessageInput,
  UploadedImage,
} from "./types";

/**
 * Everything the messaging screen needs from the outside world.
 * The mock below implements it today; a real API client implements it later.
 * Rejections carry a message that is safe to show to the user.
 */
export interface MessagingService {
  dispose?(): void;
  hasUnreadMessages?(): Promise<boolean>;
  generateReply?(options: ReplyOptions, signal?: AbortSignal): Promise<Reply>;
  subscribe?(id: string, listener: () => void): () => void;
  uploadImageForConversation?(id: string, file: File): Promise<UploadedImage>;
  listConversations(): Promise<Conversation[]>;
  /** Messages created after `since` (an ISO time), or the whole thread when `since` is null. */
  listMessages(conversationId: string, since: string | null): Promise<Message[]>;
  /** Sending the same clientRequestId again returns the message already stored. */
  sendMessage(input: SendMessageInput): Promise<Message>;
  markRead(conversationId: string): Promise<void>;
  /** Resolves when the image is READY and rejects when the upload FAILED. */
  uploadImage(file: File): Promise<UploadedImage>;
  getAttachmentUrl(attachmentId: string): Promise<string>;
  /** Searches conversation names and message text, then applies the filter. */
  searchMessages(query: string, filter?: ConversationFilter): Promise<SearchHit[]>;
  /** Images shared in the conversation, newest first. */
  listMediaForConversation(conversationId: string): Promise<MediaItem[]>;
  /** Students a tutor can start a chat with. Includes students who are not linked yet. */
  listSelectableStudents(): Promise<SelectableStudent[]>;
  /**
   * One student opens (or creates) the one direct thread with them.
   * GROUP_MIN_RECIPIENTS or more creates a group chat. Class threads are never created here.
   */
  createConversation(input: CreateConversationInput): Promise<Conversation>;
  renameConversation(conversationId: string, name: string): Promise<Conversation>;
  addMembers(conversationId: string, studentIds: string[]): Promise<Conversation>;
  /** The person leaves a group chat and stops seeing it. History stays for the others. */
  leaveConversation(conversationId: string): Promise<void>;
}

/** The mock builds its class threads and student list from the real data when it can. */
async function loadDirectory(user: CurrentUser): Promise<Directory> {
  if (user.role === "TUTOR") {
    const [classes, students] = await Promise.all([fetchClasses(), listStudents()]);
    return {
      classes: classes
        .filter((item) => item.status !== "ARCHIVED")
        .map((item) => ({ id: item.id, name: item.name, tutorName: user.name })),
      students: students
        .filter((student) => student.status === "ACTIVE")
        .map((student) => ({ id: student.id, name: student.fullName, linked: student.linked })),
    };
  }
  const classes = await listStudentClasses();
  return {
    classes: classes
      .filter((item) => item.enrollment !== null)
      .map((item) => ({ id: item.id, name: item.name, tutorName: item.tutorName })),
    students: [],
  };
}

const services = new Map<string, MessagingService>();

export function resetMessagingServices() {
  services.forEach(service => service.dispose?.());
  services.clear();
}

/**
 * The one place that chooses the implementation.
 * To use the real API, return its client here instead of the mock.
 */
export function getMessagingService(user: CurrentUser): MessagingService {
  let service = services.get(user.id);
  if (!service) {
    service = import.meta.env.MODE !== 'test' ? createApiMessagingService() : createMockMessagingService({
      user,
      // In development, name an image "fail" or send the message "/fail" to try the error states.
      failures: import.meta.env.DEV ? mockFailures({ uploadNameIncludes: "fail", sendBodyOnce: "/fail" }) : mockFailures(),
      loadDirectory: () => loadDirectory(user),
      autoReply: true,
    });
    services.set(user.id, service);
  }
  return service;
}
