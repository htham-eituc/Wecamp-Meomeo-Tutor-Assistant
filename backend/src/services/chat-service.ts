import sanitize from 'sanitize-html';
import { prisma } from '../config/prisma.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ServiceError } from './service-error.js';
import { chatEvents } from './chat-events.js';
import { documentText, MATH_PREFIX, parseDocument } from '@wecamp/messaging';

const fail = () => { throw new ServiceError(403, 'CHAT_ACCESS', 'Conversation unavailable.'); };
export function chatBody(value: unknown) {
  if (typeof value !== 'string' || value.length > 32000) throw new ServiceError(400, 'INVALID_MESSAGE', 'Message is too long.');
  if (value.startsWith(MATH_PREFIX)) {
    try { return MATH_PREFIX + JSON.stringify(parseDocument(value)); }
    catch { throw new ServiceError(400, 'INVALID_MESSAGE', 'Invalid message content or formula.'); }
  }
  if (!value.startsWith('meomeo-rich-v1:')) return value.trim();
  return 'meomeo-rich-v1:' + sanitize(value.slice(15), { allowedTags: ['p','br','strong','em','s','u','ul','ol','li','a'], allowedAttributes: { a: ['href','title'] }, allowedSchemes: ['http','https','mailto'] });
}
const include = { sender: { select: { fullName: true, avatarPath: true, role: true } }, attachments: { where: { deletedAt: null } } } satisfies Prisma.MessageInclude;
export function messageDto(m: Prisma.MessageGetPayload<{ include: typeof include }>) {
  const a = m.attachments[0];
  return { id: m.id, conversationId: m.conversationId, clientRequestId: m.clientRequestId, senderId: m.senderUserId, senderRole: m.sender.role, senderName: m.sender.fullName, senderAvatarPath: m.sender.avatarPath, body: m.body ?? '', createdAt: m.sentAt.toISOString(), attachment: a ? { id: a.id, fileName: a.originalName, mimeType: a.contentType } : null };
}
export function createChatService(db = prisma) {
  async function member(userId: string, conversationId: string, tx: Prisma.TransactionClient = db) {
    const rows = await tx.$queryRaw<{ kind: string; classId: string | null }[]>`
      SELECT c.kind::text AS kind, c.class_id AS "classId"
      FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id
      WHERE m.conversation_id = ${conversationId}::uuid AND m.user_id = ${userId}::uuid AND m.left_at IS NULL
      AND (c.kind <> 'CLASS' OR EXISTS (
        SELECT 1 FROM classes cl WHERE cl.id = c.class_id AND (cl.tutor_id = ${userId}::uuid OR EXISTS (
          SELECT 1 FROM enrollments e JOIN student_access a ON a.student_id = e.student_id
          WHERE e.class_id = cl.id AND e.ends_on IS NULL AND a.user_id = ${userId}::uuid AND a.access_type = 'SELF'
        ))
      )) LIMIT 1`;
    if (!rows[0]) return fail();
    return { conversation: rows[0] };
  }
  async function send(userId: string, input: { conversationId: string; clientRequestId: string; body: string; attachmentId: string | null }) {
    const body = chatBody(input.body);
    const text = body.startsWith(MATH_PREFIX) ? documentText(parseDocument(body)!) : sanitize(body.replace(/^meomeo-rich-v1:/, ''), { allowedTags: [] });
    if (!/^[a-f\d-]{36}$/i.test(input.clientRequestId) || (!text.trim() && !input.attachmentId)) throw new ServiceError(400, 'INVALID_MESSAGE', 'Write a message or attach a photo.');
    const run = () => db.$transaction(async tx => {
      // Membership mutations take the same lock, so revocation cannot race a send.
      await tx.$queryRaw`SELECT id FROM conversations WHERE id = ${input.conversationId}::uuid FOR UPDATE`;
      await member(userId, input.conversationId, tx);
      const previous = await tx.message.findUnique({ where: { senderUserId_clientRequestId: { senderUserId: userId, clientRequestId: input.clientRequestId } }, include });
      if (previous) {
        if (previous.conversationId !== input.conversationId || previous.body !== body || (previous.attachments[0]?.id ?? null) !== input.attachmentId) throw new ServiceError(409, 'SEND_CONFLICT', 'Request ID already used.');
        return messageDto(previous);
      }
      const m = await tx.message.create({ data: { conversationId: input.conversationId, senderUserId: userId, clientRequestId: input.clientRequestId, body } });
      if (input.attachmentId) {
        const updated = await tx.messageAttachment.updateMany({ where: { id: input.attachmentId, conversationId: input.conversationId, uploadedByUserId: userId, status: 'READY', messageId: null, deletedAt: null }, data: { messageId: m.id, status: 'ATTACHED', attachedAt: new Date() } });
        if (updated.count !== 1) throw new ServiceError(400, 'INVALID_ATTACHMENT', 'Photo unavailable.');
      }
      return messageDto(await tx.message.findUniqueOrThrow({ where: { id: m.id }, include }));
    });
    let result;
    try { result = await run(); } catch (e) { if ((e as {code?: string}).code === 'P2002') result = await run(); else throw e; }
    chatEvents.emit('message', result);
    return result;
  }
  return { member, send, async history(userId: string, id: string, since?: string, before?: string) {
    await member(userId, id);
    const items = await db.message.findMany({ where: { conversationId: id, ...(since ? { sentAt: { gte: new Date(since) } } : {}) }, ...(before ? { cursor: { id: before }, skip: 1 } : {}), orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take: 100, include });
    return { items: items.reverse().map(messageDto), nextCursor: items.length === 100 ? items[0].id : null };
  }, async read(userId: string, id: string) {
    await member(userId, id);
    const at = new Date();
    await db.conversationMember.update({ where: { conversationId_userId: { conversationId: id, userId } }, data: { lastReadAt: at } });
    const read = { conversationId: id, userId, lastReadAt: at.toISOString() };
    chatEvents.emit('read', read);
    return read;
  } };
}
