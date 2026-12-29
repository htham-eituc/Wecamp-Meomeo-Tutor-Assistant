import { changeMembership, participates, syncFutureRoster } from "./participation.js";
import { queueNotification } from "./notification-service.js";
import { ClassStatus, ClassType, StudentStatus, type Prisma } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";
import {
  fromDbDate,
  rangesOverlap,
  toDbDate,
  validateDates,
  type DateRange,
} from "./enrollment-rules.js";
import { ServiceError, translateDbError } from "./service-error.js";
import { findOwnedStudent } from "./student-service.js";
import { fixedFeeAtEnrollment } from "./pricing-service.js";

type EnrollmentRow = Prisma.EnrollmentGetPayload<{ include: { class: { select: { name: true } } } }>;

export function serializeEnrollment(row: EnrollmentRow) {
  return {
    id: row.id,
    studentId: row.studentId,
    classId: row.classId,
    className: row.class.name,
    cancelledAt: row.cancelledAt, participationEndsAt: row.participationEndsAt,
    startsOn: fromDbDate(row.startsOn),
    endsOn: row.endsOn ? fromDbDate(row.endsOn) : null,
  };
}

const withClassName = { class: { select: { name: true } } } as const;

function range(row: { startsOn: Date; endsOn: Date | null }): DateRange {
  return { startsOn: fromDbDate(row.startsOn), endsOn: row.endsOn ? fromDbDate(row.endsOn) : null };
}

/** Classes a tutor can still enroll students in. */
export async function listClassOptions(tutorId: string) {
  const classes = await prisma.class.findMany({
    where: { tutorId, status: ClassStatus.PUBLISHED },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return classes;
}

export async function listEnrollments(tutorId: string, studentId: string) {
  await findOwnedStudent(tutorId, studentId);
  const rows = await prisma.enrollment.findMany({
    where: { studentId },
    include: withClassName,
    orderBy: { startsOn: "asc" },
  });
  return rows.map(serializeEnrollment);
}

function parseDates(body: Record<string, unknown>): DateRange {
  if ("participationEndsAt" in body || "cancelledAt" in body) throw new ServiceError(400, "VALIDATION_ERROR", "Lifecycle timestamps are server controlled.");
  const errors = validateDates({ startsOn: body.startsOn, endsOn: body.endsOn ?? null });
  if (Object.keys(errors).length > 0) throw new ServiceError(400, "VALIDATION_ERROR", "Invalid input.", errors);
  return { startsOn: body.startsOn as string, endsOn: (body.endsOn as string | null | undefined) ?? null };
}

// Only simultaneous seats count, even when different students use a place in succession.
function full(rows: DateRange[], dates: DateRange, capacity: number) {
  const overlaps = rows.filter(r => rangesOverlap(dates, r));
  return overlaps.some(r => {
    const day = r.startsOn > dates.startsOn ? r.startsOn : dates.startsOn;
    return overlaps.filter(o => o.startsOn <= day && (!o.endsOn || o.endsOn >= day)).length >= capacity;
  });
}

const OVERLAP = "This student is already enrolled in this class during these dates.";

export async function createEnrollment(tutorId: string, studentId: string, body: Record<string, unknown>) {
  const dates = parseDates(body);
  const classId = typeof body.classId === "string" ? body.classId : "";
  if (!classId) throw new ServiceError(400, "VALIDATION_ERROR", "Invalid input.", { classId: "Choose a class." });

  try {
    return await changeMembership(prisma, async (tx) => {
      // Same class lock as self-enrollment, so the last place can only be taken once.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${classId}, 1))`;

      const student = await tx.student.findFirst({ where: { id: studentId, tutorId } });
      if (!student) throw new ServiceError(404, "NOT_FOUND", "Student not found.");
      if (student.status !== StudentStatus.ACTIVE) {
        throw new ServiceError(409, "STUDENT_ARCHIVED", "An archived student cannot be enrolled.");
      }

      const cls = await tx.class.findFirst({ where: { id: classId, tutorId } });
      if (!cls) throw new ServiceError(404, "NOT_FOUND", "Class not found.");
      if (cls.status !== ClassStatus.PUBLISHED) {
        throw new ServiceError(409, "CLASS_NOT_OPEN", "Only a published class accepts new enrollments.");
      }

      const existing = await tx.enrollment.findMany({ where: { classId, cancelledAt: null } });
      if (existing.some((e) => e.studentId === studentId && rangesOverlap(dates, range(e)))) {
        throw new ServiceError(409, "ENROLLMENT_OVERLAP", OVERLAP, { classId: OVERLAP });
      }

      // A flexible private class has many students and no class-wide limit.
      if (cls.capacity != null && cls.classType !== ClassType.FLEXIBLE_PRIVATE) {
        if (full(existing.map(range), dates, cls.capacity)) {
          throw new ServiceError(409, "CLASS_FULL", "This class is full for these dates.", {
            classId: "This class is full for these dates.",
          });
        }
      }

      // Course and workshop fees are frozen at enrollment, from the class price in force on the start date.
      const fixedFeeSnapshot = await fixedFeeAtEnrollment(tx, classId, cls.tuitionPolicy, toDbDate(dates.startsOn));

      const created = await tx.enrollment.create({
        data: {
          classId,
          studentId,
          startsOn: toDbDate(dates.startsOn),
          endsOn: dates.endsOn ? toDbDate(dates.endsOn) : null,
          fixedFeeSnapshot,
        },
        include: withClassName,
      });
      await syncFutureRoster(tx, tutorId, created);
      const recipients = await tx.studentAccess.findMany({ where: { studentId, userId: { not: tutorId } }, select: { userId: true } });
      await queueNotification(tx, "TUTOR_ENROLLED_STUDENT", `enrollment:tutor:${created.id}`, recipients.map(r => r.userId), "Added to a class", `Your tutor enrolled you in ${cls.name}.`, `/student/classes?classId=${cls.id}`);
      return serializeEnrollment(created);
    });
  } catch (error) {
    return translateDbError(error);
  }
}

/** Changes dates only. Moving an enrollment to another class or student is not allowed. */
export async function updateEnrollment(tutorId: string, enrollmentId: string, body: Record<string, unknown>) {
  const dates = parseDates(body);
  try {
    return await changeMembership(prisma, async (tx) => {
      const current = await tx.enrollment.findFirst({
        where: { id: enrollmentId, student: { tutorId } },
        include: withClassName,
      });
      if (!current) throw new ServiceError(404, "NOT_FOUND", "Enrollment not found.");

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${current.classId}, 1))`;
      const student = await tx.student.findFirst({ where: { id: current.studentId, tutorId } });
      if (!student || student.status !== "ACTIVE" || current.cancelledAt || current.participationEndsAt)
        throw new ServiceError(409, "ENROLLMENT_CLOSED", "This enrollment is closed. Restore the profile and create a new enrollment.");
      const others = await tx.enrollment.findMany({
        where: { classId: current.classId, cancelledAt: null, id: { not: enrollmentId } },
      });
      if (others.some((e) => e.studentId === current.studentId && rangesOverlap(dates, range(e)))) {
        throw new ServiceError(409, "ENROLLMENT_OVERLAP", OVERLAP, { classId: OVERLAP });
      }

      const cls = await tx.class.findUniqueOrThrow({ where: { id: current.classId } });
      if (cls.capacity && cls.classType !== "FLEXIBLE_PRIVATE" && full(others.map(range), dates, cls.capacity))
        throw new ServiceError(409, "CLASS_FULL", "This class is full for these dates.");
      // A date correction must not remove already earned charges, marks or explicit bookings.
      const nextStart = toDbDate(dates.startsOn);
      const nextEnd = dates.endsOn ? toDbDate(dates.endsOn) : null;
      if (nextStart > current.startsOn || (nextEnd && (!current.endsOn || nextEnd < current.endsOn))) {
        const protectedRows = await tx.lessonParticipant.findMany({
          where: { enrollmentId, lessonSession: { status: { not: "CANCELLED" } }, OR: [
            { attendanceStatus: { not: "PENDING" } }, { billItems: { some: {} } }, { ledgerEntries: { some: {} } },
            { makeUps: { some: {} } }, { lessonSession: { rosterMode: "SELECTED_PARTICIPANTS" } },
          ] },
          select: { lessonSession: { select: { startsAt: true } } },
        });
        if (protectedRows.some(({ lessonSession: l }) => participates(current, l.startsAt) &&
            !participates({ startsOn: nextStart, endsOn: nextEnd }, l.startsAt)))
          throw new ServiceError(409, "RECORD_IN_USE", "These dates would exclude recorded attendance, a financial record or a reserved lesson.");
      }
      const updated = await tx.enrollment.update({
        where: { id: enrollmentId },
        data: { startsOn: nextStart, endsOn: nextEnd },
        include: withClassName,
      });
      await syncFutureRoster(tx, tutorId, updated);
      return serializeEnrollment(updated);
    });
  } catch (error) {
    return translateDbError(error);
  }
}
