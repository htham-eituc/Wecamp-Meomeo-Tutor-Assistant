import { useCallback, useEffect, useRef, useState } from "react";

import { POLL_INTERVAL_MS } from "./constants";
import { mergeMessages, newClientRequestId } from "./messages";
import type { MessagingService } from "./messaging-service";
import type { CurrentUser, Message, MessageAttachment, PendingMessage } from "./types";
import { usePolling } from "./use-polling";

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
  const [status, setStatus] = useState<ThreadStatus>("loading");
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [announcement, setAnnouncement] = useState({ id: 0, text: "" });
  const [attempt, setAttempt] = useState(0);
  const latestMessages = useRef<Message[]>([]);
  const polling = useRef(false);
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    latestMessages.current = messages;
    onChangedRef.current = onChanged;
  });

  // First load, then mark the thread as read.
  useEffect(() => {
    let cancelled = false;
    service
      .listMessages(conversationId, null)
      .then((data) => {
        if (cancelled) return;
        setMessages(data);
        setStatus("ready");
        service
          .markRead(conversationId)
          .then(() => onChangedRef.current())
          .catch(() => undefined);
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [service, conversationId, attempt]);

  const poll = useCallback(() => {
    if (polling.current) return;
    polling.current = true;
    const known = latestMessages.current;
    const since = known.length > 0 ? known[known.length - 1].createdAt : null;
    service
      .listMessages(conversationId, since)
      .then((incoming) => {
        const knownKeys = new Set(known.map((m) => m.clientRequestId));
        const fresh = incoming.filter((m) => !knownKeys.has(m.clientRequestId));
        if (fresh.length === 0) return;
        setMessages((current) => mergeMessages(current, fresh));
        const fromOthers = fresh.filter((m) => !m.system && m.senderId !== currentUser.id);
        if (fromOthers.length > 0) {
          setAnnouncement((current) => ({ id: current.id + 1, text: announcementFor(fromOthers) }));
          service.markRead(conversationId).catch(() => undefined);
        }
        onChangedRef.current();
      })
      .catch(() => undefined)
      .finally(() => {
        polling.current = false;
      });
  }, [service, conversationId, currentUser.id]);

  usePolling(poll, service.subscribe ? 30000 : POLL_INTERVAL_MS, status === "ready");
  useEffect(() => service.subscribe?.(conversationId, poll), [service, conversationId, poll]);

  const deliver = useCallback(
    (item: PendingMessage) => {
      service
        .sendMessage({
          conversationId,
          clientRequestId: item.clientRequestId,
          body: item.body,
          attachmentId: item.attachment?.id ?? null,
        })
        .then((message) => {
          setMessages((current) => mergeMessages(current, [message]));
          setPending((current) => current.filter((p) => p.clientRequestId !== item.clientRequestId));
          onChangedRef.current();
        })
        .catch(() => {
          setPending((current) =>
            current.map((p) => (p.clientRequestId === item.clientRequestId ? { ...p, state: "FAILED" } : p)),
          );
        });
    },
    [service, conversationId],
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

  const reload = useCallback(() => {
    setStatus("loading");
    setAttempt((value) => value + 1);
  }, []);

  return { status, messages, pending, announcement, send, retry, reload };
}
