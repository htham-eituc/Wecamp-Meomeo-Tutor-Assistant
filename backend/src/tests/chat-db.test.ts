import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { createChatService } from '../services/chat-service.js';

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
      await assert.rejects(service.history(randomUUID(),c.id));
      await service.read(user.id,c.id);
      await tx.conversationMember.update({where:{conversationId_userId:{conversationId:c.id,userId:user.id}},data:{leftAt:new Date()}});
      await assert.rejects(service.send(user.id,{...input,clientRequestId:randomUUID()}));
      throw rollback;
    }, {timeout:30000}), error => error === rollback);
  } finally { await prisma.$disconnect(); }
});
