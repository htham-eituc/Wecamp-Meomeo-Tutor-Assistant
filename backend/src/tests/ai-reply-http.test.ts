import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import type { ReplyOptions } from '@wecamp/messaging';

process.env.SUPABASE_URL = 'http://127.0.0.1:1';
process.env.SUPABASE_PUBLISHABLE_KEY = 'test';
process.env.DATABASE_URL = 'postgresql://nobody:nothing@127.0.0.1:1/none';
process.env.PORT = '4000';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.GEMINI_API_KEY = 'test-server-only-key';
process.env.GEMINI_MODEL = 'test-model';
process.env.AI_REPLY_PROVIDER = 'gemini';
const teacher = '10000000-0000-0000-0000-000000000001';
const student = '10000000-0000-0000-0000-000000000002';
const stranger = '10000000-0000-0000-0000-000000000003';
const cid = '10000000-0000-0000-0000-000000000004';
const mid = '10000000-0000-0000-0000-000000000005';
const input: ReplyOptions = { conversationId: cid, messageId: mid, strategy: 'hint', detail: 'standard', instructions: '' };
const output = { blocks: [{ type: 'paragraph', content: [{ type: 'text', value: 'Try the next step.' }] }] };
let server: Server, origin: string, providerCalls = 0;
const request = globalThis.fetch;

before(async () => {
  const { prisma } = await import('../config/prisma.js');
  Object.defineProperty(prisma, 'appUser', { value: { findUnique: async ({ where }: { where: { id: string } }) => ({ role: where.id === student ? 'STUDENT' : 'TUTOR' }) }, configurable: true });
  Object.defineProperty(prisma, '$queryRaw', { value: async (_query: unknown, _conversation: string, user: string) => user === teacher ? [{ kind: 'DIRECT', classId: null }] : [], configurable: true });
  Object.defineProperty(prisma, 'message', { value: {
    findFirst: async ({ where }: { where: { conversationId: string; id: string } }) => where.conversationId === cid && where.id === mid
      ? { id: mid, body: 'How do I solve this?', sentAt: new Date(), sender: { role: 'STUDENT' }, attachments: [] } : null,
    findMany: async () => [],
    create: () => { throw new Error('Generation must never deliver messages'); },
  }, configurable: true });
  const { supabase } = await import('../config/supabase.js');
  Object.defineProperty(supabase.auth, 'getClaims', { value: async (token: string) => ({ data: { claims: {
    sub: ({ teacher, student, stranger } as Record<string, string>)[token],
    iss: 'http://127.0.0.1:1/auth/v1', aud: 'authenticated', role: 'authenticated', exp: Date.now() / 1000 + 60,
  } }, error: null }), configurable: true });
  globalThis.fetch = (url, init) => {
    if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
      providerCalls++;
      return Promise.resolve(Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(output) }] } }] }));
    }
    return request(url, init);
  };
  const { chatRouter } = await import('../routes/chat-routes.js');
  const app = express(); app.use(chatRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.on('listening', resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => {
  globalThis.fetch = request;
  await new Promise<void>(resolve => server.close(() => resolve()));
});
const call = (token: string, body: unknown = input) => request(origin + '/api/chat/ai-reply', {
  method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('AI HTTP action rejects missing authentication, students, nonmembers and messages outside the conversation', async () => {
  assert.equal((await call('')).status, 401);
  assert.equal((await call('student')).status, 403);
  assert.equal((await call('stranger')).status, 403);
  assert.equal((await call('teacher', { ...input, messageId: cid })).status, 403);
  assert.equal(providerCalls, 0);
});
test('AI HTTP action validates requests and returns only a teacher-reviewable draft', async () => {
  assert.equal((await call('teacher', { ...input, strategy: 'invalid' })).status, 400);
  const response = await call('teacher');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), output);
  assert.equal(providerCalls, 1);
});
test('AI HTTP action reports rate limits without provider calls or message writes', async () => {
  // Missing-message attempts also consume quota: one failed attempt and one success above.
  for (let i = 0; i < 3; i++) assert.equal((await call('teacher')).status, 200);
  const response = await call('teacher');
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '60');
  assert.equal(providerCalls, 4);
});
