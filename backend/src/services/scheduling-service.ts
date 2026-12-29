import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { Prisma } from '../generated/prisma/client.js';
import { resolvePrice } from './pricing-service.js';
import { buildSchedule, invalid, localDay, overlaps, parseDate, parseInterval, SchedulingError, type Interval, type ScheduleInput } from './scheduling-plan.js';
export { SchedulingError } from './scheduling-plan.js';
type Tx = Prisma.TransactionClient;
type Change = { scope?: 'one' | 'future'; reason?: string; requestId: string };
type Move = Change & { startsAt: string; endsAt: string };
type Makeup = Move & { participantId: string; fee: 'included' | 'additional'; amount?: number };
function scheduleNotice(className: string, change: string, lessons: Interval[]) {
  const format = (date: Date) => new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date);
  const times = [...lessons].sort((a, b) => +a.startsAt - +b.startsAt)
    .map(lesson => `${format(lesson.startsAt)} – ${format(lesson.endsAt)}`).join('; ');
  return `${className}: ${change}. ${times}.`;
}
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, current) => current && typeof current === 'object' && !Array.isArray(current)
    ? Object.fromEntries(Object.entries(current).sort(([a], [b]) => a.localeCompare(b))) : current);
}
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value, (_key, v) => typeof v === 'bigint' ? v.toString() : v));
function future(interval: Interval) { if (interval.startsAt <= new Date()) invalid('Only upcoming times can be scheduled.'); }
function uuid(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) invalid('A valid UUID is required.');
}
const RATE_POLICIES = ['PER_SCHEDULED_SESSION', 'PER_ATTENDED_SESSION', 'PER_SESSION', 'HOURLY', 'PER_BOOKED_SESSION'];
async function loadSchedulePrices(tx: Tx, policy: string, classId: string, enrollmentIds: string[], firstDay: Date, lastDay: Date) {
  if (!RATE_POLICIES.includes(policy) || !enrollmentIds.length) return [];
  return tx.pricingTerm.findMany({
    where: {
      classId, effectiveFrom: { lte: lastDay },
      AND: [
        { OR: [{ enrollmentId: null }, { enrollmentId: { in: enrollmentIds } }] },
        { OR: [{ effectiveTo: null }, { effectiveTo: { gte: firstDay } }] },
      ],
    },
    select: { enrollmentId: true, amount: true, effectiveFrom: true, effectiveTo: true },
  });
}
function snapshot(policy: string, prices: Awaited<ReturnType<typeof loadSchedulePrices>>, day: Date, enrollmentId: string) {
  if (!RATE_POLICIES.includes(policy)) return null;
  const amount = resolvePrice(prices, day, enrollmentId);
  if (amount === null) throw new SchedulingError(409, 'NO_PRICING', `No tuition price is configured for ${day.toISOString().slice(0, 10)}.`);
  return amount;
}
function writable(status: string) { if (status === 'ARCHIVED' || status === 'COMPLETED') throw new SchedulingError(409, 'INVALID_STATE', 'This class is read-only.'); }
async function owned(tx: Tx, tutorId: string, classId: string) {
  uuid(classId);
  const cls = await tx.class.findFirst({ where: { id: classId, tutorId } });
  if (!cls) throw new SchedulingError(404, 'NOT_FOUND', 'Class not found.');
  writable(cls.status); return cls;
}
async function conflicts(tx: Tx, tutorId: string, intervals: Interval[], exclude: string[] = [], slotIds: string[] = []) {
  for (let i = 0; i < intervals.length; i++) {
    if (intervals.slice(i + 1).some(other => overlaps(intervals[i], other))) throw new SchedulingError(409, 'SCHEDULE_CONFLICT', 'Proposed lessons overlap.');
  }
  const conditions = intervals.map(i => ({ startsAt: { lt: i.endsAt }, endsAt: { gt: i.startsAt } }));
  // An interactive transaction owns one pg connection; its queries must not overlap.
  const lessons = await tx.lessonSession.findMany({ where: { tutorId, status: { not: 'CANCELLED' }, id: { notIn: exclude }, OR: conditions }, select: { id: true, startsAt: true, endsAt: true } });
  const slots = await tx.tutorAvailabilitySlot.findMany({ where: { tutorId, isOpen: true, id: { notIn: slotIds }, OR: conditions }, select: { id: true, startsAt: true, endsAt: true } });
  return [...lessons, ...slots];
}
async function noConflicts(tx: Tx, tutorId: string, intervals: Interval[], exclude: string[] = [], slots: string[] = []) {
  if ((await conflicts(tx, tutorId, intervals, exclude, slots)).length) throw new SchedulingError(409, 'SCHEDULE_CONFLICT', 'Tutor already has a lesson or open slot at this time.');
}
async function recipients(tx: Tx, enrollmentIds: string[]) {
  const access = await tx.studentAccess.findMany({ where: { student: { enrollments: { some: { id: { in: enrollmentIds } } } } }, select: { userId: true } });
  return [...new Set(access.map(a => a.userId))];
}
export function createSchedulingService(db = prisma) {
  async function deliver(id: string) {
    try {
      await db.$transaction(async tx => {
        const event = await tx.notificationOutbox.findUniqueOrThrow({ where: { id } });
        if (event.status === 'PROCESSED') return;
        const payload = event.payload as { recipientIds: string[]; body?: string };
        await tx.notification.createMany({ data: payload.recipientIds.map(recipientUserId => ({ outboxId: id, recipientUserId, title: 'Schedule updated', body: payload.body ?? 'Your lesson schedule has changed.', resourcePath: '/student/schedule' })), skipDuplicates: true });
        await tx.notificationOutbox.update({ where: { id }, data: { status: 'PROCESSED', processedAt: new Date() } });
      });
    } catch { /* Source remains saved; a retry of the request retries pending delivery. */ }
  }
  async function mutate(tutorId: string, requestId: string, action: string, input: unknown, operation: (tx: Tx) => Promise<{ result: unknown; enrollmentIds: string[]; history?: unknown; body?: string }>) {
    uuid(tutorId); uuid(requestId);
    const dedupeKey = `schedule:${tutorId}:${requestId}`;
    const fingerprint = createHash('sha256').update(canonical({ action, input })).digest('hex');
    for (let attempt = 0; ; attempt++) {
      try {
        const saved = await db.$transaction(async tx => {
          const previous = await tx.notificationOutbox.findUnique({ where: { dedupeKey } });
          if (previous) {
            const payload = previous.payload as { fingerprint: string; result: Prisma.JsonValue };
            if (payload.fingerprint !== fingerprint) throw new SchedulingError(409, 'IDEMPOTENCY_CONFLICT', 'Request ID already used for another change.');
            return { id: previous.id, result: payload.result };
          }
          const { result, enrollmentIds, history, body } = await operation(tx);
          const recipientIds = await recipients(tx, enrollmentIds);
          const event = await tx.notificationOutbox.create({ data: { eventType: action, dedupeKey, payload: json({ fingerprint, result, recipientIds, history, body, title: 'Schedule updated', resourcePath: '/student/schedule', ...(action === "LESSONS_CREATED" ? { classId: (input as { classId: string }).classId } : {}) }) } });
          return { id: event.id, result: json(result) };
        }, { isolationLevel: 'Serializable', maxWait: 10_000, timeout: 60_000 });
        await deliver(saved.id); return saved.result;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if ((code === 'P2034' || code === 'P2002') && attempt < 2) continue;
        if (code === 'P2028') throw new SchedulingError(503, 'SCHEDULE_TIMEOUT', 'Saving the schedule timed out. Retry to confirm the same request.');
        if (code === 'P2034' || code === 'P2002' || code === 'P2004') throw new SchedulingError(409, 'SCHEDULE_CONFLICT', 'Schedule changed concurrently. Refresh and retry.');
        throw error;
      }
    }
  }
  async function selected(tx: Tx, tutorId: string, lessonId: string, scope: unknown) {
    uuid(lessonId);
    if (scope !== undefined && scope !== 'one' && scope !== 'future') invalid('Scope must be one or future.');
    const lesson = await tx.lessonSession.findFirst({ where: { id: lessonId, tutorId }, include: { class: true, participants: true } });
    if (!lesson) throw new SchedulingError(404, 'NOT_FOUND', 'Lesson not found.');
    writable(lesson.class.status);
    if (lesson.status !== 'SCHEDULED' || lesson.startsAt <= new Date()) throw new SchedulingError(409, 'INVALID_STATE', 'Only upcoming scheduled lessons can be changed.');
    let seriesIds = lesson.recurringScheduleId ? [lesson.recurringScheduleId] : [];
    if (scope === 'future' && lesson.recurringScheduleId) {
      const source = await tx.notificationOutbox.findFirst({ where: { eventType: 'LESSONS_CREATED', dedupeKey: { startsWith: 'schedule:' + tutorId + ':' }, payload: { path: ['result', 'items'], array_contains: [{ id: lesson.id }] } } });
      if (source) {
        const payload = source.payload as { result: { items: { recurringScheduleId?: string }[] } };
        seriesIds = [...new Set(payload.result.items.flatMap(item => item.recurringScheduleId ? [item.recurringScheduleId] : []))];
      }
    }
    const lessons = scope === 'future' && lesson.recurringScheduleId
      ? await tx.lessonSession.findMany({ where: { tutorId, recurringScheduleId: { in: seriesIds }, startsAt: { gte: lesson.startsAt }, status: 'SCHEDULED' }, include: { participants: true } }) : [lesson];
    if (lessons.some(l => l.participants.some(p => p.attendanceStatus !== 'PENDING'))) throw new SchedulingError(409, 'INVALID_STATE', 'Recorded attendance must be corrected before changing the lesson.');
    return { lesson, lessons };
  }
  return {
    async history(tutorId: string, lessonId: string) {
      uuid(lessonId);
      if (!await db.lessonSession.findFirst({ where: { id: lessonId, tutorId }, select: { id: true } })) throw new SchedulingError(404, 'NOT_FOUND', 'Lesson not found.');
      const events = await db.notificationOutbox.findMany({ where: { dedupeKey: { startsWith: 'schedule:' + tutorId + ':' }, OR: [
        { payload: { path: ['result', 'items'], array_contains: [{ id: lessonId }] } },
        { payload: { path: ['result', 'ids'], array_contains: [lessonId] } },
        { payload: { path: ['result', 'id'], equals: lessonId } },
        { payload: { path: ['history', 'originalLessonId'], equals: lessonId } },
      ] }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, eventType: true, createdAt: true, payload: true } });
      return { items: events.map(event => ({ id: event.id, eventType: event.eventType, createdAt: event.createdAt, ...(event.payload as Prisma.JsonObject) })) };
    },
    async preview(tutorId: string, classId: string, input: ScheduleInput) {
      const cls = await owned(db, tutorId, classId);
      const items = buildSchedule(input); items.forEach(future);
      if (cls.classType !== 'FLEXIBLE_PRIVATE') {
        const count = await db.lessonSession.count({ where: { classId, rosterMode: 'CLASS_ROSTER' } });
        if (cls.classType === 'WORKSHOP' && (items.length !== 1 || count)) invalid('Workshop must have exactly one event.');
        if (cls.classType === 'COURSE' && count + items.length !== cls.plannedSessionCount) invalid('Course must contain exactly its configured session count.');
      }
      return { items, conflicts: await conflicts(db, tutorId, items) };
    },
    async create(tutorId: string, classId: string, input: ScheduleInput & { requestId: string }) {
      return mutate(tutorId, input.requestId, 'LESSONS_CREATED', { classId, ...input }, async tx => {
        const cls = await owned(tx, tutorId, classId);
        const intervals = buildSchedule(input); intervals.forEach(future);
        if (cls.classType === 'FLEXIBLE_PRIVATE') {
          await noConflicts(tx, tutorId, intervals);
          const items = await tx.tutorAvailabilitySlot.createManyAndReturn({ data: intervals.map(interval => ({ tutorId, startsAt: interval.startsAt, endsAt: interval.endsAt })) });
          items.sort((a, b) => +a.startsAt - +b.startsAt);
          return { result: { items, kind: 'availability' }, enrollmentIds: [] };
        }
        const existingCount = await tx.lessonSession.count({ where: { classId, rosterMode: 'CLASS_ROSTER' } });
        if (cls.classType === 'WORKSHOP' && (intervals.length !== 1 || existingCount)) invalid('Workshop must have exactly one event.');
        if (cls.classType === 'COURSE' && existingCount + intervals.length !== cls.plannedSessionCount) invalid('Course must contain exactly its configured session count.');
        await noConflicts(tx, tutorId, intervals);
        const series = new Map<number, string>();
        if (input.weekdays) {
          const schedules = input.weekdays.filter(day => intervals.some(i => i.weekday === day)).map(weekday => {
            const id = randomUUID(); series.set(weekday, id);
            return { id, classId, weekday, startTime: new Date(`1970-01-01T${input.start}:00Z`), endTime: new Date(`1970-01-01T${input.end}:00Z`), startsOn: parseDate(input.date), endsOn: input.until ? parseDate(input.until) : null, occurrenceCount: intervals.filter(i => i.weekday === weekday).length };
          });
          await tx.recurringSchedule.createMany({ data: schedules });
        }
        // Fetch the enrollment window once, then resolve each local roster in memory.
        // Remote database round trips must not grow with the number of occurrences.
        const firstDay = parseDate(localDay(intervals[0].startsAt));
        const lastDay = parseDate(localDay(intervals[intervals.length - 1].startsAt));
        const enrollments = await tx.enrollment.findMany({
          where: { classId, startsOn: { lte: lastDay }, OR: [{ endsOn: null }, { endsOn: { gte: firstDay } }] },
          select: { id: true, startsOn: true, endsOn: true },
        });
        const participants: Prisma.LessonParticipantCreateManyInput[] = [];
        const prices = await loadSchedulePrices(tx, cls.tuitionPolicy, classId, enrollments.map(row => row.id), firstDay, lastDay);
        const sessions = intervals.map(interval => {
          const id = randomUUID();
          const day = parseDate(localDay(interval.startsAt));
          for (const enrollment of enrollments) {
            if (enrollment.startsOn <= day && (!enrollment.endsOn || enrollment.endsOn >= day)) {
              participants.push({ lessonSessionId: id, enrollmentId: enrollment.id, unitRateSnapshot: snapshot(cls.tuitionPolicy, prices, day, enrollment.id) });
            }
          }
          const recurringScheduleId = series.get(interval.weekday);
          return { id, classId, tutorId, startsAt: interval.startsAt, endsAt: interval.endsAt, rosterMode: 'CLASS_ROSTER' as const, recurringScheduleId: recurringScheduleId ?? null, recurringOccurrenceAt: recurringScheduleId ? interval.startsAt : null };
        });
        const result = await tx.lessonSession.createManyAndReturn({ data: sessions });
        if (participants.length) await tx.lessonParticipant.createMany({ data: participants });
        result.sort((a, b) => +a.startsAt - +b.startsAt);
        const enrollmentIds = [...new Set(participants.map(participant => participant.enrollmentId))];
        return { result: { items: result }, enrollmentIds, body: scheduleNotice(cls.name, 'Lessons scheduled', intervals) };
      });
    },
    async list(tutorId: string, from: string, to: string) {
      const first = parseDate(from), last = parseDate(to);
      if (+last <= +first || +last - +first > 366 * 86400000) invalid('Choose a date range of at most 366 days.');
      const range = { startsAt: new Date(from + 'T00:00:00+07:00'), endsAt: new Date(to + 'T00:00:00+07:00') };
      const where = { tutorId, startsAt: { lt: range.endsAt }, endsAt: { gt: range.startsAt } };
      const [items, availability] = await Promise.all([
        db.lessonSession.findMany({ where, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], include: { class: { select: { name: true, classType: true, status: true } }, participants: { include: { enrollment: { select: { student: { select: { id: true, fullName: true, access: { where: { accessType: "SELF" }, take: 1, select: { user: { select: { avatarPath: true } } } } } } } }, makeUpFor: { select: { lessonSessionId: true, lessonSession: { select: { startsAt: true } } } } } } } }),
        db.tutorAvailabilitySlot.findMany({ where: { ...where, isOpen: true }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }] }),
      ]);
      // Creation events keep multi-weekday series and tutor-owned availability
      // associated with their class without altering the existing database schema.
      const sources = await db.notificationOutbox.findMany({ where: { eventType: 'LESSONS_CREATED', dedupeKey: { startsWith: `schedule:${tutorId}:` } }, select: { id: true, payload: true } });
      const series = new Map<string, string>();
      const slotClasses = new Map<string, string>();
      for (const source of sources) {
        const payload = source.payload as { classId?: string; result?: { kind?: string; items?: { id: string; recurringScheduleId?: string | null }[] } };
        for (const item of payload.result?.items ?? []) {
          if (item.recurringScheduleId) series.set(item.recurringScheduleId, source.id);
          if (payload.result?.kind === 'availability' && payload.classId) slotClasses.set(item.id, payload.classId);
        }
      }
      return {
        items: items.map(item => ({ ...item, seriesId: item.recurringScheduleId ? series.get(item.recurringScheduleId) ?? item.recurringScheduleId : null })),
        availability: availability.map(slot => ({ ...slot, classId: slotClasses.get(slot.id) ?? null })),
      };
    },
    async reschedule(tutorId: string, lessonId: string, input: Move) {
      return mutate(tutorId, input.requestId, 'LESSONS_RESCHEDULED', { lessonId, ...input }, async tx => {
        const interval = parseInterval(input); future(interval);
        const { lesson, lessons } = await selected(tx, tutorId, lessonId, input.scope);
        const shift = +interval.startsAt - +lesson.startsAt;
        const moved = lessons.map(l => ({ ...l, startsAt: new Date(+l.startsAt + shift), endsAt: new Date(+l.startsAt + shift + +interval.endsAt - +interval.startsAt) }));
        moved.forEach(future);
        await noConflicts(tx, tutorId, moved, lessons.map(l => l.id), lessons.flatMap(l => l.availabilitySlotId ? [l.availabilitySlotId] : []));
        const enrollmentIds = lessons.flatMap(l => l.participants.map(p => p.enrollmentId));
        const result = [];
        moved.sort((a, b) => shift >= 0 ? +b.startsAt - +a.startsAt : +a.startsAt - +b.startsAt);
        const fixed = moved.filter(item => item.rosterMode === 'CLASS_ROSTER');
        if (fixed.length) {
          const days = fixed.map(item => localDay(item.startsAt)).sort();
          const enrollments = await tx.enrollment.findMany({
            where: { classId: lesson.classId, startsOn: { lte: parseDate(days[days.length - 1]) }, OR: [{ endsOn: null }, { endsOn: { gte: parseDate(days[0]) } }] },
            select: { id: true, startsOn: true, endsOn: true },
          });
          const removedIds: string[] = [];
          const newParticipants: { lessonSessionId: string; enrollmentId: string; day: Date }[] = [];
          for (const item of fixed) {
            const day = parseDate(localDay(item.startsAt));
            const eligible = enrollments.filter(enrollment => enrollment.startsOn <= day && (!enrollment.endsOn || enrollment.endsOn >= day));
            const eligibleIds = new Set(eligible.map(enrollment => enrollment.id));
            const existingIds = new Set(item.participants.map(participant => participant.enrollmentId));
            enrollmentIds.push(...eligibleIds);
            removedIds.push(...item.participants.filter(participant => !eligibleIds.has(participant.enrollmentId)).map(participant => participant.id));
            for (const enrollment of eligible) {
              if (!existingIds.has(enrollment.id)) newParticipants.push({ lessonSessionId: item.id, enrollmentId: enrollment.id, day });
            }
          }
          const prices = await loadSchedulePrices(tx, lesson.class.tuitionPolicy, lesson.classId,
            [...new Set(newParticipants.map(row => row.enrollmentId))], parseDate(days[0]), parseDate(days[days.length - 1]));
          const additions = newParticipants.map(({ lessonSessionId, enrollmentId, day }) => ({
            lessonSessionId, enrollmentId, unitRateSnapshot: snapshot(lesson.class.tuitionPolicy, prices, day, enrollmentId),
          }));
          if (removedIds.length) {
            if (await tx.lessonParticipant.count({ where: { id: { in: removedIds }, OR: [{ billItems: { some: {} } }, { ledgerEntries: { some: {} } }, { makeUps: { some: {} } }] } })) throw new SchedulingError(409, 'RECORD_IN_USE', 'A roster change would remove participants with saved history. Correct those records first.');
            await tx.lessonParticipant.deleteMany({ where: { id: { in: removedIds } } });
          }
          if (additions.length) await tx.lessonParticipant.createMany({ data: additions, skipDuplicates: true });
        }
        for (const item of moved) {
          if (item.availabilitySlotId) await tx.tutorAvailabilitySlot.update({ where: { id: item.availabilitySlotId }, data: { startsAt: item.startsAt, endsAt: item.endsAt } });
          result.push(await tx.lessonSession.update({ where: { id: item.id }, data: { startsAt: item.startsAt, endsAt: item.endsAt } }));
        }
        return { result: { items: result }, enrollmentIds, history: { before: lessons, reason: input.reason }, body: scheduleNotice(lesson.class.name, 'Lessons rescheduled', moved) };
      });
    },
    async cancel(tutorId: string, lessonId: string, input: Change) {
      if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 2000) invalid('Cancellation reason is required (max 2000 characters).');
      return mutate(tutorId, input.requestId, 'LESSONS_CANCELLED', { lessonId, ...input }, async tx => {
        const { lesson, lessons } = await selected(tx, tutorId, lessonId, input.scope);
        await tx.lessonSession.updateMany({ where: { id: { in: lessons.map(l => l.id) } }, data: { status: 'CANCELLED', cancellationReason: input.reason!.trim() } });
        return { result: { ids: lessons.map(l => l.id), status: 'CANCELLED' }, enrollmentIds: lessons.flatMap(l => l.participants.map(p => p.enrollmentId)), history: lessons, body: scheduleNotice(lesson.class.name, 'Lessons cancelled', lessons) };
      });
    },
    async makeup(tutorId: string, lessonId: string, input: Makeup) {
      uuid(lessonId); uuid(input.participantId);
      if (input.fee !== 'included' && input.fee !== 'additional') invalid('Choose included or additional fee.');
      if (input.fee === 'additional' && (!Number.isSafeInteger(input.amount) || input.amount! <= 0)) invalid('Additional amount must be a positive integer.');
      return mutate(tutorId, input.requestId, 'MAKEUP_CREATED', { lessonId, ...input }, async tx => {
        const interval = parseInterval(input); future(interval);
        const original = await tx.lessonSession.findFirst({ where: { id: lessonId, tutorId }, include: { class: true, participants: true } });
        if (!original) throw new SchedulingError(404, 'NOT_FOUND', 'Lesson not found.');
        writable(original.class.status);
        if (!['FIXED_PRIVATE', 'FLEXIBLE_PRIVATE'].includes(original.class.classType)) invalid('Make-up is available only for Private classes.');
        if (input.fee === 'additional' && (!RATE_POLICIES.includes(original.class.tuitionPolicy) || original.class.tuitionPolicy === 'PER_SESSION')) throw new SchedulingError(409, 'INVALID_STATE', 'This tuition policy allows included make-ups only.');
        const absence = original.participants.find(p => p.id === input.participantId && p.attendanceStatus === 'ABSENT');
        if (!absence || original.status === 'CANCELLED' || original.endsAt > new Date() || localDay(interval.startsAt) <= localDay(original.startsAt)) invalid('Select a recorded absence and a later make-up date.');
        if (await tx.lessonParticipant.count({ where: { makeUpForParticipantId: absence.id, lessonSession: { status: { not: 'CANCELLED' } } } })) throw new SchedulingError(409, 'INVALID_STATE', 'This absence already has a make-up.');
        await noConflicts(tx, tutorId, [interval]);
        const result = await tx.lessonSession.create({ data: { classId: original.classId, tutorId, ...interval, rosterMode: 'SELECTED_PARTICIPANTS', participants: { create: { enrollmentId: absence.enrollmentId, makeUpForParticipantId: absence.id, billabilityOverride: input.fee === 'additional', unitRateSnapshot: RATE_POLICIES.includes(original.class.tuitionPolicy) ? (input.fee === 'additional' ? BigInt(input.amount!) : 0n) : null } } } });
        return { result, enrollmentIds: [absence.enrollmentId], history: { originalLessonId: lessonId, participantId: absence.id, fee: input.fee }, body: scheduleNotice(original.class.name, 'Make-up lesson scheduled', [interval]) };
      });
    },
  };
}
export const schedulingService = createSchedulingService();
