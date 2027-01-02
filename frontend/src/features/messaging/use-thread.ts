import { chatServiceId } from "./queries";
import { useQueryClient } from "@tanstack/react-query";
import { useAccountId, useServerQuery, useServerAction } from "../../hooks/use-server-query";
import { queryKeys } from "../../lib/query-client";
import { useCallback, useEffect, useRef, useState } from "react";

import { POLL_INTERVAL_MS } from "./constants";
import { mergeMessages, newClientRequestId } from "./messages";
import type { MessagingService } from "./messaging-service";
import type { CurrentUser, Message, MessageAttachment, PendingMessage } from "./types";

export type ThreadStatus = "loading" | "ready" | "error";

type Options = {
  service: MessagingService;
  conversationId: string;
  currentUser: CurrentUser;
  /** Called when the list row should be refreshed (read, or something was sent or received). */
  onChanged: () => void;
};

function announcementFor(incoming: Message[]): string {
  if (incoming.length === 1) return `New message from ${incoming[0].senderName}`;
  return `${incoming.length} new messages`;
}

/** Loads and keeps one thread up to date. Mount it with key={conversationId} so each thread starts fresh. */
export function useThread({ service, conversationId, currentUser, onChanged }: Options) {
  const client = useQueryClient();
  const userId = useAccountId();
  const queryKey = queryKeys.resource(userId, "chat", "messages", chatServiceId(service), conversationId);
  const mutate = useServerAction([]);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [announcement, setAnnouncement] = useState({ id: 0, text: "" });
  const onChangedRef = useRef(onChanged);
  useEffect(() => { onChangedRef.current = onChanged; });
  const query = useServerQuery(["chat", "messages", chatServiceId(service), conversationId], async () => {
    const known = client.getQueryData<Message[]>(queryKey) ?? [];
    const since = known.at(-1)?.createdAt ?? null;
    const incoming = await service.listMessages(conversationId, since);
    // A send can finish while this incremental read is in flight.
    return mergeMessages(client.getQueryData<Message[]>(queryKey) ?? known, incoming);
  }, { staleTime: 15_000, refetchInterval: service.subscribe ? 60_000 : POLL_INTERVAL_MS });
  const messages = query.data ?? [];
  const setMessages = query.setData;
  const status: ThreadStatus = query.data ? "ready" : query.isError ? "error" : "loading";
  const previous = useRef<Message[] | undefined>(undefined);
  useEffect(() => {
    if (!query.data) return;
    const known = new Set(previous.current?.map(m => m.clientRequestId));
    const fromOthers = query.data.filter(m => !known.has(m.clientRequestId) && !m.system && m.senderId !== currentUser.id);
    if (previous.current && fromOthers.length) setAnnouncement(current => ({ id: current.id + 1, text: announcementFor(fromOthers) }));
    const first = previous.current === undefined;
    previous.current = query.data;
    if (first || fromOthers.length) {
      void mutate(() => service.markRead(conversationId)).then(() => onChangedRef.current()).catch(() => undefined);
    }
  }, [query.data, currentUser.id, service, conversationId, mutate]);
  const { refetch } = query;
  useEffect(() => service.subscribe?.(conversationId, () => { void refetch(); }), [service, conversationId, refetch]);

  const deliver = useCallback(
    (item: PendingMessage) => {
      mutate(() => service.sendMessage({
          conversationId,
          clientRequestId: item.clientRequestId,
          body: item.body,
          attachmentId: item.attachment?.id ?? null,
        }))
        .then((message) => {
          setMessages((current = []) => mergeMessages(current, [message]));
          setPending((current) => current.filter((p) => p.clientRequestId !== item.clientRequestId));
          onChangedRef.current();
        })
        .catch(() => {
          setPending((current) =>
            current.map((p) => (p.clientRequestId === item.clientRequestId ? { ...p, state: "FAILED" } : p)),
          );
        });
    },
    [service, conversationId, mutate, setMessages],
  );

  const send = useCallback(
    (body: string, attachment: MessageAttachment | null) => {
      const item: PendingMessage = {
        clientRequestId: newClientRequestId(),
        conversationId,
        body: body.trim(),
        attachment,
        createdAt: new Date().toISOString(),
        state: "SENDING",
      };
      setPending((current) => [...current, item]);
      deliver(item);
    },
    [conversationId, deliver],
  );

  /** Retrying reuses the same clientRequestId, so the service never stores it twice. */
  const retry = useCallback(
    (clientRequestId: string) => {
      const item = pending.find((p) => p.clientRequestId === clientRequestId);
      if (!item) return;
      const again: PendingMessage = { ...item, state: "SENDING" };
      setPending((current) => current.map((p) => (p.clientRequestId === clientRequestId ? again : p)));
      deliver(again);
    },
    [pending, deliver],
  );

  const reload = useCallback(() => { void refetch(); }, [refetch]);

  return { status, messages, pending, announcement, send, retry, reload };
}
