import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../config/prisma.js';
import { acceptInvitation, requestCorrection } from '../services/invitation-service.js';

for (const action of ['accept', 'correction'] as const) {
  test(`invitation ${action} validates access sequentially on its transaction connection`, async t => {
    let active = false, counts = 0, linked = false;
    const invitation = { id: 'invitation', studentId: 'student', status: 'PENDING', recipientEmail: 'student@example.test', expiresAt: new Date('2099-01-01'), student: { tutorId: 'tutor', fullName: 'Student', status: 'ACTIVE', tutor: { fullName: 'Teacher' } } };
    const tx = {
      $executeRaw: async () => 0,
      invitation: { findUnique: async () => invitation, updateMany: async () => ({ count: 1 }) },
      enrollment: { findMany: async () => [{ class: { name: 'Math' } }] },
      studentAccess: {
        count: async () => {
          assert.equal(active, false, 'A transaction query is already running');
          active = true; counts++;
          await new Promise<void>(resolve => setImmediate(resolve));
          active = false; return 0;
        },
        create: async () => { linked = true; return {}; },
      },
    };
    const original = prisma.$transaction;
    Object.defineProperty(prisma, '$transaction', { configurable: true, writable: true, value: async (run: (client: typeof tx) => Promise<unknown>) => run(tx) });
    t.after(() => { Object.defineProperty(prisma, '$transaction', { configurable: true, writable: true, value: original }); });
    const viewer = { userId: 'student-user', email: 'student@example.test' };
    const result = action === 'accept' ? await acceptInvitation(viewer, 'token') : await requestCorrection(viewer, 'token', 'Please correct my class.');
    assert.equal(counts, 2);
    assert.equal(linked, action === 'accept');
    assert.equal(result.state, action === 'accept' ? 'accepted' : 'correction-requested');
  });
}
