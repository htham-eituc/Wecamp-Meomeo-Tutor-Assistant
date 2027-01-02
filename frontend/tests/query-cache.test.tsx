import { afterEach, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "./test-utils";
import { clearAccountCache, createQueryClient, queryKeys } from "../src/lib/query-client";
import { useServerAction, useServerQuery } from "../src/hooks/use-server-query";
import { useConversations } from "../src/features/messaging/queries";
import { useThread } from "../src/features/messaging/use-thread";
import type { MessagingService } from "../src/features/messaging/messaging-service";
import type { Conversation, Message } from "../src/features/messaging/types";

afterEach(cleanup);
function setup() {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

it("deduplicates concurrent observers and reuses fresh data after navigation", async () => {
  const { client, wrapper } = setup();
  const load = vi.fn().mockResolvedValue(["class"]);
  const first = renderHook(() => {
    const a = useServerQuery(["classes", "list"], load);
    const b = useServerQuery(["classes", "list"], load);
    return [a.data, b.data];
  }, { wrapper });
  await waitFor(() => expect(first.result.current).toEqual([["class"], ["class"]]));
  first.unmount();
  const second = renderHook(() => useServerQuery(["classes", "list"], load), { wrapper });
  expect(second.result.current.data).toEqual(["class"]);
  expect(load).toHaveBeenCalledTimes(1);
  second.unmount(); client.clear();
});

it("invalidates only affected resources in the current account after a mutation", async () => {
  const { client, wrapper } = setup();
  const students = vi.fn().mockResolvedValue(["before"]);
  const classes = vi.fn().mockResolvedValue(["class"]);
  const otherKey = queryKeys.resource("another-user", "students");
  client.setQueryData(otherKey, ["private"]);
  const hook = renderHook(() => ({
    students: useServerQuery(["students"], students),
    classes: useServerQuery(["classes"], classes),
    write: useServerAction([["students"]]),
  }), { wrapper });
  await waitFor(() => expect(hook.result.current.students.data).toEqual(["before"]));
  students.mockResolvedValue(["after"]);
  await act(async () => { await hook.result.current.write(async () => "saved"); });
  await waitFor(() => expect(hook.result.current.students.data).toEqual(["after"]));
  expect(students).toHaveBeenCalledTimes(2);
  expect(classes).toHaveBeenCalledTimes(1);
  expect(client.getQueryState(otherKey)?.isInvalidated).toBe(false);
  expect(client.getQueryData(otherKey)).toEqual(["private"]);
  hook.unmount(); client.clear();
});

it("does not retry failed reads or non-idempotent writes automatically", async () => {
  const { client, wrapper } = setup();
  const load = vi.fn().mockRejectedValue(new Error("offline"));
  const write = vi.fn().mockRejectedValue(new Error("conflict"));
  const hook = renderHook(() => ({ query: useServerQuery(["students"], load), mutate: useServerAction([["students"]]) }), { wrapper });
  await waitFor(() => expect(hook.result.current.query.isError).toBe(true));
  await act(async () => { await expect(hook.result.current.mutate(write)).rejects.toThrow("conflict"); });
  expect(load).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(1);
  hook.unmount(); client.clear();
});

it("a read started before a successful response patch cannot overwrite the saved data", async () => {
  const { client, wrapper } = setup();
  let finish!: (value: string[]) => void;
  const load = vi.fn().mockResolvedValueOnce(["before"]).mockImplementation(() => new Promise<string[]>(resolve => { finish = resolve; }));
  const hook = renderHook(() => useServerQuery(["students"], load), { wrapper });
  await waitFor(() => expect(hook.result.current.data).toEqual(["before"]));
  act(() => { void hook.result.current.refetch(); });
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  await act(async () => {
    hook.result.current.setData(["saved"]);
    finish(["old response"]);
  });
  await waitFor(() => expect(hook.result.current.data).toEqual(["saved"]));
  expect(client.getQueryData(queryKeys.resource("anonymous", "students"))).toEqual(["saved"]);
  hook.unmount(); client.clear();
});

it("clears pending reads and rejects late mutation/cache writes across account changes", async () => {
  const { client, wrapper } = setup();
  let releaseRead!: (value: string) => void;
  let releaseWrite!: (value: string) => void;
  const hook = renderHook(() => ({
    query: useServerQuery(["private"], () => new Promise<string>(resolve => { releaseRead = resolve; })),
    mutate: useServerAction([["private"]]),
  }), { wrapper });
  let pending!: Promise<string>;
  act(() => { pending = hook.result.current.mutate(() => new Promise<string>(resolve => { releaseWrite = resolve; })); });
  await waitFor(() => expect(releaseWrite).toBeTypeOf("function"));
  const oldSetter = hook.result.current.query.setData;
  hook.unmount();
  clearAccountCache(client);
  await act(async () => {
    releaseRead("old private read"); releaseWrite("old private write");
    await expect(pending).rejects.toThrow("account changed");
    oldSetter("old mutation response");
  });
  expect(client.getQueryCache().getAll()).toHaveLength(0);
  expect(client.getMutationCache().getAll()).toHaveLength(0);
});

it("shares a socket subscription and refreshes both conversation observers from one event", async () => {
  const { client, wrapper } = setup();
  let event!: () => void;
  const stop = vi.fn();
  let rows: Conversation[] = [];
  const list = vi.fn(async () => rows);
  const subscribe = vi.fn((_id: string, listener: () => void) => { event = listener; return stop; });
  const service = { listConversations: list, subscribe } as unknown as MessagingService;
  const hook = renderHook(() => [useConversations(service).data, useConversations(service).data], { wrapper });
  await waitFor(() => expect(hook.result.current).toEqual([[], []]));
  expect(subscribe).toHaveBeenCalledTimes(1);
  rows = [{ id: "conversation", unreadCount: 2 } as Conversation];
  act(() => event());
  await waitFor(() => expect(hook.result.current).toEqual([rows, rows]));
  expect(list).toHaveBeenCalledTimes(2);
  hook.unmount(); expect(stop).toHaveBeenCalledTimes(1); client.clear();
});

it("uses the last cached message cursor for real-time catch-up without duplicating messages", async () => {
  const { client, wrapper } = setup();
  let event!: () => void;
  const first = { id: "m1", clientRequestId: "r1", createdAt: "2027-01-01T00:00:00Z", senderId: "me" } as Message;
  const second = { id: "m2", clientRequestId: "r2", createdAt: "2027-01-01T00:01:00Z", senderId: "student", senderName: "Student" } as Message;
  const list = vi.fn().mockResolvedValueOnce([first]).mockResolvedValue([first, second]);
  const service = { listMessages: list, markRead: vi.fn().mockResolvedValue(undefined), subscribe: (_id: string, listener: () => void) => { event = listener; return () => undefined; } } as unknown as MessagingService;
  const hook = renderHook(() => useThread({ service, conversationId: "c", currentUser: { id: "me", name: "Tutor", role: "TUTOR" }, onChanged: () => undefined }), { wrapper });
  await waitFor(() => expect(hook.result.current.messages).toEqual([first]));
  act(() => event());
  await waitFor(() => expect(hook.result.current.messages).toEqual([first, second]));
  expect(list).toHaveBeenLastCalledWith("c", first.createdAt);
  expect(hook.result.current.announcement.text).toBe("New message from Student");
  hook.unmount(); client.clear();
});
