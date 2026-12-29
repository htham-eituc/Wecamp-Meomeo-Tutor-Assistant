import type { Prisma } from "../generated/prisma/client.js";
import { archiveBlockers } from "./attendance-service.js";
import { validMakeUps, participates } from "./participation.js";
import { pricingDay } from "./pricing-service.js";
import { cancelUpcoming, scheduleNotice, SchedulingError } from "./scheduling-service.js";
import { ServiceError } from "./service-error.js";

export async function closeEnrollments(tx: Prisma.TransactionClient, tutorId: string, studentId: string, now: Date) {
  const blockers = await archiveBlockers(tx, tutorId, studentId, now);
  if (blockers.length) {
    const ongoing = blockers.some(b => b.ongoing);
    throw new ServiceError(409, ongoing ? "LESSON_IN_PROGRESS" : "ATTENDANCE_PENDING",
      ongoing ? "Wait until the lesson ends and complete attendance before archiving." :
        "Complete attendance before archiving this student.", undefined, blockers);
  }

  const day = pricingDay(now);
  const members = await tx.enrollment.findMany({
    where: { studentId, class: { tutorId }, cancelledAt: null, participationEndsAt: null,
      OR: [{ endsOn: null }, { endsOn: { gte: day } }, { class: { classType: { in: ["FIXED_PRIVATE", "FLEXIBLE_PRIVATE"] } } }] },
    orderBy: { id: "asc" },
  });
  const ids = members.map(m => m.id);
  if (!ids.length) return;
  const upcoming = await tx.lessonSession.findMany({
    where: { tutorId, status: "SCHEDULED", startsAt: { gt: now },
      classId: { in: members.map(m => m.classId) },
      class: { tutorId, classType: { in: ["FIXED_PRIVATE", "FLEXIBLE_PRIVATE"] } } },
    include: { class: true, participants: { include: {
      enrollment: true, billItems: { select: { id: true } }, ledgerEntries: { select: { id: true } },
      attendanceAuditEvents: { select: { id: true }, take: 1 }, makeUps: { select: { id: true }, take: 1 },
    } } },
  });
  const valid = await validMakeUps(tx, upcoming.flatMap(l => l.participants), now);
  for (const lesson of upcoming) {
    const participants = lesson.participants.filter(p =>
      lesson.rosterMode !== "CLASS_ROSTER" || participates(p.enrollment, lesson.startsAt));
    const automatic = lesson.rosterMode === "CLASS_ROSTER" && members.some(m =>
      m.classId === lesson.classId && participates(m, lesson.startsAt));
    if (!automatic && !participants.some(p => ids.includes(p.enrollmentId))) continue;
    const context = [{ lessonId: lesson.id, className: lesson.class.name, startsAt: lesson.startsAt,
      endsAt: lesson.endsAt, ongoing: false }];
    if (lesson.availabilitySlotId)
      throw new ServiceError(409, "BOOKING_CONFLICT", "Open Calendar and cancel this booking before archiving. Successful cancellation makes the time available again. Then retry archiving.", undefined, context);
    if (["ARCHIVED", "COMPLETED"].includes(lesson.class.status) ||
      participants.some(p => !ids.includes(p.enrollmentId)) || lesson.participants.some(p =>
      p.attendanceStatus !== "PENDING" || p.billItems.length ||
      p.ledgerEntries.length || p.attendanceAuditEvents.length || p.makeUps.length ||
      (p.makeUpForParticipantId && !valid.has(p.id))))
      throw new ServiceError(409, "PRIVATE_LESSON_CONFLICT", "Review the private lesson and its linked make-up or charges in Calendar. Resolve any active commitments before archiving.", undefined, context);
    const reason = "Student discontinued studies";
    try {
      await cancelUpcoming(tx, [lesson.id], reason);
    } catch (error) {
      if (error instanceof SchedulingError) throw new ServiceError(error.status, error.code, error.message);
      throw error;
    }
    const users = await tx.studentAccess.findMany({ where: { studentId }, select: { userId: true } });
    await tx.notificationOutbox.create({ data: {
      eventType: "LESSONS_CANCELLED", dedupeKey: "schedule:" + tutorId + ":archive:" + lesson.id,
      payload: { recipientIds: users.map(u => u.userId), title: "Schedule updated", resourcePath: "/student/schedule",
        body: scheduleNotice(lesson.class.name, "Lessons cancelled", [lesson]),
        result: { ids: [lesson.id], status: "CANCELLED" }, history: [{ id: lesson.id, status: lesson.status, reason }] },
    } });
  }
  await tx.enrollment.updateMany({ where: { id: { in: ids }, startsOn: { gt: day } }, data: { cancelledAt: now } });
  // Seal expired private entitlements without rewriting their natural end dates.
  await tx.enrollment.updateMany({ where: { id: { in: ids }, endsOn: { lt: day } }, data: { participationEndsAt: now } });
  await tx.enrollment.updateMany({ where: { id: { in: ids }, startsOn: { lte: day }, OR: [{ endsOn: null }, { endsOn: { gte: day } }] },
    data: { endsOn: day, participationEndsAt: now } });
}
