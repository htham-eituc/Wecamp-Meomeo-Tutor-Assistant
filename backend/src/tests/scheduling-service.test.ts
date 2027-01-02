import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.SUPABASE_URL ??= 'https://test.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'test-key';
process.env.PORT ??= '3000';
process.env.CLIENT_ORIGIN ??= 'http://localhost:5173';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test';
const { createSchedulingService } = await import('../services/scheduling-service.js');
import type { prisma } from '../config/prisma.js';
const tutor = '10000000-0000-0000-0000-000000000001';
const classId = '10000000-0000-0000-0000-000000000002';
const lessonId = '10000000-0000-0000-0000-000000000003';
const participantId = '10000000-0000-0000-0000-000000000004';
const requestId = '10000000-0000-0000-0000-000000000005';
const interval = { startsAt: '2090-01-04T09:00:00+07:00', endsAt: '2090-01-04T10:00:00+07:00' };
function fixture() {
  const writes: { kind: string; data: unknown }[] = [];
  const batches: {kind: string; data: Record<string, unknown>[]}[] = [];
  const transactionOptions: unknown[] = [];
  const original = { id: lessonId, classId, tutorId: tutor, class: { status: 'PUBLISHED', classType: 'FIXED_PRIVATE', tuitionPolicy: 'HOURLY', tuitionAmount: 100000n }, status: 'SCHEDULED', startsAt: new Date('2090-01-02T02:00Z'), endsAt: new Date('2090-01-02T03:00Z'), rosterMode: 'SELECTED_PARTICIPANTS', recurringScheduleId: null as string | null, participants: [{ id: participantId, enrollmentId: 'enrolled', attendanceStatus: 'PENDING' }] };
  let event: { id: string; payload: unknown; status: string } | undefined;
  const tx = {
    class: { findFirst: async () => ({ id: classId, classType: 'FIXED_PRIVATE', status: 'PUBLISHED', tuitionPolicy: 'HOURLY', tuitionAmount: 100000n, plannedSessionCount: 12 }) },
    lessonSession: {
      findFirst: async () => original,
      findMany: async () => [] as unknown[],
      count: async () => 0,
      createManyAndReturn: async ({ data }: { data: Record<string, unknown>[] }) => { batches.push({ kind: 'lessons', data }); for (const row of data) writes.push({kind: 'create', data: row}); return data; },
      create: async ({ data }: { data: unknown }) => { writes.push({ kind: 'create', data }); return { id: 'created', ...data as object }; },
      update: async ({ data, where }: { data: object; where: object }) => { writes.push({ kind: 'update', data }); return { ...where, ...data }; },
      updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: unknown }) => { writes.push({ kind: 'cancel', data }); return { count: where.id.in.length }; },
    },
    recurringSchedule: { create: async () => ({ id: 'series' }), createMany: async ({data}: {data: Record<string, unknown>[]}) => { batches.push({kind: 'series', data}); return {count: data.length}; } },
    tutorAvailabilitySlot: { createManyAndReturn: async ({data}: {data: Record<string, unknown>[]}) => { batches.push({kind: 'slots', data}); for (const row of data) writes.push({kind:'slot', data:row}); return data; }, findMany: async () => [], create: async ({ data }: { data: unknown }) => { writes.push({ kind: 'slot', data }); return { id: 'slot', ...data as object }; } },
    enrollment: { findFirst: async () => ({ startsOn: new Date('2019-01-01'), endsOn: null, cancelledAt: null, participationEndsAt: null }), findMany: async () => [{ id: 'enrolled', startsOn: new Date('2089-01-01T00:00Z'), endsOn: null as Date | null }] },
    pricingTerm: { findMany: async () => [{ enrollmentId: null as string | null, amount: 100000n, effectiveFrom: new Date('2089-01-01'), effectiveTo: null as Date | null }] },
    lessonParticipant: { count: async () => 0, createMany: async ({data}: {data: Record<string, unknown>[]}) => { batches.push({kind:'participants', data}); return {count:data.length}; } },
    studentAccess: { findMany: async () => [{ userId: 'affected' }, { userId: 'affected' }] },
    notificationOutbox: {
      findFirst: async () => ({ payload: { result: { items: [{ recurringScheduleId: 'monday' }, { recurringScheduleId: 'wednesday' }] } } }),
      findUnique: async () => event,
      findUniqueOrThrow: async () => event!,
      create: async ({ data }: { data: { payload: unknown } }) => { event = { id: 'outbox', payload: data.payload, status: 'PENDING' }; return event; },
      update: async () => { event!.status = 'PROCESSED'; },
    },
    notification: { createMany: async ({ data }: { data: unknown }) => { writes.push({ kind: 'notification', data }); } },
  };
  const db = { ...tx, $transaction: async (callback: (value: typeof tx) => unknown, options?: unknown) => { transactionOptions.push(options); return callback(tx); } };
  return { db, tx, original, writes, batches, transactionOptions, service: createSchedulingService(db as unknown as typeof prisma) };
}
test('AC-08.01 rescheduling one occurrence updates only its ID', async () => {
  const f = fixture();
  Object.assign(f.original.class, { name: 'English conversation' });
  await f.service.reschedule(tutor, lessonId, { ...interval, requestId, scope: 'one' });
  assert.equal(f.writes.filter(w => w.kind === 'update').length, 1);
  assert.equal(f.original.startsAt.toISOString(), '2090-01-02T02:00:00.000Z');
  const notices = f.writes.find(w => w.kind === 'notification')!.data as { body: string; resourcePath: string }[];
  assert.equal(notices[0].body, 'English conversation: Lessons rescheduled. 04/01/2090, 09:00 – 04/01/2090, 10:00.');
  assert.equal(notices[0].resourcePath, '/student/schedule');
});
test('transaction conflict checks never overlap queries on the same connection', async () => {
  const f = fixture();
  let active = false;
  const calls: string[] = [];
  const query = async (name: string): Promise<never[]> => {
    assert.equal(active, false, 'A transaction query is already running');
    active = true; calls.push(name);
    await new Promise<void>(resolve => setImmediate(resolve));
    active = false; return [];
  };
  f.tx.lessonSession.findMany = () => query('lessons');
  f.tx.tutorAvailabilitySlot.findMany = () => query('slots');
  await f.service.reschedule(tutor, lessonId, { ...interval, requestId });
  assert.deepEqual(calls, ['lessons', 'slots']);
  assert.ok(f.writes.some(write => write.kind === 'update'));
});
test('AC-08.02 cancellation writes no finance; request replay changes nothing twice', async () => {
  const f = fixture();
  const input = { reason: 'Tutor unavailable', requestId };
  const first = await f.service.cancel(tutor, lessonId, input);
  assert.deepEqual(await f.service.cancel(tutor, lessonId, input), first);
  assert.deepEqual(f.writes.map(w => w.kind), ['cancel', 'notification']);
  await assert.rejects(f.service.cancel(tutor, lessonId, { ...input, reason: 'Changed reason' }), { code: 'IDEMPOTENCY_CONFLICT' });
});
test('AC-08.04 sends a single notification per affected account', async () => {
  const f = fixture();
  await f.service.cancel(tutor, lessonId, { reason: 'Unavailable', requestId });
  const notices = f.writes.find(w => w.kind === 'notification')!.data as { recipientUserId: string }[];
  assert.deepEqual(notices.map(n => n.recipientUserId), ['affected']);
});
test('AC-07.05 conflicting schedule causes no writes', async () => {
  const f = fixture();
  f.tx.lessonSession.findMany = async () => [{ id: 'conflict' }];
  await assert.rejects(f.service.reschedule(tutor, lessonId, { ...interval, requestId }), { code: 'SCHEDULE_CONFLICT' });
  assert.deepEqual(f.writes, []);
});
test('foreign lesson cannot be changed', async () => {
  const f = fixture();
  f.tx.lessonSession.findFirst = async () => null as unknown as typeof f.original;
  await assert.rejects(f.service.cancel(tutor, lessonId, { reason: 'Unavailable', requestId }), { code: 'NOT_FOUND' });
  assert.deepEqual(f.writes, []);
});
for (const fee of ['included', 'additional'] as const) test(`AC-08.03 ${fee} make-up links exactly one absent participant`, async () => {
  const f = fixture();
  f.original.startsAt = new Date('2020-01-01T02:00Z'); f.original.endsAt = new Date('2020-01-01T03:00Z');
  f.original.status = 'COMPLETED'; f.original.participants[0].attendanceStatus = 'ABSENT';
  await f.service.makeup(tutor, lessonId, { ...interval, requestId, participantId, fee, amount: 150000 });
  const data = f.writes.find(w => w.kind === 'create')!.data as { participants: { create: object }; rosterMode: string };
  assert.equal(data.rosterMode, 'SELECTED_PARTICIPANTS');
  assert.deepEqual(data.participants.create, { enrollmentId: 'enrolled', makeUpForParticipantId: participantId, billabilityOverride: fee === 'additional', unitRateSnapshot: fee === 'additional' ? 150000n : 0n });
});
test('UC08 group make-up is rejected without writes', async () => {
  const f = fixture(); f.original.class.classType = 'FIXED_GROUP';
  await assert.rejects(f.service.makeup(tutor, lessonId, { ...interval, requestId, participantId, fee: 'included' }), { code: 'VALIDATION_ERROR' });
  assert.deepEqual(f.writes, []);
});
test('UC08 pending attendance is not a recorded absence', async () => {
  const f = fixture();
  f.original.startsAt = new Date('2020-01-01T02:00Z'); f.original.endsAt = new Date('2020-01-01T03:00Z');
  await assert.rejects(f.service.makeup(tutor, lessonId, { ...interval, requestId, participantId, fee: 'included' }), { code: 'VALIDATION_ERROR' });
  assert.deepEqual(f.writes, []);
});



test('UC08 monthly and per-session policies allow included make-ups only', async () => {
  for (const policy of ['PER_SESSION', 'FIXED_MONTHLY']) {
    const f = fixture(); f.original.class.tuitionPolicy = policy;
    f.original.startsAt = new Date('2020-01-01T02:00Z'); f.original.endsAt = new Date('2020-01-01T03:00Z');
    f.original.participants[0].attendanceStatus = 'ABSENT';
    await assert.rejects(f.service.makeup(tutor, lessonId, { ...interval, requestId, participantId, fee: 'additional', amount: 150000 }), { code: 'INVALID_STATE', message: 'This tuition policy allows included make-ups only.' });
    assert.deepEqual(f.writes, []);
  }
});

test('notification delivery failure keeps the confirmed cancellation saved', async () => {
  const f = fixture();
  f.tx.notification.createMany = async () => { throw new Error('temporary delivery outage'); };
  const result = await f.service.cancel(tutor, lessonId, { reason: 'Unavailable', requestId });
  assert.deepEqual(result, { ids: [lessonId], status: 'CANCELLED' });
  assert.equal(f.writes.filter(w => w.kind === 'cancel').length, 1);
});

test('HTTP scheduling routes enforce tutor access and return service conflicts', async () => {
  const { default: express } = await import('express');
  const { createSchedulingRouter } = await import('../routes/scheduling-routes.js');
  const { SchedulingError } = await import('../services/scheduling-plan.js');
  const f = fixture(); let role: 'TUTOR' | 'STUDENT' = 'STUDENT';
  f.service.preview = async () => { throw new SchedulingError(409, 'SCHEDULE_CONFLICT', 'Existing lesson'); };
  const app = express(); app.use(express.json());
  app.use(createSchedulingRouter(f.service, (_req, res, next) => { res.locals.profile = { id: tutor, role, fullName: 'Test tutor' }; next(); }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address() as { port: number };
  try {
    const url = `http://127.0.0.1:${address.port}/api/scheduling/classes/${classId}/preview`;
    const request = () => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date: '2090-01-04', start: '09:00', end: '10:00' }) });
    assert.equal((await request()).status, 403);
    role = 'TUTOR';
    const conflict = await request();
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).error.code, 'SCHEDULE_CONFLICT');
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});


test('AC-07.02 course confirmation writes exactly twelve lessons', async () => {
  const f = fixture();
  f.tx.class.findFirst = async () => ({ id: classId, classType: 'COURSE', status: 'PUBLISHED', tuitionPolicy: 'FIXED_COURSE_FEE', tuitionAmount: 100000n, plannedSessionCount: 12 });
  await f.service.create(tutor, classId, { date: '2090-01-04', start: '09:00', end: '10:00', weekdays: [1], count: 12, requestId });
  assert.equal(f.writes.filter(w => w.kind === 'create').length, 12);
  assert.equal(f.writes.filter(w => w.kind === 'notification').length, 1);
});

test('AC-07.02 incomplete course is rejected before any writes', async () => {
  const f = fixture();
  f.tx.class.findFirst = async () => ({ id: classId, classType: 'COURSE', status: 'PUBLISHED', tuitionPolicy: 'FIXED_COURSE_FEE', tuitionAmount: 100000n, plannedSessionCount: 12 });
  await assert.rejects(f.service.create(tutor, classId, { date: '2090-01-04', start: '09:00', end: '10:00', weekdays: [1], count: 11, requestId }), { code: 'VALIDATION_ERROR' });
  assert.deepEqual(f.writes, []);
});

test('AC-07.03 workshop creates a single event and rejects recurrence', async () => {
  const f = fixture();
  f.tx.class.findFirst = async () => ({ id: classId, classType: 'WORKSHOP', status: 'PUBLISHED', tuitionPolicy: 'ONE_TIME_WORKSHOP_FEE', tuitionAmount: 100000n, plannedSessionCount: 12 });
  await f.service.create(tutor, classId, { date: '2090-01-04', start: '09:00', end: '10:00', requestId });
  assert.equal(f.writes.filter(w => w.kind === 'create').length, 1);
  const second = fixture(); second.tx.class.findFirst = f.tx.class.findFirst;
  await assert.rejects(second.service.create(tutor, classId, { date: '2090-01-04', start: '09:00', end: '10:00', weekdays: [1], count: 2, requestId }), { code: 'VALIDATION_ERROR' });
  assert.deepEqual(second.writes, []);
});



test('AC-07.04 Flexible Private creates availability without a lesson or booking', async () => {
  const f = fixture();
  f.tx.class.findFirst = async () => ({ id: classId, classType: 'FLEXIBLE_PRIVATE', status: 'PUBLISHED', tuitionPolicy: 'HOURLY', tuitionAmount: 100000n, plannedSessionCount: 12 });
  await f.service.create(tutor, classId, { date: '2090-01-04', start: '09:00', end: '10:00', requestId });
  assert.equal(f.writes.filter(w => w.kind === 'slot').length, 1);
  assert.equal(f.writes.filter(w => w.kind === 'create').length, 0);
});

test('AC-07.01 roster lookup uses inclusive enrollment dates in local lesson date', async () => {
  const f = fixture(); const calls: unknown[] = [];
  f.tx.enrollment.findMany = async (...args: unknown[]) => { calls.push(...args); return [{ id: 'enrolled', startsOn: new Date('2090-01-04T00:00Z'), endsOn: new Date('2090-01-04T00:00Z') }]; };
  await f.service.create(tutor, classId, { date: '2090-01-04', start: '00:10', end: '01:00', requestId });
  assert.equal(calls.length, 1);
  assert.equal(f.batches.find(batch => batch.kind === 'participants')!.data[0].enrollmentId, 'enrolled');
  assert.equal(f.batches.find(batch => batch.kind === 'participants')!.data[0].unitRateSnapshot, 100000n);
});

test('recurring lessons freeze each enrollment price for the local lesson day', async () => {
  const f = fixture();
  f.tx.enrollment.findMany = async () => ['an', 'binh'].map(id => ({
    id, startsOn: new Date('2089-01-01'), endsOn: null,
  }));
  let priceReads = 0;
  f.tx.pricingTerm.findMany = async () => {
    priceReads++;
    return [
      { enrollmentId: null, amount: 200000n, effectiveFrom: new Date('2089-01-01'), effectiveTo: new Date('2090-01-10') },
      { enrollmentId: null, amount: 250000n, effectiveFrom: new Date('2090-01-11'), effectiveTo: null },
      { enrollmentId: 'an', amount: 150000n, effectiveFrom: new Date('2090-01-04'), effectiveTo: new Date('2090-01-04') },
    ];
  };
  await f.service.create(tutor, classId, { date: '2090-01-04', start: '00:10', end: '01:00', weekdays: [3], count: 2, requestId });
  assert.equal(priceReads, 1);
  const participants = f.batches.find(batch => batch.kind === 'participants')!.data;
  assert.deepEqual(participants.map(row => row.unitRateSnapshot), [150000n, 200000n, 250000n, 250000n]);
});

test('a missing session price fails before writing lessons or attendance rows', async () => {
  const f = fixture();
  f.tx.pricingTerm.findMany = async () => [];
  await assert.rejects(f.service.create(tutor, classId, { date: '2090-01-04', start: '09:00', end: '10:00', requestId }), { code: 'NO_PRICING' });
  assert.deepEqual(f.writes, []);
});

test('concurrent serialization failure retries before committing once', async () => {
  const f = fixture(); let transactions = 0;
  const transaction = f.db.$transaction;
  f.db.$transaction = async callback => {
    transactions++;
    if (transactions === 1) throw Object.assign(new Error('retry'), { code: 'P2034' });
    return transaction(callback);
  };
  await f.service.cancel(tutor, lessonId, { reason: 'Unavailable', requestId });
  assert.equal(f.writes.filter(w => w.kind === 'cancel').length, 1);
  assert.equal(transactions, 3);
});



test('UC08 future scope selects all weekdays from the confirmed recurring schedule', async () => {
  const f = fixture(); f.original.recurringScheduleId = 'monday';
  const sibling = { ...f.original, id: '10000000-0000-0000-0000-000000000009', recurringScheduleId: 'wednesday', startsAt: new Date('2090-01-04T02:00Z'), endsAt: new Date('2090-01-04T03:00Z') };
  const queries: unknown[] = [];
  f.tx.lessonSession.findMany = async (...args: unknown[]) => { queries.push(...args); return [f.original, sibling]; };
  const result = await f.service.cancel(tutor, lessonId, { reason: 'Holiday', requestId, scope: 'future' });
  assert.deepEqual(result, { ids: [lessonId, sibling.id], status: 'CANCELLED' });
  assert.deepEqual(queries, [{ where: { tutorId: tutor, recurringScheduleId: { in: ['monday', 'wednesday'] }, startsAt: { gte: f.original.startsAt }, status: 'SCHEDULED' }, include: { participants: true } }]);
});

test('calendar reload preserves class/student details, shared recurring series and slot class', async () => {
  const queries: Record<string, unknown>[] = [];
  const lessons = [
    { id: lessonId, startsAt: new Date('2090-01-02'), recurringScheduleId: 'monday', class: { name: 'Private Math', classType: 'FIXED_PRIVATE' }, participants: [{ id: participantId, enrollment: { startsOn: new Date('2089-01-01'), endsOn: null, student: { status: 'ACTIVE', id: 'student', fullName: 'An Nguyen' } }, makeUpFor: { lessonSessionId: 'original' } }] },
    { id: 'other-occurrence', recurringScheduleId: 'wednesday', class: { name: 'Private Math', classType: 'FIXED_PRIVATE' }, participants: [] },
    { id: 'legacy-lesson', recurringScheduleId: 'legacy-series', class: { name: 'Old class', classType: 'FIXED_GROUP' }, participants: [] },
  ];
  const db = {
    lessonSession: { findMany: async (query: Record<string, unknown>) => { queries.push({ kind: 'lessons', ...query }); return lessons; } },
    tutorAvailabilitySlot: { findMany: async (query: Record<string, unknown>) => { queries.push({ kind: 'availability', ...query }); return [{ id: 'new-slot' }, { id: 'legacy-slot' }]; } },
    notificationOutbox: { findMany: async (query: Record<string, unknown>) => {
      queries.push({ kind: 'events', ...query });
      return [
        { id: 'creation-event', payload: { classId, result: { items: [{ id: lessonId, recurringScheduleId: 'monday' }, { id: 'other-occurrence', recurringScheduleId: 'wednesday' }] } } },
        { id: 'slot-event', payload: { classId, result: { kind: 'availability', items: [{ id: 'new-slot' }] } } },
      ];
    } },
  };
  const service = createSchedulingService(db as unknown as typeof prisma);
  const result = await service.list(tutor, '2090-01-01', '2090-02-01');
  assert.equal(result.items[0].class.name, 'Private Math');
  assert.equal(result.items[0].participants[0].enrollment.student.fullName, 'An Nguyen');
  assert.equal(result.items[0].participants[0].makeUpFor!.lessonSessionId, 'original');
  assert.deepEqual(result.items.map(item => item.seriesId), ['creation-event', 'creation-event', 'legacy-series']);
  assert.deepEqual(result.availability.map(slot => slot.classId), [classId, null]);
  const include = queries.find(query => query.kind === 'lessons')!.include;
  assert.deepEqual(include, { class: { select: { name: true, classType: true, status: true } }, participants: { include: { enrollment: { select: { startsOn: true, endsOn: true, cancelledAt: true, participationEndsAt: true, student: { select: { status: true, id: true, fullName: true, access: { where: { accessType: 'SELF' }, take: 1, select: { user: { select: { avatarPath: true } } } } } } } }, makeUpFor: { select: { lessonSessionId: true, lessonSession: { select: { startsAt: true } } } } } } });
  const where = { tutorId: tutor, startsAt: { lt: new Date('2090-01-31T17:00Z') }, endsAt: { gt: new Date('2089-12-31T17:00Z') } };
  assert.deepEqual(queries.find(query => query.kind === 'lessons')!.where, where);
  assert.deepEqual(queries.find(query => query.kind === 'availability')!.where, { ...where, isOpen: true });
  const eventWhere = queries.find(query => query.kind === 'events')!.where as Record<string, unknown>;
  assert.equal(eventWhere.eventType, 'LESSONS_CREATED');
  assert.deepEqual(eventWhere.dedupeKey, { startsWith: `schedule:${tutor}:` });
});

test('calendar date range rejects reversed, empty, malformed and oversized ranges before querying', async () => {
  let reads = 0;
  const db = { lessonSession: { findMany: async () => { reads++; return []; } } };
  const service = createSchedulingService(db as unknown as typeof prisma);
  for (const [from, to] of [
    ['2090-01-01', '2090-01-01'], ['2090-02-01', '2090-01-01'],
    ['2090-02-30', '2090-03-01'], ['2090-01-01', '2092-01-01'],
  ]) await assert.rejects(service.list(tutor, from, to), { code: 'VALIDATION_ERROR' });
  assert.equal(reads, 0);
});


test('schedule timestamp parsing rejects rollover times and missing timezone', async () => {
  const { parseInterval, SchedulingError } = await import('../services/scheduling-plan.js');
  for (const startsAt of ['2090-01-04T24:00:00Z', '2090-02-30T02:00:00Z', '2090-01-04T02:60:00Z', '2090-01-04T02:00:00', '2090-01-04T02:00:00+24:00']) {
    assert.throws(() => parseInterval({ startsAt, endsAt: '2090-01-05T03:00:00Z' }), SchedulingError);
  }
  const parsed = parseInterval({ startsAt: '2090-01-04T09:00:00+07:00', endsAt: '2090-01-04T03:00:00Z' });
  assert.equal(parsed.startsAt.toISOString(), '2090-01-04T02:00:00.000Z');
  assert.equal(parsed.endsAt.toISOString(), '2090-01-04T03:00:00.000Z');
});

test('eight weekly lessons batch lesson and roster writes with enrollment date boundaries', async () => {
  const f = fixture(); let rosterReads = 0;
  f.tx.class.findFirst = async () => ({ id: classId, classType: 'FIXED_PRIVATE', status: 'PUBLISHED', tuitionPolicy: 'FIXED_MONTHLY', tuitionAmount: 100000n, plannedSessionCount: 12 });
  f.tx.enrollment.findMany = async () => { rosterReads++; return [
    { id: 'first-two', startsOn: new Date('2089-12-01T00:00Z'), endsOn: new Date('2090-01-11T00:00Z') },
    { id: 'last-six', startsOn: new Date('2090-01-18T00:00Z'), endsOn: null },
    { id: 'outside-range', startsOn: new Date('2090-03-01T00:00Z'), endsOn: null },
  ]; };
  await f.service.create(tutor, classId, { date: '2090-01-04', start: '00:10', end: '01:00', weekdays: [3], count: 8, requestId });
  const lessons = f.batches.filter(batch => batch.kind === 'lessons');
  const participants = f.batches.filter(batch => batch.kind === 'participants');
  assert.equal(rosterReads, 1);
  assert.equal(lessons.length, 1); assert.equal(lessons[0].data.length, 8);
  assert.equal(participants.length, 1);
  const byLesson = new Map(participants[0].data.map(row => [row.lessonSessionId, row]));
  for (const row of lessons[0].data) {
    const day = new Date(+(row.startsAt as Date) + 7 * 3600000).toISOString().slice(0, 10);
    assert.equal(byLesson.get(row.id)?.enrollmentId, day <= '2090-01-11' ? 'first-two' : 'last-six');
    assert.equal(byLesson.get(row.id)?.unitRateSnapshot, null);
  }
  assert.equal(participants[0].data.length, 8);
  assert.equal(f.batches.filter(batch => batch.kind === 'series').length, 1);
  assert.deepEqual(f.transactionOptions[0], { isolationLevel: 'Serializable', maxWait: 10000, timeout: 60000 });
});

test('batch participant failure rejects confirmation without publishing notifications', async () => {
  const f = fixture();
  f.tx.lessonParticipant.createMany = async () => { throw new Error('participant write failed'); };
  await assert.rejects(f.service.create(tutor, classId, { date: '2090-01-04', start: '09:00', end: '10:00', weekdays: [3], count: 8, requestId }), /participant write failed/);
  assert.equal(f.writes.filter(write => write.kind === 'notification').length, 0);
  assert.equal(f.transactionOptions.length, 1);
});

test('database transaction expiry returns a retryable schedule timeout', async () => {
  const f = fixture(); let attempts = 0;
  f.db.$transaction = async () => { attempts++; throw Object.assign(new Error('transaction expired'), { code: 'P2028' }); };
  await assert.rejects(f.service.cancel(tutor, lessonId, { reason: 'Unavailable', requestId }), { status: 503, code: 'SCHEDULE_TIMEOUT' });
  assert.equal(attempts, 1);
  assert.deepEqual(f.writes, []);
});

test('rescheduling a long recurring series reads roster once and preserves unchanged participants', async () => {
  const f = fixture(); let rosterReads = 0;
  f.original.recurringScheduleId = 'monday'; f.original.rosterMode = 'CLASS_ROSTER';
  const lessons = Array.from({length: 52}, (_, index) => ({
    ...f.original,
    id: index === 0 ? lessonId : `series-lesson-${index}`,
    startsAt: new Date(+f.original.startsAt + index * 7 * 86400000),
    endsAt: new Date(+f.original.endsAt + index * 7 * 86400000),
    participants: [{ ...f.original.participants[0], id: `saved-participant-${index}` }],
  }));
  f.tx.lessonSession.findMany = async (...args: unknown[]) => (args[0] as {include?: unknown}).include ? lessons : [];
  f.tx.enrollment.findMany = async () => { rosterReads++; return [{ id: 'enrolled', startsOn: new Date('2089-01-01T00:00Z'), endsOn: null }]; };
  f.tx.lessonParticipant.count = async () => { throw new Error('unchanged roster must not require history checks'); };
  f.tx.lessonParticipant.createMany = async () => { throw new Error('unchanged participants must retain their IDs and prices'); };
  await f.service.reschedule(tutor, lessonId, { ...interval, requestId, scope: 'future' });
  assert.equal(rosterReads, 1);
  const updates = f.writes.filter(write => write.kind === 'update');
  assert.equal(updates.length, 52);
  const shift = +new Date(interval.startsAt) - +f.original.startsAt;
  const expectedTimes = lessons.map(row => +row.startsAt + shift).sort((a, b) => a - b);
  assert.deepEqual(updates.map(write => +(write.data as {startsAt:Date}).startsAt).sort((a, b) => a - b), expectedTimes);
  assert.equal(f.batches.filter(batch => batch.kind === 'participants').length, 0);
});


for (const policy of ['FIXED_MONTHLY', 'PER_SESSION']) test(`UC08 ${policy} included make-up preserves no-charge choice without finance writes`, async () => {
  const f = fixture(); f.original.class.tuitionPolicy = policy;
  f.original.startsAt = new Date('2020-01-01T02:00Z'); f.original.endsAt = new Date('2020-01-01T03:00Z');
  f.original.participants[0].attendanceStatus = 'ABSENT';
  await f.service.makeup(tutor, lessonId, { ...interval, requestId, participantId, fee: 'included' });
  const data = f.writes.find(write => write.kind === 'create')!.data as { participants: { create: unknown } };
  assert.deepEqual(data.participants.create, { enrollmentId: 'enrolled', makeUpForParticipantId: participantId, billabilityOverride: false, unitRateSnapshot: policy === 'PER_SESSION' ? 0n : null });
  assert.deepEqual(f.writes.map(write => write.kind), ['create', 'notification']);
  assert.equal(f.batches.length, 0);
});

test('class and weekly lessons share one transaction and retries do not duplicate them', async () => {
  const f = fixture();
  const schedule = { date: '2090-01-04', start: '09:00', end: '10:00', weekdays: [1, 3], count: 4, requestId };
  let saves = 0;
  const submit = () => f.service.saveClassSchedule(tutor, schedule, { name: 'Math' }, async tx => {
    assert.equal(tx, f.tx);
    saves++;
    return { id: classId };
  });
  assert.equal(await submit(), classId);
  assert.equal(await submit(), classId);
  assert.equal(saves, 1);
  assert.equal(f.writes.filter(w => w.kind === 'create').length, 4);
});

test('editing the class moves the original lesson and rejects stale times', async () => {
  const f = fixture();
  const change = { date: '2090-01-04', start: '09:00', end: '10:00', requestId, lessonId,
    originalStart: f.original.startsAt.toISOString(), originalEnd: f.original.endsAt.toISOString() };
  const save = async () => ({ id: classId });
  await assert.rejects(f.service.saveClassSchedule(tutor, { ...change, originalStart: interval.startsAt }, {}, save), /Lesson changed/);
  assert.equal(f.writes.length, 0);
  assert.equal(await f.service.saveClassSchedule(tutor, change, {}, save), classId);
  assert.equal(f.writes.filter(w => w.kind === 'update').length, 1);
  assert.equal(f.writes.filter(w => w.kind === 'create').length, 0);
});

test('a conflicting class schedule cannot create lessons or send notifications', async () => {
  const f = fixture();
  f.tx.lessonSession.findMany = async () => [{ id: 'busy' }];
  await assert.rejects(f.service.saveClassSchedule(tutor, {
    date: '2090-01-04', start: '09:00', end: '10:00', requestId,
  }, {}, async () => ({ id: classId })), /already has a lesson/);
  assert.equal(f.writes.length, 0);
});

test('editing an open class slot moves it in place without adding lessons', async () => {
  const f = fixture();
  const slot = { id: lessonId, startsAt: f.original.startsAt, endsAt: f.original.endsAt };
  let moved: { startsAt: Date } | undefined;
  Object.assign(f.tx.tutorAvailabilitySlot, {
    findFirst: async () => slot,
    update: async ({ data }: { data: { startsAt: Date } }) => { moved = data; return { ...slot, ...data }; },
  });
  Object.assign(f.tx.notificationOutbox, {
    findMany: async () => [{ payload: { classId, result: { kind: 'availability', items: [slot] } } }],
  });
  await f.service.saveClassSchedule(tutor, {
    date: '2090-01-04', start: '09:00', end: '10:00', requestId, availability: true,
    lessonId, originalStart: slot.startsAt.toISOString(), originalEnd: slot.endsAt.toISOString(),
  }, {}, async () => ({ id: classId }));
  assert.equal(moved?.startsAt.toISOString(), '2090-01-04T02:00:00.000Z');
  assert.equal(f.writes.filter(w => w.kind === 'create').length, 0);
});

test('empty calendar weeks do not read scheduling history', async () => {
  const f = fixture();
  const result = await f.service.list(tutor, '2090-01-01', '2090-01-08');
  assert.deepEqual(result, { items: [], availability: [] });
});

test("Flexible Private previews and saves individual slots in time order with a single write", async () => {
  const f = fixture();
  f.tx.class.findFirst = async () => ({ id: classId, classType: "FLEXIBLE_PRIVATE", status: "PUBLISHED",
    tuitionPolicy: "HOURLY", tuitionAmount: 100000n, plannedSessionCount: 12 });
  const input = { date: "2090-01-09", start: "08:00", end: "10:00", requestId, additionalSlots: [
    { date: "2090-01-04", start: "19:00", end: "19:45" },
    { date: "2090-01-09", start: "10:00", end: "11:30" },
  ] };
  const preview = await f.service.preview(tutor, classId, input);
  assert.deepEqual(preview.items.map(i => (+i.endsAt - +i.startsAt) / 60000), [45, 120, 90]);
  await f.service.create(tutor, classId, input);
  assert.equal(f.batches.length, 1);
  assert.equal(f.batches[0].kind, "slots");
  assert.equal(f.batches[0].data.length, 3);
});

test("rejects overlapping, malformed or excessive slots before writing any availability", async () => {
  const f = fixture();
  const input = { date: "2090-01-04", start: "09:00", end: "10:00", requestId,
    additionalSlots: [{ date: "2090-01-04", start: "09:30", end: "11:00" }] };
  await assert.rejects(f.service.create(tutor, classId, input), { status: 400 });
  f.tx.class.findFirst = async () => ({ id: classId, classType: "FLEXIBLE_PRIVATE", status: "PUBLISHED",
    tuitionPolicy: "HOURLY", tuitionAmount: 100000n, plannedSessionCount: 12 });
  await assert.rejects(f.service.create(tutor, classId, input), { status: 409 });
  await assert.rejects(f.service.create(tutor, classId, { ...input, weekdays: [1], count: 104 }), { status: 400 });
  await assert.rejects(f.service.create(tutor, classId, { ...input, additionalSlots: [
    { date: "2090-01-05", start: "12:00", end: "11:00" },
  ] }), { status: 400 });
  assert.equal(f.batches.length, 0);
});

test("class save reports the original slot number and conflicting weekly occurrence in Vietnam time", async () => {
  const f = fixture();
  f.tx.class.findFirst = async () => ({ id: classId, classType: "FLEXIBLE_PRIVATE", status: "PUBLISHED",
    tuitionPolicy: "HOURLY", tuitionAmount: 100000n, plannedSessionCount: 12 });
  const change = { date: "2090-02-01", start: "09:00", end: "10:00", requestId, additionalSlots: [
    { date: "2090-01-01", start: "06:00", end: "07:00", weekdays: [new Date("2090-01-01").getUTCDay() || 7], count: 2 },
  ] };
  f.tx.lessonSession.findMany = async () => [
    { id: lessonId, startsAt: new Date("2090-01-07T23:30Z"), endsAt: new Date("2090-01-08T00:30Z") },
  ];
  await assert.rejects(f.service.saveClassSchedule(tutor, change, { classId }, async () => ({ id: classId })), {
    status: 409, code: "SCHEDULE_CONFLICT",
    message: "Slot 2 (08/01/2090, 06:00 - 07:00) overlaps an existing lesson or open slot.",
  });
  assert.equal(f.batches.length, 0);
});

test("weekly and one-time slots share one batch and reject later conflicts", async () => {
  const f = fixture();
  f.tx.class.findFirst = async () => ({ id: classId, classType: "FLEXIBLE_PRIVATE", status: "PUBLISHED",
    tuitionPolicy: "HOURLY", tuitionAmount: 100000n, plannedSessionCount: 12 });
  const input = { date: "2090-01-01", start: "08:00", end: "09:00", weekdays: [1], count: 3, requestId,
    additionalSlots: [
      { date: "2090-01-01", start: "14:00", end: "15:30", weekdays: [2], until: "2090-01-14" },
      { date: "2090-01-18", start: "08:00", end: "09:00" },
    ] };
  const weekly = await f.service.preview(tutor, classId, { ...input, additionalSlots: [] });
  input.additionalSlots[1].date = weekly.items[1].startsAt.toISOString().slice(0, 10);
  await assert.rejects(f.service.create(tutor, classId, input), { status: 409 });
  assert.equal(f.batches.length, 0);
  input.additionalSlots[1].date = "2090-02-01";
  await f.service.create(tutor, classId, input);
  assert.equal(f.batches[0].data.length, 6);
});
