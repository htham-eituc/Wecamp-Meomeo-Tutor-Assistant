import { prisma } from "../config/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { needsRate } from "./attendance-rules.js";
import { queueNotification } from "./notification-service.js";
import { participates, writeConflict } from "./participation.js";
import { pricingDay, resolvePrice } from "./pricing-service.js";
import { cancelSelected, scheduleSources } from "./scheduling-service.js";
import { ServiceError } from "./service-error.js";
import { localParts, mineWhere, parseClassId } from "./student-portal-service.js";

type Tx = Prisma.TransactionClient;
const conflict = () => new ServiceError(409, "BOOKING_CONFLICT",
  "This time is no longer available or the details changed. Please choose again.");

function requiredId(value: unknown) {
  const id = parseClassId(value);
  if (!id) throw new ServiceError(400, "VALIDATION_ERROR", "A valid ID is required.");
  return id.toLowerCase();
}

async function save<T>(db: typeof prisma, operation: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(operation, { isolationLevel: "Serializable", timeout: 30000 });
    } catch (error) {
      if ((error as { code?: string }).code === "P2004") throw conflict();
      if (!writeConflict(error) && (error as { code?: string }).code !== "P2002") throw error;
      if (attempt >= 2) throw conflict();
    }
  }
}

async function options(db: Tx, userId: string, classId?: string, slotId?: string) {
  const now = new Date();
  const memberships = await db.enrollment.findMany({
    where: { ...(classId && { classId }), cancelledAt: null,
      student: { access: { some: { userId } }, status: "ACTIVE" },
      class: { classType: "FLEXIBLE_PRIVATE", status: "PUBLISHED" } },
    include: { student: { select: { tutorId: true } }, class: { include: {
      tutor: { select: { fullName: true } }, pricingTerms: true,
    } } },
  });
  const active = memberships.filter(e => e.student.tutorId === e.class.tutorId && participates(e, now));
  const tutors = [...new Set(active.map(e => e.class.tutorId))];
  const sources = new Map<string, string>();
  const slots = tutors.length ? await db.tutorAvailabilitySlot.findMany({
    where: { tutorId: { in: tutors }, isOpen: true, session: null, startsAt: { gt: now },
      ...(slotId && { id: slotId }) }, orderBy: { startsAt: "asc" },
  }) : [];
  for (const tutorId of tutors) {
    const own = slots.filter(s => s.tutorId === tutorId);
    const { slotClasses } = await scheduleSources(db, tutorId, own);
    for (const slot of own) {
      const source = slotClasses.get(slot.id);
      if (source) sources.set(slot.id, source);
    }
  }
  return active.map(e => ({
    classId: e.classId, className: e.class.name, tutorName: e.class.tutor.fullName,
    tutorId: e.class.tutorId, enrollmentId: e.id, policy: e.class.tuitionPolicy,
    slots: slots.flatMap(slot => {
      if (sources.get(slot.id) !== e.classId || slot.tutorId !== e.class.tutorId || !participates(e, slot.startsAt)) return [];
      const rate = resolvePrice(e.class.pricingTerms, pricingDay(slot.startsAt), e.id);
      if (rate === null) return [];
      const { date, time } = localParts(slot.startsAt);
      return [{ id: slot.id, date, time, end: localParts(slot.endsAt).time,
        minutes: (+slot.endsAt - +slot.startsAt) / 60000, rate: Number(rate),
        startsAt: slot.startsAt, endsAt: slot.endsAt,
        revision: [e.id, +slot.startsAt, +slot.endsAt, e.class.tuitionPolicy, rate].join("/") }];
    }),
  }));
}

export function createStudentBookingService(db = prisma) {
  return {
    async list(userId: string) {
      const choices = await options(db, userId);
      return choices.map(({ classId, className, tutorName, policy, slots }) => ({
        classId, className, tutorName, policy,
        slots: slots.map(({ id, date, time, end, minutes, rate, revision }) =>
          ({ id, date, time, end, minutes, rate, revision })),
      }));
    },

    async book(userId: string, input: Record<string, unknown>) {
      const classId = requiredId(input?.classId);
      const slotId = requiredId(input?.slotId);
      return save(db, async tx => {
        const existing = await tx.lessonSession.findFirst({
          where: { availabilitySlotId: slotId, classId, status: "SCHEDULED",
            participants: { some: { enrollment: mineWhere(userId) } } }, select: { id: true },
        });
        if (existing) return existing;
        const choices = await options(tx, userId, classId, slotId);
        const choice = choices.find(c => c.slots.some(s => s.revision === input.revision));
        if (!choice) throw conflict();
        const { tutorId, enrollmentId, className } = choice;
        const { startsAt, endsAt, rate, date, time } = choice.slots[0];
        const overlap = await tx.lessonSession.findFirst({
          where: { status: { not: "CANCELLED" }, startsAt: { lt: endsAt }, endsAt: { gt: startsAt },
            OR: [{ tutorId }, { participants: { some: { enrollment: mineWhere(userId) } } }] },
          select: { id: true },
        });
        if (overlap || startsAt <= new Date()) throw conflict();
        // The database checks that the source is still open when inserting the lesson.
        const lesson = await tx.lessonSession.create({ data: {
          classId, tutorId, availabilitySlotId: slotId, startsAt, endsAt, rosterMode: "SELECTED_PARTICIPANTS",
          participants: { create: { enrollmentId, unitRateSnapshot: needsRate(choice.policy) ? BigInt(rate) : null } },
        }, select: { id: true } });
        await tx.tutorAvailabilitySlot.update({ where: { id: slotId }, data: { isOpen: false } });
        await queueNotification(tx, "PRIVATE_BOOKING", "booking:" + lesson.id, [tutorId],
          "Private lesson booked", className + " · " + date + " " + time,
          "/tutor/calendar?lessonId=" + lesson.id + "&calendarDate=" + date);
        return lesson;
      });
    },

    async cancel(userId: string, id: string) {
      const lessonId = requiredId(id);
      return save(db, async tx => {
        const lesson = await tx.lessonSession.findFirst({
          where: { id: lessonId, availabilitySlotId: { not: null }, class: { classType: "FLEXIBLE_PRIVATE" },
            participants: { some: { enrollment: mineWhere(userId) } } },
          include: { participants: true, class: true },
        });
        if (!lesson) throw new ServiceError(404, "NOT_FOUND", "Booking not found.");
        if (lesson.status === "CANCELLED") return { id: lessonId };
        if (lesson.status !== "SCHEDULED" || lesson.participants.length !== 1 ||
            lesson.participants[0].attendanceStatus !== "PENDING" || !canCancel(lesson.startsAt))
          throw new ServiceError(409, "CANCELLATION_CLOSED", "Cancel at least 2 hours before the lesson.");
        const { tutorId } = lesson;
        const { result, body } = await cancelSelected(tx, tutorId, { lesson, lessons: [lesson] }, "Cancelled by student");
        // The calendar uses this event to associate the replacement slot with its class.
        await tx.notificationOutbox.create({ data: {
          eventType: "LESSONS_CANCELLED", dedupeKey: "schedule:" + tutorId + ":student:" + lessonId,
          payload: { result, body, recipientIds: [tutorId], title: "Private booking cancelled",
            resourcePath: "/tutor/calendar?lessonId=" + lessonId + "&calendarDate=" + localParts(lesson.startsAt).date },
        } });
        return { id: lessonId };
      });
    },
  };
}

export const studentBookingService = createStudentBookingService();

export function canCancel(start: Date, now = new Date()) {
  return +start - +now >= 2 * 3600000;
}
