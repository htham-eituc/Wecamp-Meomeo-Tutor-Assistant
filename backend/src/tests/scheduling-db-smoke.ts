// Real PostgreSQL integration checks. Every fixture and action is rolled back.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { createSchedulingService } from '../services/scheduling-service.js';
const ROLLBACK = new Error('SCHEDULING_SMOKE_ROLLBACK');
const classIds: string[] = [];
const checks: string[] = [];
const check = (message: string) => { checks.push(message); console.log(`PASS ${message}`); };
try {
  // Use an existing tutor only to satisfy the deployed Supabase identity FK.
  const ownerClass = await prisma.class.findFirstOrThrow({
    where: process.env.SCHEDULING_SMOKE_CLASS_ID ? { id: process.env.SCHEDULING_SMOKE_CLASS_ID } : { name: 'Calculus 1A' },
    select: { tutorId: true },
  });
  try {
    await prisma.$transaction(async tx => {
      const db = new Proxy(tx, {
        get(target, key) {
          if (key === '$transaction') return async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx);
          const value = Reflect.get(target, key);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }) as unknown as typeof prisma;
      const service = createSchedulingService(db);
      const tutorId = ownerClass.tutorId;
      async function fixture(policy: 'FIXED_MONTHLY' | 'HOURLY') {
        const cls = await tx.class.create({ data: {
          name: `Scheduling smoke ${randomUUID()}`, tutorId, classType: 'FIXED_PRIVATE', tuitionPolicy: policy, capacity: 1,
          pricingTerms: { create: { amount: 100000n, effectiveFrom: new Date('2020-01-01T00:00Z'), createdByUserId: tutorId } },
        } });
        classIds.push(cls.id);
        const student = await tx.student.create({ data: { tutorId, fullName: 'Scheduling rollback fixture' } });
        const enrollment = await tx.enrollment.create({ data: { classId: cls.id, studentId: student.id, startsOn: new Date('2020-01-01T00:00:00Z') } });
        return { cls, enrollment };
      }
      const monthly = await fixture('FIXED_MONTHLY');
      const requestId = randomUUID();
      const input = { date: '2100-01-04', start: '11:00', end: '12:00', weekdays: [2], count: 8, requestId };
      const created = await service.create(tutorId, monthly.cls.id, input) as unknown as { items: { id: string; startsAt: string; endsAt: string }[] };
      assert.equal(created.items.length, 8);
      assert.equal(await tx.lessonParticipant.count({ where: { enrollmentId: monthly.enrollment.id } }), 8);
      assert.deepEqual(await service.create(tutorId, monthly.cls.id, input), created);
      assert.equal(await tx.lessonSession.count({ where: { classId: monthly.cls.id } }), 8);
      check('eight recurring lessons, correct roster and idempotent retry');
      const loaded = await service.list(tutorId, '2100-01-01', '2101-01-01');
      const saved = loaded.items.filter(item => item.classId === monthly.cls.id);
      assert.equal(saved.length, 8);
      assert.ok(saved.every(item => item.participants[0].enrollment.student.fullName === 'Scheduling rollback fixture'));
      assert.equal(new Set(saved.map(item => item.seriesId)).size, 1);
      check('calendar read restores real class, student and series data');
      const shifted = (value: string) => new Date(+new Date(value) + 86400000).toISOString();
      const first = created.items[0], next = created.items[1];
      await service.reschedule(tutorId, first.id, { startsAt: shifted(first.startsAt), endsAt: shifted(first.endsAt), scope: 'one', requestId: randomUUID() });
      assert.equal((await tx.lessonSession.findUniqueOrThrow({ where: { id: next.id } })).startsAt.toISOString(), next.startsAt);
      check('reschedule one occurrence preserves the next occurrence');
      await assert.rejects(service.reschedule(tutorId, first.id, { startsAt: next.startsAt, endsAt: next.endsAt, requestId: randomUUID() }), { code: 'SCHEDULE_CONFLICT' });
      check('conflicting move rejected without partial changes');
      const moved = await service.reschedule(tutorId, next.id, { startsAt: shifted(next.startsAt), endsAt: shifted(next.endsAt), scope: 'future', requestId: randomUUID() }) as unknown as { items: unknown[] };
      assert.equal(moved.items.length, 7);
      check('reschedule following seven occurrences via real series lookup');
      await service.cancel(tutorId, first.id, { scope: 'one', reason: 'Rollback smoke', requestId: randomUUID() });
      assert.equal(await tx.lessonSession.count({ where: { classId: monthly.cls.id, status: 'CANCELLED' } }), 1);
      await service.cancel(tutorId, next.id, { scope: 'future', reason: 'Rollback smoke', requestId: randomUUID() });
      assert.equal(await tx.lessonSession.count({ where: { classId: monthly.cls.id, status: 'CANCELLED' } }), 8);
      check('cancel one and following occurrences retains eight cancelled records');
      async function absence(f: Awaited<ReturnType<typeof fixture>>, date: string) {
        const lesson = await tx.lessonSession.create({ data: { classId: f.cls.id, tutorId, rosterMode: 'CLASS_ROSTER', status: 'COMPLETED', startsAt: new Date(`${date}T01:00:00Z`), endsAt: new Date(`${date}T02:00:00Z`) } });
        const participant = await tx.lessonParticipant.create({ data: { lessonSessionId: lesson.id, enrollmentId: f.enrollment.id, attendanceStatus: 'ABSENT', unitRateSnapshot: f.cls.tuitionPolicy === 'HOURLY' ? 100000n : null } });
        return { lesson, participant };
      }
      const old = await absence(monthly, '2020-01-05');
      const included = { participantId: old.participant.id, startsAt: '2100-03-01T09:00:00+07:00', endsAt: '2100-03-01T10:00:00+07:00', fee: 'included' as const, requestId: randomUUID() };
      await service.makeup(tutorId, old.lesson.id, included);
      await assert.rejects(service.makeup(tutorId, old.lesson.id, { ...included, requestId: randomUUID() }), { code: 'INVALID_STATE' });
      const replacement = await tx.lessonParticipant.findFirstOrThrow({ where: { makeUpForParticipantId: old.participant.id } });
      assert.equal(replacement.billabilityOverride, false); assert.equal(replacement.unitRateSnapshot, null);
      check('included private makeup links one absence and rejects duplicate replacements');
      const hourly = await fixture('HOURLY');
      const oldHourly = await absence(hourly, '2020-01-06');
      await service.makeup(tutorId, oldHourly.lesson.id, { participantId: oldHourly.participant.id, startsAt: '2100-03-02T09:00:00+07:00', endsAt: '2100-03-02T10:00:00+07:00', fee: 'additional', amount: 150000, requestId: randomUUID() });
      const charged = await tx.lessonParticipant.findFirstOrThrow({ where: { makeUpForParticipantId: oldHourly.participant.id } });
      assert.equal(charged.billabilityOverride, true); assert.equal(charged.unitRateSnapshot, 150000n);
      check('additional private makeup preserves its separate rate');
      const where = { enrollmentId: { in: [monthly.enrollment.id, hourly.enrollment.id] } };
      assert.equal(await tx.billItem.count({ where }), 0);
      assert.equal(await tx.prepaidSessionLedger.count({ where }), 0);
      assert.ok((await service.history(tutorId, first.id)).items.length >= 3);
      check('history retained; scheduling creates no bill item or prepaid deduction');
      await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
      throw ROLLBACK;
    }, { isolationLevel: 'Serializable', maxWait: 10000, timeout: 60000 });
  } catch (error) { if (error !== ROLLBACK) throw error; }
  assert.equal(await prisma.class.count({ where: { id: { in: classIds } } }), 0);
  console.log(`PASS all ${checks.length} checks; all fixtures/actions rolled back; no persistent test rows`);
} catch (error) {
  console.error('Scheduling database smoke failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally { await prisma.$disconnect(); }
