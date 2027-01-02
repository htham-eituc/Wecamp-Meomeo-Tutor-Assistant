import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useAccountId, useServerQuery } from "../../hooks/use-server-query";
import { queryKeys } from "../../lib/query-client";
import type { MessagingService } from "./messaging-service";
import { POLL_INTERVAL_MS } from "./constants";

const serviceIds = new WeakMap<MessagingService, number>();
let nextServiceId = 0;
export function chatServiceId(service: MessagingService | null) {
  if (!service) return null;
  let id = serviceIds.get(service);
  if (id === undefined) { id = ++nextServiceId; serviceIds.set(service, id); }
  return id;
}

// Class cards, the unread indicator, and the screen share one socket listener.
const subscriptions = new WeakMap<MessagingService, Map<QueryClient, { users: number; stop: () => void }>>();
function subscribe(service: MessagingService, client: QueryClient, userId: string) {
  let clients = subscriptions.get(service);
  if (!clients) { clients = new Map(); subscriptions.set(service, clients); }
  let entry = clients.get(client);
  if (!entry) {
    const stop = service.subscribe?.("*", () => {
      for (const resource of ["conversations", "unread", "search", "media"]) {
        void client.invalidateQueries({ queryKey: queryKeys.resource(userId, "chat", resource) });
      }
    }) ?? (() => undefined);
    entry = { users: 0, stop };
    clients.set(client, entry);
  }
  entry.users++;
  return () => {
    if (--entry.users === 0) { entry.stop(); clients.delete(client); }
  };
}

export function useChatSubscription(service: MessagingService | null) {
  const client = useQueryClient();
  const userId = useAccountId();
  useEffect(() => service ? subscribe(service, client, userId) : undefined, [service, client, userId]);
}

export function useConversations(service: MessagingService | null) {
  useChatSubscription(service);
  return useServerQuery(["chat", "conversations", chatServiceId(service)], () => service!.listConversations(), {
    enabled: Boolean(service), staleTime: 15_000,
    refetchInterval: service?.subscribe ? 60_000 : POLL_INTERVAL_MS,
  });
}
