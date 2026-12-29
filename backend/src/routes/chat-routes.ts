import { Router, json } from 'express';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { prisma as db } from '../config/prisma.js';
import { supabase } from '../config/supabase.js';
import { env } from '../config/env.js';
import { createSocketIdentity } from '../services/socket-identity.js';
import { createChatService, messageDto } from '../services/chat-service.js';
import { chatEvents } from '../services/chat-events.js';
import { hasUnreadChatMessages, listChatConversations } from '../services/chat-conversations.js';
import { searchChatMessages } from '../services/chat-search.js';
import { createAiReplyService } from '../services/ai-reply-service.js';
import { ServiceError } from '../services/service-error.js';

export const chatRouter = Router();
const chat = createChatService();
const generateAiReply = createAiReplyService({ download: async (path, signal) => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new ServiceError(503, 'AI_STORAGE', 'Question image storage is not configured on the server.');
  const storage = createClient(env.supabaseUrl, key, { auth: { persistSession: false }, global: {
    fetch: (input, init) => fetch(input, { ...init, signal }),
  } }).storage.from('chat-images');
  const { data, error } = await storage.download(path);
  if (error || !data || data.size > 5 * 1024 * 1024) throw new ServiceError(502, 'AI_IMAGE', 'A question image could not be loaded. Try again.');
  return new Uint8Array(await data.arrayBuffer());
} });
const verify = createSocketIdentity(token => supabase.auth.getClaims(token), `${env.supabaseUrl.replace(/\/$/, '')}/auth/v1`);
chatRouter.use('/api/chat', async (req, res, next) => {
  try { res.locals.chatUser = (await verify(req.headers.authorization?.replace(/^Bearer /, '') ?? '')).userId; next(); }
  catch { res.status(401).json({ error: 'Authentication required.' }); }
});
chatRouter.use('/api/chat', json({ limit: '12mb' }));
chatRouter.all('/api/chat/:action', async (req, res) => {
  const userId = res.locals.chatUser as string;
  const b = req.body ?? {};
  const action = req.params.action;
  try {
    if (action === 'ai-reply' && req.method === 'POST') {
      const controller = new AbortController();
      const abort = () => { if (!res.writableEnded) controller.abort(); };
      res.on('close', abort);
      try { res.json(await generateAiReply(userId, b, controller.signal)); }
      finally { res.off('close', abort); }
      return;
    }
    const profile = ['students','create','rename','add'].includes(String(action)) ? await db.appUser.findUniqueOrThrow({ where: { id: userId } }) : null;
    const students = () => db.student.findMany({ where: { tutorId: userId, status: 'ACTIVE' }, include: { access: { where: { accessType: 'SELF' } } } });
    if (action === 'students' && req.method === 'GET') {
      if (profile?.role !== 'TUTOR') { res.json([]); return; }
      res.json((await students()).map(s => ({ id: s.id, name: s.fullName, linked: s.access.length > 0 }))); return;
    }
    if (action === 'conversations' && req.method === 'GET') {
      res.json(await listChatConversations(userId)); return;
    }
    if (action === 'unread' && req.method === 'GET') { res.json({unread: await hasUnreadChatMessages(userId)}); return; }
    if (action === 'search' && req.method === 'POST') { res.json(await searchChatMessages(userId, b.query, b.filter)); return; }
    if (action === 'create' && req.method === 'POST') {
      if (profile?.role !== 'TUTOR' || !Array.isArray(b.studentIds) || !b.studentIds.length || b.studentIds.length > 50) throw new Error();
      const selected = (await students()).filter(s => b.studentIds.includes(s.id));
      if (selected.length !== new Set(b.studentIds).size || selected.some(s => !s.access.length)) throw new Error();
      const ids = [...new Set([userId, ...selected.flatMap(s => s.access.map(a => a.userId))])];
      const key = selected.length === 1 ? ids.sort().join(':') : randomUUID();
      const c = await db.conversation.upsert({ where: { directKey: key }, update: {}, create: { kind: selected.length === 1 ? 'DIRECT' : 'GROUP', directKey: key, name: String(b.name || selected.map(s => s.fullName).join(', ')).slice(0, 120), members: { create: ids.map(id => ({ userId: id })) } } });
      res.json({ id: c.id }); return;
    }
    if (['rename','add','leave'].includes(String(action)) && req.method === 'POST') {
      const m = await chat.member(userId, b.id);
      if (m.conversation.kind !== 'GROUP' || action !== 'leave' && profile?.role !== 'TUTOR') throw new Error();
      await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM conversations WHERE id = ${b.id}::uuid FOR UPDATE`;
        await chat.member(userId, b.id, tx);
        if (action === 'rename') {
          if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 120) throw new Error();
          await tx.conversation.update({ where: { id: b.id }, data: { name: b.name.trim() } });
        } else if (action === 'leave') {
          await tx.conversationMember.update({ where: { conversationId_userId: { conversationId: b.id, userId } }, data: { leftAt: new Date() } });
        } else {
          if (!Array.isArray(b.studentIds) || b.studentIds.length > 50) throw new Error();
          const selected = (await students()).filter(s => b.studentIds.includes(s.id));
          if (selected.length !== new Set(b.studentIds).size || selected.some(s => !s.access.length)) throw new Error();
          for (const s of selected) for (const a of s.access) await tx.conversationMember.upsert({ where: { conversationId_userId: { conversationId: b.id, userId: a.userId } }, update: { leftAt: null, joinedAt: new Date() }, create: { conversationId: b.id, userId: a.userId } });
        }
      });
      chatEvents.emit('membership', b.id, action === 'leave' ? userId : null);
      res.json({ ok: true }); return;
    }
    if (action === 'history' && req.method === 'POST') { res.json(await chat.history(userId, b.id, b.since, b.before)); return; }
    if (action === 'send' && req.method === 'POST') { res.json(await chat.send(userId, b)); return; }
    if (action === 'read' && req.method === 'POST') { res.json(await chat.read(userId, b.id)); return; }
    if (action === 'media' && req.method === 'POST') {
      await chat.member(userId, b.id);
      const rows = await db.message.findMany({ where: { conversationId: b.id, attachments: { some: { deletedAt: null, status: 'ATTACHED' } } }, take: 100, orderBy: { sentAt: 'desc' }, include: { sender: { select: { fullName: true, avatarPath: true, role: true } }, attachments: { where: { deletedAt: null } } } });
      res.json(rows.map(messageDto).map(m => ({ messageId: m.id, attachment: m.attachment, senderName: m.senderName, createdAt: m.createdAt }))); return;
    }
    if (action === 'upload' && req.method === 'POST' || action === 'image' && req.method === 'POST') {
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!key) { res.status(503).json({ error: 'Chat storage is not configured on the server.' }); return; }
      const storage = createClient(env.supabaseUrl, key, { auth: { persistSession: false } }).storage.from('chat-images');
      if (action === 'image') {
        const a = await db.messageAttachment.findUniqueOrThrow({ where: { id: b.id } });
        await chat.member(userId, a.conversationId);
        if (a.deletedAt || (a.status !== 'ATTACHED' && a.uploadedByUserId !== userId)) throw new Error();
        const { data, error } = await storage.createSignedUrl(a.storagePath, 300);
        if (error) throw error;
        res.json({ url: data.signedUrl }); return;
      }
      await chat.member(userId, b.conversationId);
      const bytes = Buffer.from(String(b.data), 'base64');
      const type = bytes.subarray(0, 3).equals(Buffer.from([255,216,255])) ? 'image/jpeg' : bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' : bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP' ? 'image/webp' : null;
      if (!type || type !== b.mimeType || bytes.length > 5 * 1024 * 1024) { res.status(400).json({ error: 'Choose a JPEG, PNG or WebP photo up to 5 MB.' }); return; }
      const id = randomUUID(), path = `${b.conversationId}/${userId}/${id}`;
      const { error } = await storage.upload(path, bytes, { contentType: type });
      if (error) throw error;
      try { await db.messageAttachment.create({ data: { id, conversationId: b.conversationId, uploadedByUserId: userId, storagePath: path, originalName: String(b.fileName).slice(0,200), contentType: type, sizeBytes: bytes.length, status: 'READY' } }); }
      catch (error) { await storage.remove([path]); throw error; }
      res.json({ id, fileName: String(b.fileName).slice(0,200), mimeType: type, status: 'READY' }); return;
    }
    res.status(404).json({ error: 'Unknown chat operation.' });
  } catch (error) {
    if (action === 'ai-reply' && error instanceof ServiceError) {
      if (error.status === 429) res.setHeader('Retry-After', '60');
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    res.status(403).json({ error: 'Chat request unavailable. Check access and try again.' });
  }
});
