import { StrictMode } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { useStore } from "zustand";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "./test-utils";
import userEvent from "@testing-library/user-event";
import type { DocumentNode } from "@wecamp/messaging";
import { appearanceStore, createAppearanceStore } from "../src/stores/appearance-store";
import { useTheme } from "../src/hooks/use-theme";
import { useSidebarCollapse } from "../src/hooks/use-sidebar-collapse";
import { createComposerDraftStore, getComposerDraftStore, resetComposerDrafts, useComposerDraft } from "../src/features/messaging/composer-drafts";
import { Composer } from "../src/features/messaging/composer";
import type { MessagingService } from "../src/features/messaging/messaging-service";

const doc = (text: string): DocumentNode => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
function memoryStorage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  document.elementFromPoint = () => document.body;
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
});
beforeEach(() => { localStorage.clear(); void appearanceStore.persist.rehydrate(); });
afterEach(() => { cleanup(); resetComposerDrafts(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("hydrates existing preference keys, rejects malformed values, and stores only non-sensitive choices", () => {
  const storage = memoryStorage();
  storage.values.set("meodesk-theme", "dark");
  let store = createAppearanceStore(storage);
  expect(store.getState().themeChoice).toBeNull();
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(storage.values.has("meodesk-theme")).toBe(false);
  expect(storage.values.has("meodesk-theme-choice")).toBe(false);
  store.getState().toggleSidebar();
  expect(storage.values.get("meodesk.sidebar.collapsed")).toBe("true");
  expect(storage.values.has("meodesk-theme-choice")).toBe(false);
  store.getState().toggleTheme();
  expect(storage.values.get("meodesk-theme-choice")).toBe("dark");
  expect([...storage.values.keys()].sort()).toEqual(["meodesk-theme-choice", "meodesk.sidebar.collapsed"]);
  store = createAppearanceStore(storage);
  expect(store.getState()).toMatchObject({ themeChoice: "dark", sidebarCollapsed: true });
  storage.values.set("meodesk-theme-choice", "invalid");
  storage.values.set("meodesk.sidebar.collapsed", "invalid");
  store = createAppearanceStore(storage);
  expect(store.getState()).toMatchObject({ themeChoice: null, sidebarCollapsed: false });
});

it("keeps preference actions working when browser storage is blocked", () => {
  const fail = () => { throw new Error("Storage denied"); };
  const store = createAppearanceStore({ getItem: fail, setItem: fail, removeItem: fail });
  expect(() => { store.getState().toggleTheme(); store.getState().toggleSidebar(); }).not.toThrow();
  expect(store.getState()).toMatchObject({ themeChoice: "dark", sidebarCollapsed: true });
  expect(document.documentElement.dataset.theme).toBe("dark");
});

it("synchronizes separate preference consumers and does not rerender unrelated selectors", () => {
  const themeRender = vi.fn(), sidebarRender = vi.fn();
  function ThemeChoice({ label }: { label: string }) {
    const { theme, toggleTheme } = useTheme();
    themeRender(label);
    return <button onClick={toggleTheme}>{label}:{theme}</button>;
  }
  function SidebarChoice() {
    const { collapsed, toggle } = useSidebarCollapse();
    sidebarRender();
    return <button onClick={toggle}>Sidebar:{String(collapsed)}</button>;
  }
  render(<><ThemeChoice label="one" /><ThemeChoice label="two" /><SidebarChoice /></>);
  const themeBefore = themeRender.mock.calls.length;
  fireEvent.click(screen.getByText("Sidebar:false"));
  expect(screen.getByText("Sidebar:true")).toBeTruthy();
  expect(themeRender).toHaveBeenCalledTimes(themeBefore);
  const sidebarBefore = sidebarRender.mock.calls.length;
  fireEvent.click(screen.getByText("one:light"));
  expect(screen.getByText("one:dark")).toBeTruthy();
  expect(screen.getByText("two:dark")).toBeTruthy();
  expect(sidebarRender).toHaveBeenCalledTimes(sidebarBefore);
});

it("isolates draft selectors by conversation and by field", () => {
  const service = {} as MessagingService;
  const one = getComposerDraftStore(service, "one");
  const two = getComposerDraftStore(service, "two");
  const photoRender = vi.fn(), secondRender = vi.fn();
  function PhotoOnly() { useStore(one, state => state.photo); photoRender(); return null; }
  function SecondDraft() { useStore(two, state => state.doc); secondRender(); return null; }
  render(<><PhotoOnly /><SecondDraft /></>);
  act(() => one.getState().setDoc(doc("unsent input")));
  expect(photoRender).toHaveBeenCalledTimes(1);
  expect(secondRender).toHaveBeenCalledTimes(1);
  expect(getComposerDraftStore(service, "one")).toBe(one);
  expect(getComposerDraftStore({} as MessagingService, "one")).not.toBe(one);
});

it("revokes replaced and reset photo previews and ignores late callbacks after disposal", () => {
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL { static revokeObjectURL = revoke; });
  const store = createComposerDraftStore();
  const file = new File(["photo"], "draft.png", { type: "image/png" });
  const photo = { token: 1, file, status: "UPLOADING" as const, attachment: null, previewUrl: "blob:first" };
  store.getState().setPhoto(photo);
  store.getState().setPhoto({ ...photo, previewUrl: "blob:second" });
  expect(revoke).toHaveBeenCalledWith("blob:first");
  store.getState().setDoc(doc("private"));
  const lateDoc = store.getState().setDoc, latePhoto = store.getState().setPhoto;
  store.getState().dispose();
  expect(revoke).toHaveBeenCalledWith("blob:second");
  lateDoc(doc("late")); latePhoto(photo);
  expect(store.getState()).toMatchObject({ doc: undefined, photo: null });
  expect(revoke).toHaveBeenCalledTimes(2);
});

it("does not persist draft documents, files or upload handles", () => {
  const write = vi.spyOn(Storage.prototype, "setItem");
  const store = getComposerDraftStore({} as MessagingService, "private");
  store.getState().setDoc(doc("private unsent text"));
  store.getState().setPhoto({ token: 1, file: new File(["private"], "photo.png"), status: "READY", attachment: { id: "upload", fileName: "photo.png", mimeType: "image/png" }, previewUrl: "" });
  expect(write).not.toHaveBeenCalled();
});

it("resets the whole private registry, releases previews and rejects an old upload completion", () => {
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL { static revokeObjectURL = revoke; });
  const service = {} as MessagingService;
  const store = getComposerDraftStore(service, "one");
  store.getState().setDoc(doc("private"));
  const photo = { token: 1, file: new File(["photo"], "private.png"), status: "UPLOADING" as const, attachment: null, previewUrl: "blob:private" };
  store.getState().setPhoto(photo);
  const complete = store.getState().setPhoto;
  resetComposerDrafts();
  complete({ ...photo, status: "READY", attachment: { id: "old-upload", fileName: "private.png", mimeType: "image/png" } });
  expect(store.getState()).toMatchObject({ doc: undefined, photo: null });
  expect(getComposerDraftStore(service, "one")).not.toBe(store);
  expect(getComposerDraftStore(service, "one").getState().doc).toBeUndefined();
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:private");
});

it("releases an ephemeral draft preview after its editor actually unmounts", async () => {
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL { static revokeObjectURL = revoke; });
  const service = {} as MessagingService;
  const hook = renderHook(() => useComposerDraft(service));
  // No conversation key: this is a component-local draft store.
  act(() => hook.result.current.setPhoto({ token: 1, file: new File(["photo"], "draft.png"), status: "UPLOADING", attachment: null, previewUrl: "blob:ephemeral" }));
  hook.unmount();
  await act(async () => { await Promise.resolve(); });
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:ephemeral");
});

it("synchronizes two mounted editors for one conversation and clears both after sending", async () => {
  const service = {} as MessagingService;
  const send = vi.fn();
  const view = render(<><section aria-label="First"><Composer service={service} conversationId="shared" onSend={send} /></section><section aria-label="Second"><Composer service={service} conversationId="shared" onSend={send} /></section></>);
  const first = within(view.getByRole("region", { name: "First" }));
  const second = within(view.getByRole("region", { name: "Second" }));
  await userEvent.type(first.getByRole("textbox", { name: "Message" }), "Shared draft");
  await waitFor(() => expect(second.getByRole("textbox", { name: "Message" }).textContent).toBe("Shared draft"));
  expect(second.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false);
  await userEvent.click(second.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(first.getByRole("textbox", { name: "Message" }).textContent).toBe(""));
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps an ephemeral composer usable through StrictMode effect replay", async () => {
  render(<StrictMode><Composer service={{} as MessagingService} onSend={() => undefined} /></StrictMode>);
  await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "Strict draft");
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false);
});
