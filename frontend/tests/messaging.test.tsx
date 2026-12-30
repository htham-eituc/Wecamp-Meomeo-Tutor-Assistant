import { describe, expect, it } from "vitest";

import { validateImage } from "../src/features/messaging/attachment-validation";
import { classChatPath } from "../src/features/messaging/class-chat";
import { MAX_IMAGE_BYTES } from "../src/features/messaging/constants";
import {
  checkCanSend,
  countUnread,
  mergeMessages,
  unreadLabel,
} from "../src/features/messaging/messages";
import { createMockMessagingService, mockFailures } from "../src/features/messaging/mock-messaging-service";
import { chatModeFor, defaultGroupName, startChatLabel, validateNewChat } from "../src/features/messaging/new-chat";
import { filterConversations, makeSnippet, runSearch } from "../src/features/messaging/search";
import type { Conversation, CurrentUser, Message } from "../src/features/messaging/types";

const user: CurrentUser = { id: "me", name: "Me", role: "TUTOR" };
const student: CurrentUser = { id: "stu", name: "Student", role: "STUDENT" };

function makeService(failures = mockFailures()) {
  return createMockMessagingService({ user, failures, delay: 0 });
}

function image(name = "a.png", type = "image/png", size = 1000): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("idempotent send in the mock", () => {
  it("never creates a second message for the same clientRequestId", async () => {
    const service = makeService();
    const input = { conversationId: "conv-ielts", clientRequestId: "req-1", body: "Hello", attachmentId: null };
    const first = await service.sendMessage(input);
    const second = await service.sendMessage(input);
    expect(second.id).toBe(first.id);
    const mine = (await service.listMessages("conv-ielts", null)).filter((m) => m.clientRequestId === "req-1");
    expect(mine).toHaveLength(1);
  });

  it("stores the message once when a failed send is retried with the same id", async () => {
    const failures = mockFailures({ failNextSend: true });
    const service = makeService(failures);
    const input = { conversationId: "conv-ielts", clientRequestId: "req-2", body: "Retry me", attachmentId: null };
    await expect(service.sendMessage(input)).rejects.toThrow();
    await service.sendMessage(input);
    const all = await service.listMessages("conv-ielts", null);
    expect(all.filter((m) => m.clientRequestId === "req-2")).toHaveLength(1);
  });

  it("rejects an empty send", async () => {
    const service = makeService();
    await expect(
      service.sendMessage({ conversationId: "conv-ielts", clientRequestId: "req-3", body: "   ", attachmentId: null }),
    ).rejects.toThrow();
  });

  it("returns only newer messages for a since time", async () => {
    const service = makeService();
    const all = await service.listMessages("conv-ielts", null);
    const since = all[all.length - 1].createdAt;
    expect(await service.listMessages("conv-ielts", since)).toHaveLength(0);
    await service.sendMessage({ conversationId: "conv-ielts", clientRequestId: "req-4", body: "New", attachmentId: null });
    expect(await service.listMessages("conv-ielts", since)).toHaveLength(1);
  });
});

describe("uploads in the mock", () => {
  it("becomes READY and can then be sent", async () => {
    const service = makeService();
    const uploaded = await service.uploadImage(image());
    expect(uploaded.status).toBe("READY");
    const message = await service.sendMessage({
      conversationId: "conv-ielts",
      clientRequestId: "req-5",
      body: "",
      attachmentId: uploaded.id,
    });
    expect(message.attachment?.id).toBe(uploaded.id);
  });

  it("fails when forced, and a failed attachment cannot be sent", async () => {
    const service = makeService(mockFailures({ failNextUpload: true }));
    await expect(service.uploadImage(image())).rejects.toThrow();
    await expect(
      service.sendMessage({ conversationId: "conv-ielts", clientRequestId: "req-6", body: "", attachmentId: "att-1" }),
    ).rejects.toThrow();
  });

  it("fails a signed URL once, then works", async () => {
    const service = makeService(mockFailures({ failNextUrl: true }));
    await expect(service.getAttachmentUrl("att-cue-card")).rejects.toThrow();
    await expect(service.getAttachmentUrl("att-cue-card")).resolves.toContain("data:image");
  });

  it("lists the shared images of a conversation, newest first", async () => {
    const service = makeService();
    const media = await service.listMediaForConversation("conv-ielts");
    expect(media.map((item) => item.attachment.id)).toEqual(["att-cue-card"]);
    expect(await service.listMediaForConversation("conv-maths")).toEqual([]);
  });
});

describe("attachment validation", () => {
  it("accepts jpeg, png and webp up to the limit", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp"]) {
      expect(validateImage({ type, size: MAX_IMAGE_BYTES })).toBeNull();
    }
  });
  it("rejects other types and files over the limit", () => {
    expect(validateImage({ type: "image/gif", size: 10 })).toMatch(/not supported/);
    expect(validateImage({ type: "application/pdf", size: 10 })).toMatch(/not supported/);
    expect(validateImage({ type: "image/png", size: MAX_IMAGE_BYTES + 1 })).toMatch(/too large/);
    expect(validateImage({ type: "image/png", size: 0 })).toMatch(/empty/);
  });
});

describe("unread and send rules", () => {
  const at = (n: number) => new Date(2026, 0, 1, 10, n).toISOString();
  const msg = (senderId: string, n: number, system = false): Message => ({
    id: `m${n}`, conversationId: "c", clientRequestId: `r${n}`, senderId, senderName: senderId, body: "x", attachment: null, createdAt: at(n), ...(system ? { system: true } : {}),
  });

  it("counts only other people's messages after the last read time", () => {
    const thread = [msg("other", 1), msg("me", 2), msg("other", 3), msg("other", 4), msg("system", 5, true)];
    expect(countUnread(thread, at(1), "me")).toBe(2);
    expect(countUnread(thread, null, "me")).toBe(3);
    expect(countUnread(thread, at(4), "me")).toBe(0);
    expect(unreadLabel(2)).toBe("2 unread");
    expect(unreadLabel(0)).toBe("");
  });

  it("keeps a message once when merging", () => {
    const merged = mergeMessages([msg("other", 1)], [msg("other", 1), msg("other", 2)]);
    expect(merged.map((m) => m.id)).toEqual(["m1", "m2"]);
  });

  it("blocks empty sends and unfinished attachments", () => {
    expect(checkCanSend("  ", null).ok).toBe(false);
    expect(checkCanSend("hi", null).ok).toBe(true);
    expect(checkCanSend("", { status: "READY" }).ok).toBe(true);
    expect(checkCanSend("hi", { status: "UPLOADING" }).ok).toBe(false);
    expect(checkCanSend("hi", { status: "FAILED" }).ok).toBe(false);
  });
});

describe("search and filter", () => {
  const conv = (id: string, kind: Conversation["kind"], name: string, unreadCount: number): Conversation => ({
    id, kind, name, classId: null, members: [], lastMessagePreview: "", lastMessageAt: null, lastReadAt: null, unreadCount,
  });
  const message = (conversationId: string, body: string, n: number): Message => ({
    id: `${conversationId}-${n}`, conversationId, clientRequestId: `${conversationId}-${n}`, senderId: "x", senderName: "X", body, attachment: null,
    createdAt: new Date(2026, 0, 1, 10, n).toISOString(),
  });
  const items = [
    { conversation: conv("a", "CLASS", "Piano grade 3", 0), messages: [message("a", "Practise scales", 1)] },
    { conversation: conv("b", "DIRECT", "Linh Tran", 2), messages: [message("b", "Scales question", 1)] },
    { conversation: conv("c", "GROUP", "Mai, Leo", 1), messages: [message("c", "Bring pencils", 1)] },
  ];

  it("matches names and message text, ignoring case and accents", () => {
    expect(runSearch(items, "SCALES", "ALL").map((hit) => hit.conversation.id)).toEqual(["a", "b"]);
    expect(runSearch(items, "piano", "ALL")[0].message).toBeNull();
    expect(runSearch([{ conversation: conv("d", "DIRECT", "\u0110\u1EA1t", 0), messages: [] }], "dat", "ALL")).toHaveLength(1);
    expect(runSearch(items, "  ", "ALL")).toEqual([]);
  });

  it("combines the filter with the search text", () => {
    expect(runSearch(items, "scales", "UNREAD").map((hit) => hit.conversation.id)).toEqual(["b"]);
    expect(runSearch(items, "scales", "GROUPS").map((hit) => hit.conversation.id)).toEqual(["a"]);
    expect(filterConversations(items.map((i) => i.conversation), "GROUPS").map((c) => c.id)).toEqual(["a", "c"]);
  });

  it("cuts a snippet around the match", () => {
    const snippet = makeSnippet("Please practise the C major scale every single day of the week", "scale", 10);
    expect(snippet?.match).toBe("scale");
    expect(snippet?.before.startsWith("...")).toBe(true);
    expect(makeSnippet("hello", "xyz")).toBeNull();
  });

  it("searches through the mock service and skips groups the user left", async () => {
    const service = makeService();
    expect((await service.searchMessages("cue card")).length).toBeGreaterThan(0);
    const group = (await service.listConversations()).find((c) => c.kind === "GROUP")!;
    expect((await service.searchMessages("pencils")).length).toBeGreaterThan(0);
    await service.leaveConversation(group.id);
    expect(await service.searchMessages("pencils")).toEqual([]);
  });
});

describe("new chat and group rules", () => {
  const students = [
    { id: "s1", name: "Mai Le", linked: true },
    { id: "s2", name: "Leo Vo", linked: true },
    { id: "s3", name: "Bao Do", linked: false },
  ];

  it("decides direct or group from the number of students", () => {
    expect(chatModeFor(0)).toBe("NONE");
    expect(chatModeFor(1)).toBe("DIRECT");
    expect(chatModeFor(2)).toBe("GROUP");
    expect(startChatLabel(1)).toBe("Start chat");
    expect(startChatLabel(3)).toBe("Start group chat");
    expect(defaultGroupName(["Mai Le", "Leo Vo"])).toBe("Mai, Leo");
  });

  it("rejects no students and unlinked students", () => {
    expect(validateNewChat({ studentIds: [], name: "" }, students)).not.toBeNull();
    expect(validateNewChat({ studentIds: ["s3"], name: "" }, students)).toMatch(/not linked/);
    expect(validateNewChat({ studentIds: ["s1", "s2"], name: "" }, students)).toBeNull();
  });

  it("reuses the one direct thread per student and builds a default group name", async () => {
    const service = makeService();
    const first = await service.createConversation({ studentIds: ["person-linh"], name: "" });
    const again = await service.createConversation({ studentIds: ["person-linh"], name: "ignored" });
    expect(again.id).toBe(first.id);
    expect(first.kind).toBe("DIRECT");
    const group = await service.createConversation({ studentIds: ["person-mai", "person-leo"], name: "" });
    expect(group.kind).toBe("GROUP");
    expect(group.name).toBe("Mai, Leo");
    await expect(service.createConversation({ studentIds: ["person-bao"], name: "" })).rejects.toThrow(/not linked/);
    await expect(service.createConversation({ studentIds: [], name: "" })).rejects.toThrow();
  });

  it("lets a tutor rename and add members, and hides a group from the member who left", async () => {
    const service = makeService();
    const group = await service.createConversation({ studentIds: ["person-mai", "person-leo"], name: "" });
    expect((await service.renameConversation(group.id, "Workshop")).name).toBe("Workshop");
    expect((await service.addMembers(group.id, ["person-minh"])).members).toHaveLength(4);
    await service.leaveConversation(group.id);
    expect((await service.listConversations()).some((c) => c.id === group.id)).toBe(false);
    await expect(service.listMessages(group.id, null)).rejects.toThrow();
  });

  it("applies group rules: class threads cannot be renamed and students cannot start chats", async () => {
    const service = makeService();
    await expect(service.renameConversation("conv-ielts", "Nope")).rejects.toThrow();
    const asStudent = createMockMessagingService({ user: student, delay: 0 });
    await expect(asStudent.createConversation({ studentIds: ["person-mai"], name: "" })).rejects.toThrow();
  });
});

describe("class chat path", () => {
  it("builds the role route with the class id", () => {
    expect(classChatPath("TUTOR", "c1")).toBe("/tutor/messages?class=c1");
    expect(classChatPath("STUDENT", "a b")).toBe("/student/messages?class=a%20b");
  });
});

describe("review pass: attachments, unread, group history, class threads", () => {
  it("rejects a send that points at a FAILED upload and never at a missing one", async () => {
    const service = makeService(mockFailures({ failNextUpload: true }));
    await expect(service.uploadImage(image())).rejects.toThrow();
    await expect(
      service.sendMessage({ conversationId: "conv-ielts", clientRequestId: "r-fail", body: "caption", attachmentId: "att-1" }),
    ).rejects.toThrow(/not ready/);
    await expect(
      service.sendMessage({ conversationId: "conv-ielts", clientRequestId: "r-missing", body: "caption", attachmentId: "att-404" }),
    ).rejects.toThrow(/could not be found/);
  });

  it("rejects wrong type and size at upload time, as the backend would", async () => {
    const service = makeService();
    await expect(service.uploadImage(image("a.gif", "image/gif"))).rejects.toThrow(/not supported/);
    await expect(service.uploadImage(image("big.png", "image/png", MAX_IMAGE_BYTES + 1))).rejects.toThrow(/too large/);
  });

  it("opening a thread sets its unread count to 0, and only a closed thread gains unread from a reply", async () => {
    const service = createMockMessagingService({ user, delay: 0, autoReply: true, autoReplyDelay: 0 });
    const before = await service.listConversations();
    const direct = before.find((c) => c.id === "conv-direct")!;
    const ielts = before.find((c) => c.id === "conv-ielts")!;
    expect(direct.unreadCount).toBe(1);
    expect(ielts.unreadCount).toBe(2);

    await service.markRead("conv-direct");
    await service.markRead("conv-ielts");
    expect((await service.listConversations()).every((c) => c.id !== "conv-direct" || c.unreadCount === 0)).toBe(true);

    await service.sendMessage({ conversationId: "conv-direct", clientRequestId: "ping", body: "Ping", attachmentId: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const after = await service.listConversations();
    expect(after.find((c) => c.id === "conv-direct")!.unreadCount).toBe(1);
    expect(after.find((c) => c.id === "conv-ielts")!.unreadCount).toBe(0);
    await service.markRead("conv-direct");
    expect((await service.listConversations()).find((c) => c.id === "conv-direct")!.unreadCount).toBe(0);
  });

  it("adds a system line when members are added, and hides the thread from the member who left", async () => {
    const service = makeService();
    const group = await service.createConversation({ studentIds: ["person-mai", "person-leo"], name: "" });
    await service.addMembers(group.id, ["person-minh"]);
    const lines = (await service.listMessages(group.id, null)).filter((m) => m.system);
    expect(lines.map((m) => m.body)).toEqual(["Minh Pham was added to the group"]);
    expect(lines[0].senderId).toBe("system");
    await service.leaveConversation(group.id);
    await expect(service.listMessages(group.id, null)).rejects.toThrow();
  });

  it("never creates a CLASS thread from createConversation or addMembers", async () => {
    const service = makeService();
    const countClasses = async () => (await service.listConversations()).filter((c) => c.kind === "CLASS").length;
    const before = await countClasses();
    await service.createConversation({ studentIds: ["person-linh"], name: "Class?" });
    await service.createConversation({ studentIds: ["person-mai", "person-leo"], name: "Class?" });
    expect(await countClasses()).toBe(before);
    await expect(service.addMembers("conv-ielts", ["person-mai"])).rejects.toThrow();
    await expect(service.leaveConversation("conv-ielts")).rejects.toThrow();
  });

  it("filters All, Unread and Groups from the real list", async () => {
    const service = makeService();
    const all = await service.listConversations();
    expect(filterConversations(all, "ALL")).toHaveLength(all.length);
    expect(filterConversations(all, "UNREAD").every((c) => c.unreadCount > 0)).toBe(true);
    expect(filterConversations(all, "GROUPS").every((c) => c.kind !== "DIRECT")).toBe(true);
    const hits = await service.searchMessages("scale", "GROUPS");
    expect(hits.every((hit) => hit.conversation.kind !== "DIRECT")).toBe(true);
  });
});
