import { io } from 'socket.io-client';
import { authClient } from '../../lib/supabase';
import { authedRequest } from '../../services/authed';
import type { MessagingService } from './messaging-service';
import type { Conversation, ConversationFilter, Message, SearchHit, UploadedImage } from './types';
import { messageText } from './rich-message';

export function createApiMessagingService(): MessagingService {
  const call = <T,>(action: string, body?: unknown) => authedRequest<T>(`/api/chat/${action}`, body === undefined ? {} : { method: 'POST', body });
  const socket = io(import.meta.env.VITE_SERVER_ORIGIN, {
    autoConnect: false,
    // Render Free can need about a minute to wake. Network disconnects retry;
    // every successful connection below rejoins rooms and fetches missed history.
    timeout: 90000,
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
    auth: async done => {
      const { data } = await authClient().auth.getSession(); done({ token: data.session?.access_token });
    },
  });
  const listeners = new Map<string, Set<() => void>>();
  const notify = () => listeners.forEach(set => set.forEach(fn => fn()));
  let notificationTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleNotify = () => {
    if (notificationTimer !== undefined) return;
    notificationTimer = setTimeout(() => { notificationTimer = undefined; notify(); }, 50);
  };
  socket.on('chat:message', scheduleNotify);
  socket.on('chat:read', scheduleNotify);
  socket.on('chat:refresh', scheduleNotify);
  socket.on('chat:revoked', scheduleNotify);
  socket.on('connect', () => {
    for (const id of listeners.keys()) if (id !== '*') socket.emit('chat:join', id, () => undefined);
    notify(); // Cursor catch-up after every reconnect.
  });
  socket.on('disconnect', reason => {
    if (reason === 'io server disconnect' && listeners.size) void authClient().auth.refreshSession().then(({ error }) => { if (!error) socket.connect(); });
  });
  const ack = <T,>(event: string, input: unknown) => new Promise<T>((resolve, reject) => {
    socket.timeout(10000).emit(event, input, (error: Error | null, result: {data?: T; error?: string}) => {
      if (error || result?.error) reject(new Error(result?.error ?? 'Message delivery timed out. Retry to confirm.'));
      else resolve(result.data as T);
    });
  });
  let pendingConversations: Promise<Conversation[]> | null = null;
  const conversations = () => {
    pendingConversations ??= call<Conversation[]>('conversations')
      .then(items => items.map(c => ({ ...c, lastMessagePreview: messageText(c.lastMessagePreview) })))
      .finally(() => { pendingConversations = null; });
    return pendingConversations;
  };
  const getConversation = async (id: string) => {
    // A mutation must not reuse a list request started before it was saved.
    if (pendingConversations) await pendingConversations.catch(() => undefined);
    const c = (await conversations()).find(c => c.id === id);
    if (!c) throw new Error('Conversation unavailable.');
    return c;
  };
  return {
    dispose: () => {
      listeners.clear();
      clearTimeout(notificationTimer);
      notificationTimer = undefined;
      socket.disconnect();
    },
    hasUnreadMessages: async () => (await call<{unread: boolean}>('unread')).unread,
    generateReply: (options, signal) => authedRequest('/api/chat/ai-reply', { method: 'POST', body: options, signal }),
    listConversations: conversations,
    listMessages: async (id, since) => {
      const result: Message[] = [];
      let before: string | null = null;
      do {
        const page: { items: Message[]; nextCursor: string | null } = await call('history', { id, since, before });
        result.unshift(...page.items); before = page.nextCursor;
      } while (before);
      return result;
    },
    sendMessage: input => socket.connected ? ack('chat:send', input) : call('send', input),
    markRead: async id => { if (socket.connected) await ack('chat:read', id); else await call('read', { id }); },
    uploadImage: async () => { throw new Error('Open a conversation before uploading.'); },
    uploadImageForConversation: async (conversationId, file) => {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = reject; reader.readAsDataURL(file);
      });
      return call<UploadedImage>('upload', { conversationId, data, fileName: file.name, mimeType: file.type });
    },
    getAttachmentUrl: async id => (await call<{url: string}>('image', { id })).url,
    listMediaForConversation: id => call('media', { id }),
    listSelectableStudents: () => call('students'),
    createConversation: async input => getConversation((await call<{id: string}>('create', input)).id),
    renameConversation: async (id, name) => { await call('rename', { id, name }); return getConversation(id); },
    addMembers: async (id, studentIds) => { await call('add', { id, studentIds }); return getConversation(id); },
    leaveConversation: async id => { await call('leave', { id }); },
    searchMessages: (query: string, filter: ConversationFilter = 'ALL') => call<SearchHit[]>('search', {query, filter}),
    subscribe: (id, listener) => {
      const set = listeners.get(id) ?? new Set(); set.add(listener); listeners.set(id, set);
      if (!socket.connected) socket.connect(); else if (id !== '*') socket.emit('chat:join', id, () => undefined);
      return () => { set.delete(listener); if (!set.size) { listeners.delete(id); if (id !== '*') socket.emit('chat:leave', id, () => undefined); } if (!listeners.size) { socket.disconnect(); clearTimeout(notificationTimer); notificationTimer = undefined; } };
    },
  };
}
