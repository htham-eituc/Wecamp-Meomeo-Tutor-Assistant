import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { io as client } from 'socket.io-client';
process.env.SUPABASE_URL ??= 'https://test.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'test';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost/test';
process.env.PORT ??= '4000';
process.env.CLIENT_ORIGIN ??= 'http://localhost:5173';
const { createSocketIdentity } = await import('../services/socket-identity.js');
const { attachChat } = await import('../chat-socket.js');
const { chatBody } = await import('../services/chat-service.js');
import type { createChatService } from '../services/chat-service.js';
const { chatEvents } = await import('../services/chat-events.js');

test('socket identity verifies claims without a database dependency and rejects expired/wrong-audience tokens', async () => {
  const claims = { sub: '10000000-0000-0000-0000-000000000001', iss: 'issuer', aud: 'authenticated', role: 'authenticated', exp: Date.now()/1000 + 60 };
  let calls = 0;
  const verify = createSocketIdentity(async () => { calls++; return {data: {claims}, error: null}; }, 'issuer');
  assert.equal((await verify('signed-token')).userId, claims.sub);
  assert.equal(calls, 1);
  claims.exp = 0;
  await assert.rejects(verify('expired'));
  claims.exp = Date.now()/1000 + 60; claims.aud = 'anon';
  await assert.rejects(verify('wrong-audience'));
});

test('rich text sanitization preserves formatting and strips active content', () => {
  assert.equal(chatBody('meomeo-rich-v1:<p onclick="bad()"><strong>Hi</strong><script>bad()</script></p>'), 'meomeo-rich-v1:<p><strong>Hi</strong></p>');
  assert.throws(() => chatBody('a'.repeat(32001)));
});

test('real socket transport authenticates requests, enforces rooms, waits for persistence, and revokes membership', async () => {
  let checks = 0, saved = false;
  const active = new Set(['alice','bob']);
  const messages = new Map<string, {conversationId: string; id: string}>();
  const service = {
    member: async (user: string, id: string) => { if (id !== 'room' || !active.has(user)) throw new Error('denied'); return {}; },
    send: async (user: string, input: {conversationId: string; clientRequestId: string}) => {
      if (!active.has(user)) throw new Error('denied');
      await new Promise(resolve => setTimeout(resolve, 5)); saved = true;
      const message = messages.get(input.clientRequestId) ?? {id: input.clientRequestId, conversationId: input.conversationId};
      messages.set(input.clientRequestId, message); chatEvents.emit('message', message); return message;
    },
    read: async () => ({conversationId: 'room'}),
  } as unknown as ReturnType<typeof createChatService>;
  const server = createServer();
  const sockets = attachChat(server, service, async token => { checks++; if (!['alice','bob'].includes(token)) throw new Error(); return {userId: token, expiresAt: Date.now()+60000}; });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port: number}).port;
  const alice = client(`http://127.0.0.1:${port}`, {auth: {token:'alice'}});
  const bob = client(`http://127.0.0.1:${port}`, {auth: {token:'bob'}});
  try {
    await Promise.all([alice,bob].map(s => new Promise<void>(resolve => s.on('connect', resolve))));
    assert.equal(checks,2);
    assert.ok((await alice.emitWithAck('chat:join', 'foreign')).error);
    await alice.emitWithAck('chat:join','room'); await bob.emitWithAck('chat:join','room');
    const received = new Promise(resolve => bob.once('chat:message', resolve));
    const result = await alice.emitWithAck('chat:send',{conversationId:'room',clientRequestId:'one'});
    assert.equal(saved,true); assert.equal(result.data.id,'one'); await received;
    await alice.emitWithAck('chat:send',{conversationId:'room',clientRequestId:'one'});
    assert.equal(messages.size,1); assert.ok(checks > 2);
    const revoked = new Promise(resolve => bob.once('chat:revoked', resolve));
    active.delete('bob'); chatEvents.emit('membership','room','bob'); await revoked;
    assert.ok((await bob.emitWithAck('chat:send', {conversationId:'room',clientRequestId:'two'})).error);
  } finally { alice.disconnect(); bob.disconnect(); await sockets.close(); }
});
