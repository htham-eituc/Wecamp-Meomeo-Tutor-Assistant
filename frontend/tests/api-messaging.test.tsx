import { expect, it, vi, beforeEach } from 'vitest';
import { createApiMessagingService } from '../src/features/messaging/api-messaging-service';
import { authedRequest } from '../src/services/authed';
import { io } from 'socket.io-client';
const mock = vi.hoisted(() => ({ handlers: new Map<string, (...args: unknown[]) => void>(), socket: { connected: true, on: vi.fn(), emit: vi.fn(), timeout: vi.fn(), connect: vi.fn(), disconnect: vi.fn() } }));
vi.mock('socket.io-client', () => ({ io: vi.fn(() => mock.socket) }));
vi.mock('../src/services/authed', () => ({ authedRequest: vi.fn() }));
vi.mock('../src/lib/supabase', () => ({ authClient: () => ({ auth: { getSession: async () => ({data: {session: {access_token: 'token'}}}), refreshSession: async () => ({error: null}) } }) }));
beforeEach(() => {
  vi.clearAllMocks(); mock.handlers.clear(); mock.socket.connected = true;
  mock.socket.on.mockImplementation((name, handler) => { mock.handlers.set(name, handler); return mock.socket; });
  mock.socket.timeout.mockReturnValue(mock.socket);
});
it('allows a Render cold start and keeps automatic network reconnection enabled', () => {
  createApiMessagingService();
  expect(vi.mocked(io).mock.calls[0][1]).toMatchObject({
    autoConnect: false, timeout: 90000, reconnection: true,
    reconnectionDelay: 1000, reconnectionDelayMax: 10000,
  });
});
it('generates AI drafts over a separate authenticated HTTP endpoint with cancellation', async () => {
  vi.mocked(authedRequest).mockResolvedValue({ blocks: [] });
  const options = { conversationId: 'c', messageId: 'm', strategy: 'hint' as const, detail: 'brief' as const, instructions: '' };
  const signal = new AbortController().signal;
  await createApiMessagingService().generateReply!(options, signal);
  expect(authedRequest).toHaveBeenCalledExactlyOnceWith('/api/chat/ai-reply', { method: 'POST', body: options, signal });
  expect(mock.socket.emit).not.toHaveBeenCalled();
});
it('uses acknowledged socket sends with the original retry identifier', async () => {
  const service = createApiMessagingService();
  const input = {conversationId:'room', clientRequestId:'stable', body:'Hi', attachmentId:null};
  mock.socket.emit.mockImplementation((event, body, ack) => { if(event === 'chat:send') ack(null, {data: {...body, id:'saved'}}); });
  expect((await service.sendMessage(input)).id).toBe('saved');
  expect(mock.socket.emit).toHaveBeenCalledWith('chat:send', input, expect.any(Function));
  expect(authedRequest).not.toHaveBeenCalled();
});
it('catches up history pages and registers/rejoins the active conversation after reconnect', async () => {
  const request = vi.mocked(authedRequest);
  request.mockResolvedValueOnce({items:[{id:'new'}],nextCursor:'cursor'}).mockResolvedValueOnce({items:[{id:'old'}],nextCursor:null});
  const service = createApiMessagingService();
  expect((await service.listMessages('room',null)).map(m=>m.id)).toEqual(['old','new']);
  const changed = vi.fn(); const unsubscribe = service.subscribe!('room', changed);
  mock.handlers.get('connect')!();
  expect(mock.socket.emit).toHaveBeenCalledWith('chat:join','room',expect.any(Function));
  expect(changed).toHaveBeenCalled();
  mock.socket.emit.mockClear(); changed.mockClear();
  mock.handlers.get('connect')!();
  expect(mock.socket.emit).toHaveBeenCalledWith('chat:join','room',expect.any(Function));
  expect(changed).toHaveBeenCalledOnce();
  unsubscribe(); expect(mock.socket.disconnect).toHaveBeenCalled();
});
it('refreshes the session and reconnects after an authenticated server disconnect', async () => {
  const service = createApiMessagingService();
  const unsubscribe = service.subscribe!('room', vi.fn());
  mock.handlers.get('disconnect')!('io server disconnect');
  await vi.waitFor(() => expect(mock.socket.connect).toHaveBeenCalledOnce());
  unsubscribe();
});
it('falls back to persistent HTTP sends when the socket is disconnected', async () => {
  mock.socket.connected = false;
  vi.mocked(authedRequest).mockResolvedValue({id:'saved'});
  const service = createApiMessagingService();
  const input = {conversationId:'room',clientRequestId:'same',body:'Photo',attachmentId:'photo'};
  await service.sendMessage(input);
  expect(authedRequest).toHaveBeenCalledWith('/api/chat/send',{method:'POST',body:input});
});

it('shares overlapping conversation requests and fetches fresh data after they finish', async () => {
  const request = vi.mocked(authedRequest);
  let resolve!: (items: unknown[]) => void;
  request.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const service = createApiMessagingService();
  const first = service.listConversations();
  const second = service.listConversations();
  expect(request).toHaveBeenCalledTimes(1);
  resolve([]);
  await Promise.all([first,second]);
  request.mockResolvedValueOnce([]);
  await service.listConversations();
  expect(request).toHaveBeenCalledTimes(2);
});

it('searches messages on the server without downloading thread histories', async () => {
  const request = vi.mocked(authedRequest);
  request.mockResolvedValueOnce([]);
  await createApiMessagingService().searchMessages('hello teacher', 'GROUPS');
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/chat/search', {method:'POST',body:{query:'hello teacher',filter:'GROUPS'}});
});
