import { validMakeUps, allowsMakeUp, eligibleParticipant, beforeCutoff, hasHistoricalNote, participates, participationSelect, writeConflict } from "./participation.js";
import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { Prisma } from '../generated/prisma/client.js';
import { resolvePrice } from './pricing-service.js';
import { buildSchedule, invalid, localDay, overlaps, parseDate, parseInterval, SchedulingError, type Interval, type ScheduleInput } from './scheduling-plan.js';
export { SchedulingError } from './scheduling-plan.js';
type Tx = Prisma.TransactionClient;
type Change = { scope?: 'one' | 'future'; reason?: string; requestId: string };
type Move = Change & { startsAt: string; endsAt: string };
export type ClassSchedule = ScheduleInput & Change & {
  availability?: boolean; lessonId?: string; originalStart?: string; originalEnd?: string;
};
type Makeup = Move & { participantId: string; fee: 'included' | 'additional'; amount?: number };
export async function cancelUpcoming(tx: Tx, ids: string[], reason: string) {
  const result = await tx.lessonSession.updateMany({
    where: { id: { in: ids }, status: "SCHEDULED", startsAt: { gt: new Date() } },
    data: { status: "CANCELLED", cancellationReason: reason },
  });
  if (result.count !== ids.length) throw new SchedulingError(409, "SCHEDULE_CONFLICT", "The lesson changed. Refresh and try again.");
}

export function scheduleNotice(className: string, change: string, lessons: Interval[]) {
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
  const access = await tx.studentAccess.findMany({ where: { student: { enrollments: { some: { cancelledAt: null, participationEndsAt: null, id: { in: enrollmentIds } } } } }, select: { userId: true } });
  return [...new Set(access.map(a => a.userId))];
}
export async function scheduleSources(db: Tx, tutorId: string, availability: { id: string }[], seriesIds: string[] = []) {
  // Creation events keep multi-weekday series and tutor-owned availability
  // associated with their class without altering the existing database schema.
  const series = new Map<string, string>();
  const slotClasses = new Map<string, string>();
  if (!seriesIds.length && !availability.length) return { series, slotClasses };

  // Keep the common weekly query small without building an unbounded OR for year views.
  const selectors = [...seriesIds.map(recurringScheduleId => ({ recurringScheduleId })),
    ...availability.map(({ id }) => ({ id }))];
  const sources = await db.notificationOutbox.findMany({
    where: {
      eventType: 'LESSONS_CREATED', dedupeKey: { startsWith: `schedule:${tutorId}:` },
      ...(selectors.length <= 32 ? {
        OR: selectors.map(item => ({ payload: { path: ['result', 'items'], array_contains: [item] } })),
      } : {}),
    },
    select: { id: true, payload: true },
  });
  for (const source of sources) {
    const payload = source.payload as { classId?: string; result?: { kind?: string; items?: { id: string; recurringScheduleId?: string | null }[] } };
    for (const item of payload.result?.items ?? []) {
      if (item.recurringScheduleId) series.set(item.recurringScheduleId, source.id);
      if (payload.result?.kind === 'availability' && payload.classId) slotClasses.set(item.id, payload.classId);
    }
  }
  const unresolved = new Set(availability.filter(slot => !slotClasses.has(slot.id)).map(slot => slot.id));
  if (unresolved.size) {
    const cancellations = await db.notificationOutbox.findMany({
      where: { eventType: 'LESSONS_CANCELLED', dedupeKey: { startsWith: `schedule:${tutorId}:` },
        OR: [...unresolved].map(id => ({ payload: { path: ['result', 'replacement', 'id'], equals: id } })) },
      select: { payload: true },
    });
    // The event binds the replacement ID to its predecessor. Only the
    // cancelled lesson can establish the class, never a coincident time.
    const links = new Map<string, string | null>();
    for (const event of cancellations) {
      const result = (event.payload as { result?: { ids?: string[]; replacement?: { id: string } } } | null)?.result;
      const slot = result?.replacement?.id;
      const old = result?.ids?.[0];
      if (slot && unresolved.has(slot) && Array.isArray(result?.ids) && result.ids.length === 1 &&
          typeof old === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(old))
        links.set(slot, links.has(slot) ? null : old);
    }
    const ids = [...links.values()].filter((id): id is string => !!id);
    if (ids.length) {
      const sources = await db.lessonSession.findMany({
        where: { id: { in: ids }, tutorId, status: "CANCELLED", availabilitySlotId: { not: null },
          class: { tutorId, classType: "FLEXIBLE_PRIVATE" } }, select: { id: true, classId: true },
      });
      const classes = new Map(sources.map(row => [row.id, row.classId]));
      for (const [slot, old] of links) {
        const classId = old && classes.get(old);
        if (classId) slotClasses.set(slot, classId);
      }
    }
  }
  return { series, slotClasses };
}

async function moveOpenSlot(tx: Tx, tutorId: string, classId: string, id: string, change: ClassSchedule) {
  uuid(id);
  const slot = await tx.tutorAvailabilitySlot.findFirst({ where: { tutorId, id, isOpen: true, startsAt: { gt: new Date() } } });
  if (!slot || slot.startsAt.toISOString() !== change.originalStart || slot.endsAt.toISOString() !== change.originalEnd ||
      (await scheduleSources(tx, tutorId, [slot])).slotClasses.get(id) !== classId) {
    throw new SchedulingError(409, 'SCHEDULE_CONFLICT', 'Slot changed. Reopen the class to refresh the schedule.');
  }
  const [{ startsAt, endsAt }] = buildSchedule(change);
  future({ startsAt, endsAt });
  await noConflicts(tx, tutorId, [{ startsAt, endsAt }], [], [id]);
  const updated = await tx.tutorAvailabilitySlot.update({ where: { id }, data: { startsAt, endsAt } });
  return { result: { items: [updated], kind: 'availability' }, enrollmentIds: [], history: { before: [slot] } };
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
export async function cancelSelected(tx: Tx, tutorId: string,
  { lesson, lessons }: Awaited<ReturnType<typeof selected>>, reason: string) {
  const { availabilitySlotId, classId, startsAt, endsAt } = lesson;
  if (!availabilitySlotId && lesson.participants.some(p => p.makeUpForParticipantId) &&
      await tx.lessonParticipant.findFirst({ where: { lessonSessionId: lesson.id, OR: [
        { billItems: { some: {} } }, { ledgerEntries: { some: {} } },
        { attendanceAuditEvents: { some: {} } }, { makeUps: { some: {} } },
      ] }, select: { id: true } }))
    throw new SchedulingError(409, "INVALID_STATE", "Review the linked attendance and financial history before cancelling this make-up.");
  if (availabilitySlotId) {
    // Keep the unique source link on the cancelled lesson. Never reopen
    // that row, even on a replay after the new time has been booked.
    const slots = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM tutor_availability_slots WHERE id = ${availabilitySlotId}::uuid
        AND tutor_id = ${tutorId}::uuid AND NOT is_open
        AND starts_at = ${startsAt} AND ends_at = ${endsAt} FOR UPDATE`;
    if (slots.length !== 1 || lesson.class.classType !== "FLEXIBLE_PRIVATE" || lessons.length !== 1)
      throw new SchedulingError(409, "SCHEDULE_CONFLICT", "The reserved slot changed. Refresh the calendar before cancelling.");
    const protectedRow = await tx.lessonParticipant.findFirst({
      where: { lessonSessionId: lesson.id, OR: [
        { makeUpForParticipantId: { not: null } }, { makeUps: { some: {} } },
        { billItems: { some: {} } }, { ledgerEntries: { some: {} } },
        { attendanceAuditEvents: { some: {} } },
      ] }, select: { id: true },
    });
    if (protectedRow) throw new SchedulingError(409, "INVALID_STATE", "This booking has attendance, financial or make-up history. Review it before cancelling.");
    await noConflicts(tx, tutorId, [lesson], [lesson.id]);
  }
  await cancelUpcoming(tx, lessons.map(l => l.id), reason);
  const replacement = availabilitySlotId ? await tx.tutorAvailabilitySlot.create({
    data: { tutorId, startsAt, endsAt }, select: { id: true },
  }) : null;
  return { result: { ids: lessons.map(l => l.id), status: 'CANCELLED',
    ...(replacement && { replacement: { id: replacement.id, classId } }) }, enrollmentIds: lessons.flatMap(l => l.participants.map(p => p.enrollmentId)), history: lessons, body: scheduleNotice(lesson.class.name, 'Lessons cancelled', lessons) };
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
  async function mutate(tutorId: string, requestId: string, action: string, input: unknown, operation: (tx: Tx) => Promise<{ result: unknown; enrollmentIds: string[]; history?: unknown; body?: string; classId?: string }>) {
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
          const { result, enrollmentIds, history, body, classId } = await operation(tx);
          const recipientIds = await recipients(tx, enrollmentIds);
          const event = await tx.notificationOutbox.create({ data: { eventType: action, dedupeKey, payload: json({ fingerprint, result, recipientIds, history, body, title: 'Schedule updated', resourcePath: '/student/schedule', ...(action === "LESSONS_CREATED" ? { classId: classId ?? (input as { classId: string }).classId } : {}) }) } });
          return { id: event.id, result: json(result) };
        }, { isolationLevel: 'Serializable', maxWait: 10_000, timeout: 60_000 });
        await deliver(saved.id); return saved.result;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if ((writeConflict(error) || code === 'P2002') && attempt < 2) continue;
        if (code === 'P2028') throw new SchedulingError(503, 'SCHEDULE_TIMEOUT', 'Saving the schedule timed out. Retry to confirm the same request.');
        if (writeConflict(error) || code === 'P2002' || code === 'P2004') throw new SchedulingError(409, 'SCHEDULE_CONFLICT', 'Schedule changed concurrently. Refresh and retry.');
        throw error;
      }
    }
  }
  async function createInTransaction(tx: Tx, tutorId: string, classId: string, input: ScheduleInput) {
    const cls = await owned(tx, tutorId, classId);
    const intervals = buildSchedule(input, cls.classType === 'FLEXIBLE_PRIVATE'); intervals.forEach(future);
    if (cls.classType === 'FLEXIBLE_PRIVATE') {
      const busy = await conflicts(tx, tutorId, intervals);
      if (busy.length) {
        const blocked = intervals.filter(slot => busy.some(existing => overlaps(slot, existing)));
        const rows = [input, ...(input.additionalSlots ?? [])];
        const messages = blocked.map(({ slotNumber, startsAt }) => {
          const { start, end } = rows[slotNumber! - 1];
          const date = localDay(startsAt).split('-').reverse().join('/');
          return `Slot ${slotNumber} (${date}, ${start} - ${end}) overlaps an existing lesson or open slot.`;
        });
        throw new SchedulingError(409, 'SCHEDULE_CONFLICT', messages.join('\n') || 'Tutor already has a lesson or open slot at this time.');
      }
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
      where: { classId, cancelledAt: null, student: { tutorId, status: 'ACTIVE' }, startsOn: { lte: lastDay }, OR: [{ endsOn: null }, { endsOn: { gte: firstDay } }] },
      select: { id: true, ...participationSelect },
    });
    const participants: Prisma.LessonParticipantCreateManyInput[] = [];
    const prices = await loadSchedulePrices(tx, cls.tuitionPolicy, classId, enrollments.map(row => row.id), firstDay, lastDay);
    const sessions = intervals.map(interval => {
      const id = randomUUID();
      const day = parseDate(localDay(interval.startsAt));
      for (const enrollment of enrollments) {
        if (participates(enrollment, interval.startsAt)) {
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
  }
  async function rescheduleInTransaction(tx: Tx, tutorId: string, lessonId: string, input: Move, expected?: { classId: string; startsAt: string; endsAt: string }) {
    const interval = parseInterval(input); future(interval);
    const { lesson, lessons } = await selected(tx, tutorId, lessonId, input.scope);
    if (expected && (lesson.classId !== expected.classId || +lesson.startsAt !== Date.parse(expected.startsAt) || +lesson.endsAt !== Date.parse(expected.endsAt))) {
      throw new SchedulingError(409, 'SCHEDULE_CONFLICT', 'Lesson changed. Reopen the class to refresh the schedule.');
    }
    const shift = +interval.startsAt - +lesson.startsAt;
    const moved = lessons.map(l => ({ ...l, startsAt: new Date(+l.startsAt + shift), endsAt: new Date(+l.startsAt + shift + +interval.endsAt - +interval.startsAt) }));
    moved.forEach(future);
    const selectedRows = moved.filter(l => l.rosterMode === "SELECTED_PARTICIPANTS")
      .flatMap(l => l.participants.map(p => ({ ...p, start: l.startsAt })));
    if (selectedRows.length) {
      const valid = await validMakeUps(tx, selectedRows, new Date(), new Map(selectedRows.map(p => [p.id, p.start])));
      const members = await tx.enrollment.findMany({ where: { id: { in: selectedRows.map(p => p.enrollmentId) },
        classId: lesson.classId, student: { tutorId, status: "ACTIVE" } }, select: { id: true, ...participationSelect } });
      if (selectedRows.some(p => !members.some(m => m.id === p.enrollmentId && eligibleParticipant(m, p.start, p, valid))))
        invalid("The participant is not eligible at the proposed time.");
    }
    await noConflicts(tx, tutorId, moved, lessons.map(l => l.id), lessons.flatMap(l => l.availabilitySlotId ? [l.availabilitySlotId] : []));
    const enrollmentIds = lessons.flatMap(l => l.participants.map(p => p.enrollmentId));
    const result = [];
    moved.sort((a, b) => shift >= 0 ? +b.startsAt - +a.startsAt : +a.startsAt - +b.startsAt);
    const fixed = moved.filter(item => item.rosterMode === 'CLASS_ROSTER');
    if (fixed.length) {
      const days = fixed.map(item => localDay(item.startsAt)).sort();
      const enrollments = await tx.enrollment.findMany({
        where: { classId: lesson.classId, cancelledAt: null, student: { tutorId, status: 'ACTIVE' }, startsOn: { lte: parseDate(days[days.length - 1]) }, OR: [{ endsOn: null }, { endsOn: { gte: parseDate(days[0]) } }] },
        select: { id: true, ...participationSelect },
      });
      const removedIds: string[] = [];
      const newParticipants: { lessonSessionId: string; enrollmentId: string; day: Date }[] = [];
      for (const item of fixed) {
        const day = parseDate(localDay(item.startsAt));
        const eligible = enrollments.filter(enrollment => participates(enrollment, item.startsAt));
        const eligibleIds = new Set(eligible.map(enrollment => enrollment.id));
        const existingIds = new Set(item.participants.map(participant => participant.enrollmentId));
        enrollmentIds.push(...eligibleIds);
        removedIds.push(...item.participants.filter(p => !eligibleIds.has(p.enrollmentId)).map(p => p.id));
        for (const enrollment of eligible) {
          if (!existingIds.has(enrollment.id)) newParticipants.push({ lessonSessionId: item.id, enrollmentId: enrollment.id, day });
        }
      }
      const prices = await loadSchedulePrices(tx, lesson.class.tuitionPolicy, lesson.classId,
        [...new Set(newParticipants.map(row => row.enrollmentId))], parseDate(days[0]), parseDate(days[days.length - 1]));
      const additions = newParticipants.map(({ lessonSessionId, enrollmentId, day }) => ({
        lessonSessionId, enrollmentId, unitRateSnapshot: snapshot(lesson.class.tuitionPolicy, prices, day, enrollmentId),
      }));

      // Keep the original history guard, and retain even provisional rows for later date corrections.
      if (removedIds.length && await tx.lessonParticipant.count({ where: { id: { in: removedIds },
        OR: [{ billItems: { some: {} } }, { ledgerEntries: { some: {} } }, { makeUps: { some: {} } }] } }))
        throw new SchedulingError(409, 'RECORD_IN_USE', 'A roster change would remove participants with saved history. Correct those records first.');
      if (additions.length) await tx.lessonParticipant.createMany({ data: additions, skipDuplicates: true });
    }
    for (const item of moved) {
      if (item.availabilitySlotId) await tx.tutorAvailabilitySlot.update({ where: { id: item.availabilitySlotId }, data: { startsAt: item.startsAt, endsAt: item.endsAt } });
      result.push(await tx.lessonSession.update({ where: { id: item.id }, data: { startsAt: item.startsAt, endsAt: item.endsAt } }));
    }
    return { result: { items: result }, enrollmentIds, history: { before: lessons, reason: input.reason }, body: scheduleNotice(lesson.class.name, 'Lessons rescheduled', moved) };
  }
  return {
    async saveClassSchedule(tutorId: string, change: ClassSchedule, details: unknown, save: (tx: Tx) => Promise<{ id: string }>) {
      if (change.lessonId && (change.additionalSlots !== undefined || change.weekdays !== undefined || !change.originalStart || !change.originalEnd)) {
        invalid('Choose an existing lesson and its original time.');
      }
      const action = change.lessonId ? 'LESSONS_RESCHEDULED' : 'LESSONS_CREATED';
      const result = await mutate(tutorId, change.requestId, action, { details, change }, async tx => {
        const { id: classId } = await save(tx);
        if (change.lessonId && change.availability) {
          await owned(tx, tutorId, classId);
          const moved = await moveOpenSlot(tx, tutorId, classId, change.lessonId, change);
          return { ...moved, result: { ...moved.result, classId } };
        }
        const scheduled = change.lessonId
          ? await rescheduleInTransaction(tx, tutorId, change.lessonId, {
              startsAt: change.date + 'T' + change.start + ':00+07:00',
              endsAt: change.date + 'T' + change.end + ':00+07:00',
              scope: change.scope, requestId: change.requestId,
            }, { classId, startsAt: change.originalStart!, endsAt: change.originalEnd! })
          : await createInTransaction(tx, tutorId, classId, change);
        return { ...scheduled, classId, result: { ...scheduled.result, classId } };
      });
      return (result as { classId: string }).classId;
    },
    async upcoming(tutorId: string, classId: string) {
      const cls = await owned(db, tutorId, classId);
      const lessons = await db.lessonSession.findMany({
        where: { tutorId, classId, status: 'SCHEDULED', startsAt: { gt: new Date() },
          participants: { none: { makeUpForParticipantId: { not: null } } } },
        select: { id: true, startsAt: true, endsAt: true, recurringScheduleId: true },
        orderBy: { startsAt: 'asc' },
      });
      if (cls.classType !== 'FLEXIBLE_PRIVATE') return lessons;
      const slots = await db.tutorAvailabilitySlot.findMany({
        where: { tutorId, isOpen: true, startsAt: { gt: new Date() } },
        select: { id: true, startsAt: true, endsAt: true },
      });
      const { slotClasses } = await scheduleSources(db, tutorId, slots);
      const open = slots.filter(slot => slotClasses.get(slot.id) === classId)
        .map(slot => ({ ...slot, availability: true, recurringScheduleId: null }));
      return [...lessons, ...open].sort((a, b) => +a.startsAt - +b.startsAt);
    },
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
      const items = buildSchedule(input, cls.classType === 'FLEXIBLE_PRIVATE'); items.forEach(future);
      if (cls.classType !== 'FLEXIBLE_PRIVATE') {
        const count = await db.lessonSession.count({ where: { classId, rosterMode: 'CLASS_ROSTER' } });
        if (cls.classType === 'WORKSHOP' && (items.length !== 1 || count)) invalid('Workshop must have exactly one event.');
        if (cls.classType === 'COURSE' && count + items.length !== cls.plannedSessionCount) invalid('Course must contain exactly its configured session count.');
      }
      return { items, conflicts: await conflicts(db, tutorId, items) };
    },
    async create(tutorId: string, classId: string, input: ScheduleInput & { requestId: string }) {
      return mutate(tutorId, input.requestId, 'LESSONS_CREATED', { classId, ...input }, tx => createInTransaction(tx, tutorId, classId, input));
    },
    async list(tutorId: string, from: string, to: string) {
      const first = parseDate(from), last = parseDate(to);
      if (+last <= +first || +last - +first > 366 * 86400000) invalid('Choose a date range of at most 366 days.');
      const range = { startsAt: new Date(from + 'T00:00:00+07:00'), endsAt: new Date(to + 'T00:00:00+07:00') };
      const where = { tutorId, startsAt: { lt: range.endsAt }, endsAt: { gt: range.startsAt } };
      const [items, availability] = await Promise.all([
        db.lessonSession.findMany({ where, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], include: { class: { select: { name: true, classType: true, status: true } }, participants: { include: { enrollment: { select: { ...participationSelect, student: { select: { status: true, id: true, fullName: true, access: { where: { accessType: "SELF" }, take: 1, select: { user: { select: { avatarPath: true } } } } } } } }, makeUpFor: { select: { lessonSessionId: true, lessonSession: { select: { startsAt: true } } } } } } } }),
        db.tutorAvailabilitySlot.findMany({ where: { ...where, isOpen: true }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }] }),
      ]);
      const now = new Date();
      const seriesIds = [...new Set(items.flatMap(item => item.recurringScheduleId ? [item.recurringScheduleId] : []))];
      const [{ series, slotClasses }, valid] = await Promise.all([
        scheduleSources(db, tutorId, availability, seriesIds),
        validMakeUps(db, items.flatMap(item => item.participants), now),
      ]);
      return {
        items: items.map(item => ({ ...item, participants: item.participants.filter(p =>
          beforeCutoff(p.enrollment, item.startsAt) &&
          (item.startsAt <= now || p.enrollment.student.status === "ACTIVE") &&
          (eligibleParticipant(p.enrollment, item.startsAt, p, valid) ||
            (!p.makeUpForParticipantId && item.startsAt <= now && (p.attendanceStatus !== "PENDING" || hasHistoricalNote(p, item.startsAt)))))
          .map(p => ({ ...p, enrollment: { student: p.enrollment.student } })), seriesId: item.recurringScheduleId ? series.get(item.recurringScheduleId) ?? item.recurringScheduleId : null })),
        availability: availability.map(slot => ({ ...slot, classId: slotClasses.get(slot.id) ?? null })),
      };
    },
    async reschedule(tutorId: string, lessonId: string, input: Move) {
      return mutate(tutorId, input.requestId, 'LESSONS_RESCHEDULED', { lessonId, ...input }, tx => rescheduleInTransaction(tx, tutorId, lessonId, input));
    },
    async cancel(tutorId: string, lessonId: string, input: Change) {
      if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 2000) invalid('Cancellation reason is required (max 2000 characters).');
      return mutate(tutorId, input.requestId, 'LESSONS_CANCELLED', { lessonId, ...input }, async tx => {
        const { lesson, lessons } = await selected(tx, tutorId, lessonId, input.scope);
        return cancelSelected(tx, tutorId, { lesson, lessons }, input.reason!.trim());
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
        const member = await tx.enrollment.findFirst({ where: { id: absence.enrollmentId, classId: original.classId, student: { status: "ACTIVE", tutorId } } });
        if (!member || absence.makeUpForParticipantId || !allowsMakeUp(member, original.startsAt, interval.startsAt)) invalid("This enrollment is closed.");
        if (await tx.lessonParticipant.count({ where: { makeUpForParticipantId: absence.id, lessonSession: { status: { not: 'CANCELLED' } } } })) throw new SchedulingError(409, 'INVALID_STATE', 'This absence already has a make-up.');
        await noConflicts(tx, tutorId, [interval]);
        const result = await tx.lessonSession.create({ data: { classId: original.classId, tutorId, ...interval, rosterMode: 'SELECTED_PARTICIPANTS', participants: { create: { enrollmentId: absence.enrollmentId, makeUpForParticipantId: absence.id, billabilityOverride: input.fee === 'additional', unitRateSnapshot: RATE_POLICIES.includes(original.class.tuitionPolicy) ? (input.fee === 'additional' ? BigInt(input.amount!) : 0n) : null } } } });
        return { result, enrollmentIds: [absence.enrollmentId], history: { originalLessonId: lessonId, participantId: absence.id, fee: input.fee }, body: scheduleNotice(original.class.name, 'Make-up lesson scheduled', [interval]) };
      });
    },
  };
}
export const schedulingService = createSchedulingService();
