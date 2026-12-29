import { prisma } from '../config/prisma.js';

export async function hasUnreadChatMessages(userId: string, db = prisma) {
  const [result] = await db.$queryRaw<{unread:boolean}[]>`
    SELECT EXISTS (
      SELECT 1 FROM conversation_members me JOIN conversations c ON c.id = me.conversation_id
      LEFT JOIN classes cl ON cl.id = c.class_id
      WHERE me.user_id = ${userId}::uuid AND me.left_at IS NULL
      AND (c.kind <> 'CLASS' OR (cl.status <> 'ARCHIVED' AND (cl.tutor_id = ${userId}::uuid OR EXISTS (
        SELECT 1 FROM enrollments e JOIN student_access a ON a.student_id = e.student_id
        WHERE e.class_id = c.class_id AND e.ends_on IS NULL AND a.user_id = ${userId}::uuid AND a.access_type = 'SELF'
      ))))
      AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.sender_user_id <> ${userId}::uuid
        AND m.sent_at > coalesce(me.last_read_at, '-infinity'::timestamptz))
    ) AS unread`;
  return result.unread;
}

// Constant database round trips, regardless of the number of classes or chats.
export async function listChatConversations(userId: string, db = prisma) {
  await db.$executeRaw`
    WITH eligible AS MATERIALIZED (
      SELECT c.id, c.name, c.tutor_id FROM classes c
      WHERE c.status <> 'ARCHIVED' AND (c.tutor_id = ${userId}::uuid OR EXISTS (
        SELECT 1 FROM enrollments e JOIN student_access a ON a.student_id = e.student_id
        WHERE e.class_id = c.id AND e.ends_on IS NULL AND a.user_id = ${userId}::uuid AND a.access_type = 'SELF'
      ))
    ), created AS (
      INSERT INTO conversations (id, kind, class_id, name)
      SELECT gen_random_uuid(), 'CLASS', e.id, e.name FROM eligible e
      WHERE NOT EXISTS (SELECT 1 FROM conversations c WHERE c.kind = 'CLASS' AND c.class_id = e.id)
      ON CONFLICT DO NOTHING RETURNING id, class_id
    ), threads AS (
      SELECT c.id, c.class_id FROM conversations c JOIN eligible e ON e.id = c.class_id WHERE c.kind = 'CLASS'
      UNION ALL SELECT id, class_id FROM created
    ), direct_pairs AS MATERIALIZED (
      SELECT DISTINCT s.tutor_id, a.user_id,
        least(s.tutor_id::text, a.user_id::text) || ':' || greatest(s.tutor_id::text, a.user_id::text) AS pair_key
      FROM students s JOIN student_access a ON a.student_id = s.id AND a.access_type = 'SELF'
      WHERE s.status = 'ACTIVE' AND s.tutor_id <> a.user_id
      AND (s.tutor_id = ${userId}::uuid OR a.user_id = ${userId}::uuid)
    ), direct_created AS (
      INSERT INTO conversations (id, kind, direct_key)
      SELECT gen_random_uuid(), 'DIRECT', p.pair_key FROM direct_pairs p
      WHERE NOT EXISTS (SELECT 1 FROM conversations c WHERE c.direct_key = p.pair_key)
      ON CONFLICT DO NOTHING RETURNING id, direct_key
    ), direct_threads AS (
      SELECT c.id, p.tutor_id, p.user_id FROM conversations c JOIN direct_pairs p ON p.pair_key = c.direct_key WHERE c.kind = 'DIRECT'
      UNION ALL SELECT c.id, p.tutor_id, p.user_id FROM direct_created c JOIN direct_pairs p ON p.pair_key = c.direct_key
    ), wanted AS (
      SELECT t.id, e.tutor_id AS user_id FROM threads t JOIN eligible e ON e.id = t.class_id
      UNION
      SELECT t.id, a.user_id FROM threads t JOIN enrollments e ON e.class_id = t.class_id
      JOIN student_access a ON a.student_id = e.student_id AND a.access_type = 'SELF' WHERE e.ends_on IS NULL
      UNION SELECT id, tutor_id FROM direct_threads
      UNION SELECT id, user_id FROM direct_threads
    )
    INSERT INTO conversation_members (conversation_id, user_id)
    SELECT w.id, w.user_id FROM wanted w
    WHERE NOT EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = w.id AND m.user_id = w.user_id)
    ON CONFLICT DO NOTHING`;

  const rows = await db.$queryRaw<{ conversation: unknown }[]>`
    SELECT jsonb_build_object(
      'id', c.id, 'kind', c.kind, 'classId', c.class_id,
      'name', CASE WHEN c.kind = 'DIRECT' THEN coalesce(other_user.full_name, 'Conversation') ELSE coalesce(cl.name, c.name, 'Group chat') END,
      'avatarPath', CASE WHEN c.kind = 'DIRECT' THEN other_user.avatar_path END,
      'members', coalesce(members.items, '[]'::jsonb),
      'lastMessagePreview', coalesce(last_message.body, ''), 'lastMessageAt', last_message.sent_at,
      'lastMessageSenderName', last_message.sender_name, 'lastMessageHasAttachment', coalesce(last_message.has_attachment, false),
      'lastReadAt', me.last_read_at, 'unreadCount', unread.total
    ) AS conversation
    FROM conversation_members me JOIN conversations c ON c.id = me.conversation_id
    LEFT JOIN classes cl ON cl.id = c.class_id
    LEFT JOIN LATERAL (
      SELECT u.full_name, u.avatar_path FROM conversation_members m JOIN app_users u ON u.id = m.user_id
      WHERE m.conversation_id = c.id AND m.left_at IS NULL AND m.user_id <> ${userId}::uuid LIMIT 1
    ) other_user ON c.kind = 'DIRECT'
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name, 'role', u.role, 'avatarPath', u.avatar_path) ORDER BY m.joined_at, m.user_id) AS items
      FROM conversation_members m JOIN app_users u ON u.id = m.user_id WHERE m.conversation_id = c.id AND m.left_at IS NULL
    ) members ON true
    LEFT JOIN LATERAL (
      SELECT m.body, m.sent_at, u.full_name AS sender_name,
        EXISTS (SELECT 1 FROM message_attachments a WHERE a.message_id = m.id AND a.deleted_at IS NULL) AS has_attachment
      FROM messages m JOIN app_users u ON u.id = m.sender_user_id
      WHERE m.conversation_id = c.id ORDER BY m.sent_at DESC, m.id DESC LIMIT 1
    ) last_message ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS total FROM messages WHERE conversation_id = c.id
      AND sender_user_id <> ${userId}::uuid AND sent_at > coalesce(me.last_read_at, '-infinity'::timestamptz)
    ) unread ON true
    WHERE me.user_id = ${userId}::uuid AND me.left_at IS NULL
    AND (c.kind <> 'CLASS' OR (cl.status <> 'ARCHIVED' AND (cl.tutor_id = ${userId}::uuid OR EXISTS (
      SELECT 1 FROM enrollments e JOIN student_access a ON a.student_id = e.student_id
      WHERE e.class_id = c.class_id AND e.ends_on IS NULL AND a.user_id = ${userId}::uuid AND a.access_type = 'SELF'
    ))))
    ORDER BY coalesce(last_message.sent_at, c.created_at) DESC, c.id`;
  return rows.map(row => row.conversation);
}
