import { afterEach, beforeAll, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import { MessagesScreen } from "../src/features/messaging/messages-screen";
import { getMessagingService } from "../src/features/messaging/messaging-service";
import type { CurrentUser } from "../src/features/messaging/types";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  window.HTMLElement.prototype.scrollTo = () => undefined;
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  document.elementFromPoint = () => document.body;
});
afterEach(cleanup);

let counter = 0;
function freshUser(): CurrentUser {
  counter += 1;
  return { id: `screen-user-${counter}`, name: "Tutor", role: "TUTOR" };
}

it("shows kind and unread as text, and marks a thread read when opened", async () => {
  const user = freshUser();
  render(<MemoryRouter><MessagesScreen currentUser={user} /></MemoryRouter>);
  const list = await screen.findByRole("list", { name: "Conversations" });
  const ielts = within(list).getByRole("button", { name: /IELTS speaking/ });
  expect(ielts.textContent).toContain("Class group");
  expect(ielts.textContent).toContain("2 unread");
  expect(within(list).getByRole("button", { name: /Linh Tran/ }).textContent).toContain("Direct");

  await userEvent.click(ielts);
  expect(await screen.findByRole("region", { name: "Messages" })).toBeTruthy();
  await waitFor(() => expect(within(list).getByRole("button", { name: /IELTS speaking/ }).textContent).not.toContain("unread"));
});

it("sends a message, and a failed send is retried with the same id", async () => {
  const user = freshUser();
  render(<MemoryRouter><MessagesScreen currentUser={user} /></MemoryRouter>);
  await userEvent.click(await screen.findByRole("button", { name: /Linh Tran/ }));
  const input = await screen.findByRole("textbox", { name: "Message" });

  await userEvent.type(input, "/fail");
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText("Not sent.")).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Retry sending message" }));
  await waitFor(() => expect(screen.queryByText("Not sent.")).toBeNull());
  const messages = await getMessagingService(user).listMessages("conv-direct", null);
  expect(messages.filter((m) => m.body === "/fail")).toHaveLength(1);
});

it("rejects an empty send and a wrong file type", async () => {
  const user = freshUser();
  render(<MemoryRouter><MessagesScreen currentUser={user} /></MemoryRouter>);
  await userEvent.click(await screen.findByRole("button", { name: /Maths revision/ }));
  expect(await screen.findByText("No messages yet")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);

  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(picker, new File(["x"], "notes.pdf", { type: "application/pdf" }), { applyAccept: false });
  expect(await screen.findByText(/file type is not supported/)).toBeTruthy();
});

function renderAt(user: CurrentUser, url = "/tutor/messages") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <MessagesScreen currentUser={user} />
    </MemoryRouter>,
  );
}

it("searches names and message text, highlights the match and filters unread", async () => {
  renderAt(freshUser());
  await screen.findByRole("list", { name: "Conversations" });
  await userEvent.type(screen.getByRole("searchbox", { name: "Search messages" }), "cue card");
  const results = await screen.findByRole("list", { name: "Search results" });
  expect(results.querySelector("mark")?.textContent?.toLowerCase()).toBe("cue card");

  await userEvent.click(screen.getByRole("tab", { name: /^Unread/ }));
  await waitFor(() => expect(screen.getByRole("list", { name: "Search results" }).textContent).toContain("IELTS speaking"));

  await userEvent.clear(screen.getByRole("searchbox", { name: "Search messages" }));
  await userEvent.type(screen.getByRole("searchbox", { name: "Search messages" }), "zzzz");
  expect(await screen.findByText('No results for "zzzz"')).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(await screen.findByRole("list", { name: "Conversations" })).toBeTruthy();
});

it("shows New chat only to tutors", async () => {
  renderAt(freshUser());
  await screen.findByRole("list", { name: "Conversations" });
  expect(screen.getByRole("button", { name: "New chat" })).toBeTruthy();
  cleanup();
  renderAt({ id: "student-x", name: "Student", role: "STUDENT" }, "/student/messages");
  await screen.findByRole("list", { name: "Conversations" });
  expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
});

it("starts a direct chat for one student and a group chat for two, never selecting unlinked students", async () => {
  renderAt(freshUser());
  await screen.findByRole("list", { name: "Conversations" });
  await userEvent.click(screen.getByRole("button", { name: "New chat" }));
  const dialog = await screen.findByRole("dialog");
  const boxes = await within(dialog).findAllByRole("checkbox");
  expect(boxes.some((box) => (box as HTMLInputElement).disabled)).toBe(true);
  expect(within(dialog).getByText("Not linked yet")).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: "Start chat" })).toBeTruthy();

  await userEvent.click(within(dialog).getByRole("checkbox", { name: /Mai Le/ }));
  await userEvent.click(within(dialog).getByRole("checkbox", { name: /Leo Vo/ }));
  expect(within(dialog).getByRole("button", { name: "Start group chat" })).toBeTruthy();
  expect(within(dialog).getByRole("textbox", { name: "Group name" })).toBeTruthy();
  await userEvent.click(within(dialog).getByRole("button", { name: "Start group chat" }));
  expect(await screen.findByRole("heading", { name: "Mai, Leo" })).toBeTruthy();
});

it("opens the class thread from the class query parameter, or shows a notice", async () => {
  renderAt(freshUser(), "/tutor/messages?class=piano");
  expect(await screen.findByRole("heading", { name: "Piano grade 3" })).toBeTruthy();
  cleanup();
  renderAt(freshUser(), "/tutor/messages?class=missing");
  expect(await screen.findByText("This conversation is not available")).toBeTruthy();
});

it("shows members, profile links for tutors only, and an empty media state", async () => {
  renderAt(freshUser());
  await userEvent.click(await screen.findByRole("button", { name: /Maths revision/ }));
  await userEvent.click(await screen.findByRole("button", { name: "Info" }));
  const panel = await screen.findByRole("complementary", { name: "Conversation info" });
  expect(within(panel).getByRole("link", { name: /View profile of Linh Tran/ })).toBeTruthy();
  expect(await within(panel).findByText("No media yet")).toBeTruthy();
});

// ---- Review pass: composer, attachments, image preview, tabs, dialog, polling ----

import { vi } from "vitest";

function fileInput(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>('input[type="file"]')!;
}

async function openDirect(user: CurrentUser) {
  renderAt(user);
  await userEvent.click(await screen.findByRole("button", { name: /Linh Tran/ }));
  return screen.findByRole("region", { name: "Messages" });
}

it("does nothing when Send is pressed with empty text", async () => {
  const user = freshUser();
  const send = vi.spyOn(getMessagingService(user), "sendMessage");
  await openDirect(user);
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  expect(send).not.toHaveBeenCalled();
});

it("accepts a dropped photo, shows guidance, and sends it without text", async () => {
  const user = freshUser();
  const send = vi.spyOn(getMessagingService(user), "sendMessage");
  await openDirect(user);
  const form = screen.getByRole("textbox", { name: "Message" }).closest("form")!;
  const file = new File(["image"], "drop.png", { type: "image/png" });
  const dataTransfer = { types: ["Files"], files: [file] };
  fireEvent.dragEnter(form, { dataTransfer });
  expect(screen.getByText("Drop a photo to attach")).toBeTruthy();
  fireEvent.drop(form, { dataTransfer });
  expect(screen.queryByText("Drop a photo to attach")).toBeNull();
  await screen.findByText("Ready");
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(send.mock.calls[0][0].attachmentId).toBeTruthy();
  expect(send.mock.calls[0][0].body).toBe("");
});

it("pastes a photo and rejects multiple files without replacing the draft", async () => {
  await openDirect(freshUser());
  const box = screen.getByRole("textbox", { name: "Message" });
  const photo = new File(["image"], "paste.png", { type: "image/png" });
  fireEvent.paste(box, { clipboardData: { files: [photo] } });
  await screen.findByText("Ready");
  fireEvent.drop(box.closest("form")!, { dataTransfer: { files: [photo, photo] } });
  expect(screen.getByText("Attach one photo per message.")).toBeTruthy();
  expect(screen.getByText("paste.png")).toBeTruthy();
});

it("sends formatted text using Enter and renders it as rich text", async () => {
  const user = freshUser();
  const region = await openDirect(user);
  await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "Formatted hello");
  await userEvent.keyboard("{Control>}a{/Control}");
  await userEvent.click(screen.getByRole("button", { name: "Bold" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" }).querySelector("strong")?.textContent).toBe("Formatted hello"));
  await userEvent.keyboard("{ArrowRight}");
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(region.querySelector(".msg-rich strong")?.textContent).toBe("Formatted hello"));
});

it("continues bullet lists with Enter and sends all items with Ctrl+Enter", async () => {
  const user = freshUser();
  const send = vi.spyOn(getMessagingService(user), "sendMessage");
  const region = await openDirect(user);
  const box = screen.getByRole("textbox", { name: "Message" });
  await userEvent.type(box, "First item");
  await userEvent.click(screen.getByRole("button", { name: "Bullet list" }));
  await userEvent.keyboard("{Enter}Second item{Enter}Third item");
  expect(send).not.toHaveBeenCalled();
  expect(Array.from(box.querySelectorAll("li")).map(li => li.textContent)).toEqual(["First item", "Second item", "Third item"]);
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  await waitFor(() => expect(region.querySelectorAll(".msg-rich li")).toHaveLength(3));
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps Shift+Enter and composing Enter in the draft", async () => {
  const user = freshUser();
  const send = vi.spyOn(getMessagingService(user), "sendMessage");
  await openDirect(user);
  const box = screen.getByRole("textbox", { name: "Message" });
  await userEvent.type(box, "First line");
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  await userEvent.keyboard("Second line");
  fireEvent.keyDown(box, { key: "Enter", isComposing: true, keyCode: 229 });
  expect(send).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(send.mock.calls[0][0].body).toBe("First line\nSecond line");
});

it("shows Sending... and then the message exactly once in the thread", async () => {
  const user = freshUser();
  const region = await openDirect(user);
  await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "Hello there");
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText("Sending...")).toBeTruthy();
  await waitFor(() => expect(screen.queryByText("Sending...")).toBeNull());
  expect(within(region).getAllByText("Hello there")).toHaveLength(1);
});

it("retries a failed send with the same clientRequestId and creates no duplicate", async () => {
  const user = freshUser();
  const service = getMessagingService(user);
  const send = vi.spyOn(service, "sendMessage");
  const region = await openDirect(user);
  await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "/fail");
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("Not sent.");
  await userEvent.click(screen.getByRole("button", { name: "Retry sending message" }));
  await waitFor(() => expect(screen.queryByText("Not sent.")).toBeNull());
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0][0].clientRequestId).toBe(send.mock.calls[1][0].clientRequestId);
  expect(within(region).getAllByText("/fail")).toHaveLength(1);
});

it("blocks Send while an image uploads, then allows it when READY", async () => {
  const user = freshUser();
  await openDirect(user);
  await userEvent.upload(fileInput(), new File(["x"], "ok.png", { type: "image/png" }));
  const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
  expect(screen.getByText("Uploading")).toBeTruthy();
  expect(send.disabled).toBe(true);
  expect(screen.getByText("Wait for the image to finish uploading before you send.")).toBeTruthy();
  expect(await screen.findByText("Ready")).toBeTruthy();
  expect(send.disabled).toBe(false);
});

it("keeps the caption after a failed upload and offers Retry upload and Remove", async () => {
  const user = freshUser();
  await openDirect(user);
  const box = screen.getByRole("textbox", { name: "Message" });
  await userEvent.type(box, "My caption");
  await userEvent.upload(fileInput(), new File(["x"], "fail.png", { type: "image/png" }));
  expect(await screen.findByText("Failed")).toBeTruthy();
  expect(box.textContent).toBe("My caption");
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("button", { name: "Retry upload" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: /^Remove fail\.png/ }));
  expect(screen.queryByText("Failed")).toBeNull();
  expect(box.textContent).toBe("My caption");
});

it("shows Image preview failed and Retry reloads only the URL", async () => {
  const user = freshUser();
  const service = getMessagingService(user);
  const send = vi.spyOn(service, "sendMessage");
  const url = vi.spyOn(service, "getAttachmentUrl");
  const region = await openDirect(user);
  expect(await within(region).findByText("Image preview failed")).toBeTruthy();
  const before = url.mock.calls.length;
  await userEvent.click(within(region).getByRole("button", { name: "Retry" }));
  expect(await within(region).findByRole("img", { name: "page-14.jpg" })).toBeTruthy();
  expect(url.mock.calls.length).toBe(before + 1);
  expect(send).not.toHaveBeenCalled();
});

it("has exactly the filters All, Unread and Groups, and arrow keys move between them", async () => {
  renderAt(freshUser());
  await screen.findByRole("list", { name: "Conversations" });
  const tabs = screen.getAllByRole("tab");
  expect(tabs.map((tab) => tab.textContent?.replace(/\d+$/, ""))).toEqual(["All", "Unread", "Groups"]);
  expect(screen.queryByText(/communit/i)).toBeNull();
  tabs[0].focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByRole("tab", { name: /^Unread/ }).getAttribute("aria-selected")).toBe("true");
  await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByRole("tab", { name: /^Groups/ }).getAttribute("aria-selected")).toBe("true");
  const list = screen.getByRole("list", { name: "Conversations" });
  expect(within(list).queryByRole('button', {name:/^Linh Tran, Direct/})).toBeNull();
});

it("traps focus in the New chat dialog, lists students only, and closes with Escape", async () => {
  renderAt(freshUser());
  await userEvent.click(await screen.findByRole("button", { name: "New chat" }));
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findAllByRole("checkbox");
  expect(dialog.textContent).not.toContain("IELTS");
  for (let index = 0; index < 14; index += 1) {
    await userEvent.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
  }
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("shows the Banner and the normal list for a class the student is not in", async () => {
  renderAt({ id: "student-class-check", name: "Student", role: "STUDENT" }, "/student/messages?class=not-mine");
  expect(await screen.findByText("This conversation is not available")).toBeTruthy();
  expect(screen.getByRole("list", { name: "Conversations" })).toBeTruthy();
});

it(
  "announces a new incoming message once and keeps the open thread read",
  async () => {
    const user = freshUser();
    await openDirect(user);
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "Ping");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    // The mock answers after about 3 s; the poll runs every 4 s.
    expect(await screen.findByText("New message from Linh Tran", {}, { timeout: 10000 })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Conversations" });
    await waitFor(() => expect(within(list).getByRole("button", { name: /Linh Tran/ }).textContent).not.toContain("unread"));
  },
  20000,
);

it(
  "raises the unread count of a closed thread while another thread is open (list refreshes)",
  async () => {
    const user = freshUser();
    renderAt(user);
    const list = await screen.findByRole("list", { name: "Conversations" });
    expect(within(list).getByRole("button", { name: /Linh Tran/ }).textContent).toContain("1 unread");
    await userEvent.click(within(list).getByRole("button", { name: /Maths revision/ }));
    await screen.findByRole("region", { name: "Messages" });
    // A reply arrives in the direct thread, which is not open.
    await getMessagingService(user).sendMessage({ conversationId: "conv-direct", clientRequestId: "bg-ping", body: "Ping", attachmentId: null });
    await waitFor(
      () => expect(within(screen.getByRole("list", { name: "Conversations" })).getByRole("button", { name: /Linh Tran/ }).textContent).toContain("2 unread"),
      { timeout: 10000 },
    );
  },
  20000,
);

it("never shows profile links to a student", async () => {
  renderAt({ id: "student-info-check", name: "Student", role: "STUDENT" }, "/student/messages");
  await userEvent.click(await screen.findByRole("button", { name: /IELTS speaking/ }));
  await userEvent.click(await screen.findByRole("button", { name: "Info" }));
  const panel = await screen.findByRole("complementary", { name: "Conversation info" });
  expect(within(panel).getAllByRole("listitem").length).toBeGreaterThan(1);
  expect(within(panel).queryByRole("link")).toBeNull();
});

it("opens a shared image in a dialog from the Media grid and returns focus on Escape", async () => {
  renderAt(freshUser());
  await userEvent.click(await screen.findByRole("button", { name: /IELTS speaking/ }));
  await userEvent.click(await screen.findByRole("button", { name: "Info" }));
  const panel = await screen.findByRole("complementary", { name: "Conversation info" });
  const open = await within(panel).findByRole("button", { name: "Open cue-card.png" });
  open.focus();
  await userEvent.click(open);
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("cue-card.png");
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(open);
});
