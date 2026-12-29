import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { createChatService } from '../services/chat-service.js';
import { hasUnreadChatMessages, listChatConversations } from '../services/chat-conversations.js';
import { searchChatMessages } from '../services/chat-search.js';
import { MATH_PREFIX, documentText, parseDocument } from '@wecamp/messaging';

test('database messaging persists rich text/photos, deduplicates, and enforces membership; all writes roll back', { skip: process.env.CHAT_DB_TEST !== '1' }, async () => {
  const rollback = new Error('ROLLBACK_TEST');
  try {
    await assert.rejects(prisma.$transaction(async tx => {
      const user = await tx.appUser.findFirstOrThrow();
      const c = await tx.conversation.create({ data: { kind: 'GROUP', name: 'Rollback integration test', directKey: randomUUID(), members: { create: { userId: user.id } } } });
      const service = createChatService({ ...tx, $transaction: async (run: (db: typeof tx) => unknown) => run(tx) } as unknown as typeof prisma);
      const photo = await tx.messageAttachment.create({ data: { conversationId: c.id, uploadedByUserId: user.id, storagePath: randomUUID(), originalName: 'test.png', contentType: 'image/png', sizeBytes: 12, status: 'READY' } });
      const input = { conversationId: c.id, clientRequestId: randomUUID(), body: 'meomeo-rich-v1:<p><strong>Hello</strong></p>', attachmentId: photo.id };
      const message = await service.send(user.id, input);
      assert.equal(message.attachment?.id, photo.id);
      assert.equal((await service.send(user.id, input)).id, message.id);
      assert.equal(await tx.message.count({where: {conversationId:c.id}}),1);
      assert.equal((await service.history(user.id,c.id)).items[0].body,input.body);
      const photoOnly = await tx.messageAttachment.create({data:{conversationId:c.id,uploadedByUserId:user.id,storagePath:randomUUID(),originalName:'preview.png',contentType:'image/png',sizeBytes:12,status:'READY'}});
      const photoMessage = await service.send(user.id,{conversationId:c.id,clientRequestId:randomUUID(),body:'',attachmentId:photoOnly.id});
      // now() is constant inside this rollback transaction; order fixture messages explicitly.
      await tx.message.update({where:{id:photoMessage.id},data:{sentAt:new Date('2099-01-01T00:00:00Z')}});
      const previews = await listChatConversations(user.id,tx as unknown as typeof prisma) as {id:string;lastMessagePreview:string;lastMessageHasAttachment:boolean;lastMessageSenderName:string}[];
      const preview = previews.find(item => item.id === c.id)!;
      assert.equal(preview.lastMessagePreview,'');
      assert.equal(preview.lastMessageHasAttachment,true);
      assert.equal(preview.lastMessageSenderName,user.fullName);
      const mathBody = MATH_PREFIX + JSON.stringify({ type: 'doc', content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Consider ', marks: [{ type: 'bold' }] }, { type: 'inlineMath', attrs: { latex: 'x^2' } }] },
        { type: 'blockMath', attrs: { latex: 'x^2=4' } },
      ] });
      const mathInput = { conversationId: c.id, clientRequestId: randomUUID(), body: mathBody, attachmentId: null };
      const math = await service.send(user.id, mathInput);
      assert.equal((await service.send(user.id, mathInput)).id, math.id);
      assert.equal((await service.history(user.id, c.id)).items.find(m => m.id === math.id)?.body, mathBody);
      assert.match(documentText(parseDocument(math.body)!), /x\^2=4/);
      await assert.rejects(service.send(user.id, { ...mathInput, clientRequestId: randomUUID(), body: MATH_PREFIX + '{' }));
      const db = tx as unknown as typeof prisma;
      const searchable = await service.send(user.id, {conversationId: c.id, clientRequestId: randomUUID(), body: 'meomeo-rich-v1:<p>Chào <strong>thầy</strong> quantumnebula greeting</p>', attachmentId: null});
      await tx.message.update({where:{id:searchable.id},data:{sentAt:new Date('2099-01-02T00:00:00Z')}});
      type Hit = {conversation:{id:string}; message:{id:string} | null};
      const found = await searchChatMessages(user.id, 'quantumnebula thay chao', 'ALL', db) as Hit[];
      assert.ok(found.some(hit => hit.message?.id === searchable.id), 'Finds words in any order, across formatting and Vietnamese accents');
      assert.ok((await searchChatMessages(user.id, '"quantumnebula greeting"', 'GROUPS', db) as Hit[]).some(hit => hit.message?.id === searchable.id));
      assert.ok(!(await searchChatMessages(user.id, 'strong quantumnebula', 'ALL', db) as Hit[]).some(hit => hit.message?.id === searchable.id), 'HTML tags are not searchable text');
      assert.ok(!(await searchChatMessages(user.id, 'quantumnebula', 'UNREAD', db) as Hit[]).some(hit => hit.conversation.id === c.id));
      assert.deepEqual(await searchChatMessages(randomUUID(), 'quantumnebula', 'ALL', db), []);
      // Seed only the relationship; opening Messages must create/reuse the direct chat.
      const tutor = await tx.appUser.findFirstOrThrow({ where: { role: 'TUTOR' } });
      const studentUser = await tx.appUser.findFirstOrThrow({ where: { role: 'STUDENT' } });
      const student = await tx.student.create({ data: { tutorId: tutor.id, fullName: 'Rollback chat student', status: 'ACTIVE' } });
      await tx.studentAccess.create({ data: { studentId: student.id, userId: studentUser.id, accessType: 'SELF' } });
      type Chat = {id:string; kind:string; members:{id:string}[]};
      const studentChats = await listChatConversations(studentUser.id, db) as Chat[];
      const direct = studentChats.find(item => item.kind === 'DIRECT' && item.members.some(m => m.id === tutor.id))!;
      assert.ok(direct, 'Student can open a direct chat without the tutor creating it first');
      const teacherChats = await listChatConversations(tutor.id, db) as Chat[];
      assert.ok(teacherChats.some(item => item.id === direct.id));
      const greeting = { conversationId: direct.id, clientRequestId: randomUUID(), body: 'Hello teacher', attachmentId: null };
      await service.send(studentUser.id, greeting);
      assert.equal(await hasUnreadChatMessages(tutor.id, db), true);
      assert.equal(await hasUnreadChatMessages(randomUUID(), db), false);
      assert.ok((await service.history(tutor.id,direct.id)).items.some(m => m.body === greeting.body));
      await assert.rejects(service.send(randomUUID(), {...greeting, clientRequestId:randomUUID()}));
      assert.equal((await listChatConversations(studentUser.id, db) as Chat[]).filter(item => item.id === direct.id).length,1);
      const start = performance.now();
      const listed = await listChatConversations(user.id, db) as {id:string; unreadCount:number; members:{id:string}[]; lastMessagePreview:string}[];
      console.log(`Conversation list: ${Math.round(performance.now() - start)} ms (${listed.length} conversations, two queries)`);
      const own = listed.find(item => item.id === c.id)!;
      assert.equal(own.lastMessagePreview, searchable.body);
      assert.equal(own.unreadCount,0);
      assert.ok(own.members.some(m => m.id === user.id));
      assert.deepEqual(await listChatConversations(randomUUID(), db), []);
      const count = await tx.conversation.count();
      await listChatConversations(user.id, db);
      assert.equal(await tx.conversation.count(), count);
      await assert.rejects(service.history(randomUUID(),c.id));
      await service.read(user.id,c.id);
      await tx.conversationMember.update({where:{conversationId_userId:{conversationId:c.id,userId:user.id}},data:{leftAt:new Date()}});
      assert.ok(!(await listChatConversations(user.id, db) as {id:string}[]).some(item => item.id === c.id));
      await assert.rejects(service.send(user.id,{...input,clientRequestId:randomUUID()}));
      throw rollback;
    }, {timeout:30000}), error => error === rollback);
  } finally { await prisma.$disconnect(); }
});
