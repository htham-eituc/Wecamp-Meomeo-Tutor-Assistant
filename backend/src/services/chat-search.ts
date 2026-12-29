import { prisma } from '../config/prisma.js';
import { listChatConversations } from './chat-conversations.js';
import { ServiceError } from './service-error.js';

type Conversation = {id: string; name: string; kind: string; unreadCount: number};
export async function searchChatMessages(userId: string, query: unknown, filter: unknown = 'ALL', db = prisma) {
  if (typeof query !== 'string' || !query.trim() || query.length > 120 || !['ALL','UNREAD','GROUPS'].includes(String(filter))) {
    throw new ServiceError(400, 'INVALID_SEARCH', 'Enter 1 to 120 characters and a valid filter.');
  }
  const conversations = (await listChatConversations(userId, db) as Conversation[])
    .filter(c => filter === 'UNREAD' ? c.unreadCount > 0 : filter === 'GROUPS' ? c.kind !== 'DIRECT' : true);
  if (!conversations.length) return [];
  const ids = conversations.map(c => c.id);
  const rows = await db.$queryRaw<{conversationId: string; message: unknown}[]>`
    WITH query AS (SELECT websearch_to_tsquery('simple', public.chat_search_text(${query.trim()})) AS terms),
    matches AS (
      SELECT m.*, ts_rank_cd(to_tsvector('simple', public.chat_search_text(m.body)), q.terms) AS rank,
        row_number() OVER (PARTITION BY m.conversation_id ORDER BY
          ts_rank_cd(to_tsvector('simple', public.chat_search_text(m.body)), q.terms) DESC, m.sent_at DESC, m.id DESC) AS position
      FROM messages m CROSS JOIN query q
      JOIN conversation_members me ON me.conversation_id = m.conversation_id AND me.user_id = ${userId}::uuid AND me.left_at IS NULL
      JOIN conversations c ON c.id = m.conversation_id
      LEFT JOIN classes cl ON cl.id = c.class_id
      WHERE m.conversation_id = ANY(${ids}::uuid[])
      AND (c.kind <> 'CLASS' OR (cl.status <> 'ARCHIVED' AND (cl.tutor_id = ${userId}::uuid OR EXISTS (
        SELECT 1 FROM enrollments e JOIN student_access a ON a.student_id = e.student_id
        WHERE e.class_id = c.class_id AND e.ends_on IS NULL AND a.user_id = ${userId}::uuid AND a.access_type = 'SELF'
      ))))
      AND to_tsvector('simple', public.chat_search_text(m.body)) @@ q.terms
    )
    SELECT m.conversation_id AS "conversationId", jsonb_build_object(
      'id', m.id, 'conversationId', m.conversation_id, 'clientRequestId', m.client_request_id,
      'senderId', m.sender_user_id, 'senderName', u.full_name, 'senderAvatarPath', u.avatar_path,
      'body', coalesce(m.body, ''), 'createdAt', m.sent_at, 'attachment', a.item
    ) AS message
    FROM matches m JOIN app_users u ON u.id = m.sender_user_id
    LEFT JOIN LATERAL (
      SELECT jsonb_build_object('id', id, 'fileName', original_name, 'mimeType', content_type) AS item
      FROM message_attachments WHERE message_id = m.id AND deleted_at IS NULL LIMIT 1
    ) a ON true
    WHERE m.position <= 3 ORDER BY m.rank DESC, m.sent_at DESC, m.id DESC LIMIT 100`;
  const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
  const byId = new Map(conversations.map(c => [c.id, c]));
  return [
    ...conversations.filter(c => fold(c.name).includes(fold(query.trim()))).slice(0, 20).map(conversation => ({conversation, message: null})),
    ...rows.map(row => ({conversation: byId.get(row.conversationId)!, message: row.message})),
  ];
}
