import { useAuth } from '../../auth/auth-context';
import { useQueryClient } from '@tanstack/react-query';
import { useAccountId, useServerQuery } from '../../hooks/use-server-query';
import { queryKeys } from '../../lib/query-client';
import type { Conversation } from './types';
import { chatServiceId, useChatSubscription } from './queries';
import { getMessagingService, type MessagingService } from './messaging-service';

export function useUnreadMessagesForService(service: MessagingService | null) {
  useChatSubscription(service);
  const client = useQueryClient();
  const userId = useAccountId();
  const query = useServerQuery(["chat", "unread", chatServiceId(service)], async () => {
    const conversations = client.getQueryCache().find({ queryKey: queryKeys.resource(userId, "chat", "conversations", chatServiceId(service)), exact: true });
    // When the conversation list is open it already supplies unread counts.
    if (conversations?.isActive()) {
      const items = await client.fetchQuery<Conversation[]>({ queryKey: conversations.queryKey, queryFn: () => service!.listConversations(), staleTime: 15_000 });
      return items.some(c => c.unreadCount > 0);
    }
    return service!.hasUnreadMessages ? service!.hasUnreadMessages() : (await service!.listConversations()).some(c => c.unreadCount > 0);
  }, { enabled: Boolean(service), staleTime: 15_000, refetchInterval: 60_000 });
  return query.data ?? false;
}

export function useUnreadMessages() {
  const { profile } = useAuth();
  const service = profile ? getMessagingService({id:profile.id,name:profile.fullName,role:profile.role}) : null;
  return useUnreadMessagesForService(service);
}
