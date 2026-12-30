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
import { attachEnrollmentToFutureLessons } from "./participant-backfill.js";

type EnrollmentRow = Prisma.EnrollmentGetPayload<{ include: { class: { select: { name: true } } } }>;

export function serializeEnrollment(row: EnrollmentRow) {
  return {
    id: row.id,
    studentId: row.studentId,
    classId: row.classId,
    className: row.class.name,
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
  const errors = validateDates({ startsOn: body.startsOn, endsOn: body.endsOn ?? null });
  if (Object.keys(errors).length > 0) throw new ServiceError(400, "VALIDATION_ERROR", "Invalid input.", errors);
  return { startsOn: body.startsOn as string, endsOn: (body.endsOn as string | null | undefined) ?? null };
}

const OVERLAP = "This student is already enrolled in this class during these dates.";

export async function createEnrollment(tutorId: string, studentId: string, body: Record<string, unknown>) {
  const dates = parseDates(body);
  const classId = typeof body.classId === "string" ? body.classId : "";
  if (!classId) throw new ServiceError(400, "VALIDATION_ERROR", "Invalid input.", { classId: "Choose a class." });

  try {
    return await prisma.$transaction(async (tx) => {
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

      const existing = await tx.enrollment.findMany({ where: { classId } });
      if (existing.some((e) => e.studentId === studentId && rangesOverlap(dates, range(e)))) {
        throw new ServiceError(409, "ENROLLMENT_OVERLAP", OVERLAP, { classId: OVERLAP });
      }

      // A flexible private class has many students and no class-wide limit.
      if (cls.capacity != null && cls.classType !== ClassType.FLEXIBLE_PRIVATE) {
        const taken = existing.filter((e) => rangesOverlap(dates, range(e))).length;
        if (taken >= cls.capacity) {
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

      // Lessons scheduled before this enrollment (including a class scheduled at creation)
      // keep the roster they were created with, so attach this student to future lessons now.
      await attachEnrollmentToFutureLessons(
        tx,
        cls,
        created.id,
        toDbDate(dates.startsOn),
        dates.endsOn ? toDbDate(dates.endsOn) : null,
      );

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
    return await prisma.$transaction(async (tx) => {
      const current = await tx.enrollment.findFirst({
        where: { id: enrollmentId, student: { tutorId } },
        include: withClassName,
      });
      if (!current) throw new ServiceError(404, "NOT_FOUND", "Enrollment not found.");

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${current.classId}, 1))`;
      const others = await tx.enrollment.findMany({
        where: { classId: current.classId, studentId: current.studentId, id: { not: enrollmentId } },
      });
      if (others.some((e) => rangesOverlap(dates, range(e)))) {
        throw new ServiceError(409, "ENROLLMENT_OVERLAP", OVERLAP, { classId: OVERLAP });
      }

      const updated = await tx.enrollment.update({
        where: { id: enrollmentId },
        data: { startsOn: toDbDate(dates.startsOn), endsOn: dates.endsOn ? toDbDate(dates.endsOn) : null },
        include: withClassName,
      });
      return serializeEnrollment(updated);
    });
  } catch (error) {
    return translateDbError(error);
  }
}
