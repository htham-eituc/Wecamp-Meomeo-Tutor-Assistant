import { changeMembership, openMemberships, syncFutureRoster } from "./participation.js";
import { queueNotification } from "./notification-service.js";
import { ClassStatus, ClassType, type Prisma } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";
import { ClassError } from "./class-service.js";
import { activePriceOn, fixedFeeAtEnrollment, pricingDay, resolvePrice } from "./pricing-service.js";
import { isPublicCode } from "./public-code.js";

type Db = Prisma.TransactionClient;

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const classInclude = {
  tutor: { select: { fullName: true, avatarPath: true } },
  recurringSchedules: { where: { isActive: true }, orderBy: { weekday: "asc" } },
} satisfies Prisma.ClassInclude;

function withStudentPricing(userId: string, day: Date) {
  return {
    ...classInclude,
    pricingTerms: {
      where: {
        AND: [
          activePriceOn(day),
          { OR: [{ enrollmentId: null }, { enrollment: { cancelledAt: null, participationEndsAt: null, student: { access: { some: { userId } } } } }] },
        ],
      },
      select: { enrollmentId: true, effectiveFrom: true, effectiveTo: true, amount: true },
    },
  } satisfies Prisma.ClassInclude;
}

type ClassRow = Prisma.ClassGetPayload<{ include: ReturnType<typeof withStudentPricing> }>;

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function clock(time: Date): string {
  return time.toISOString().slice(11, 16);
}

export function summarizeSchedule(
  classType: ClassType,
  schedules: { weekday: number; startTime: Date; endTime: Date }[],
): string {
  if (classType === ClassType.FLEXIBLE_PRIVATE) return "Flexible · Book available slots";
  if (schedules.length === 0) return "No fixed weekly schedule";
  const first = schedules[0];
  const sameTime = schedules.every(
    (s) => clock(s.startTime) === clock(first.startTime) && clock(s.endTime) === clock(first.endTime),
  );
  const days = [...new Set(schedules.map((s) => WEEKDAYS[s.weekday - 1] ?? "?"))].join(" & ");
  return sameTime
    ? `${days} · ${clock(first.startTime)} – ${clock(first.endTime)}`
    : schedules.map((s) => `${WEEKDAYS[s.weekday - 1] ?? "?"} ${clock(s.startTime)}–${clock(s.endTime)}`).join(", ");
}

type MyEnrollment = { id: string; startsOn: Date; endsOn: Date | null } | null;

export function serializeStudentClass(cls: ClassRow, enrollmentCount: number, mine: MyEnrollment, day: Date) {
  const activeEnrollment = mine && mine.startsOn <= day && (!mine.endsOn || mine.endsOn >= day) ? mine : null;
  const amount = resolvePrice(cls.pricingTerms, day, activeEnrollment?.id);
  return {
    id: cls.id,
    name: cls.name,
    subject: cls.subject,
    description: cls.description,
    coverImagePath: cls.coverImagePath,
    classType: cls.classType,
    tuitionPolicy: cls.tuitionPolicy,
    tuitionAmount: amount === null ? null : Number(amount),
    capacity: cls.capacity,
    totalSessions: cls.plannedSessionCount,
    enrollmentCount,
    selfEnrollmentEnabled: cls.selfEnrollmentEnabled,
    // The code is only shown to people who already have it or are enrolled.
    publicCode: mine ? cls.publicCode : null,
    tutorName: cls.tutor.fullName,
    tutorId: cls.tutorId,
    tutorAvatarPath: cls.tutor.avatarPath,
    scheduleSummary: summarizeSchedule(cls.classType, cls.recurringSchedules),
    enrollment: mine
      ? { id: mine.id, startsOn: isoDate(mine.startsOn), endsOn: mine.endsOn ? isoDate(mine.endsOn) : null }
      : null,
  };
}

async function countActive(db: Db, classId: string): Promise<number> {
  return db.enrollment.count({ where: { classId, ...openMemberships(pricingDay()) } });
}

/**
 * Classes the student is enrolled in, plus open classes of the tutors they already study with.
 * Everyone else reaches a class through its public code.
 */
export async function listStudentClasses(userId: string) {
  const day = pricingDay();
  const classes = await prisma.class.findMany({
    where: {
      OR: [
        { enrollments: { some: { cancelledAt: null, participationEndsAt: null, student: { access: { some: { userId } } } } } },
        {
          tutor: { students: { some: { access: { some: { userId } } } } },
          status: ClassStatus.PUBLISHED,
          selfEnrollmentEnabled: true,
        },
      ],
    },
    include: {
      ...withStudentPricing(userId, day),
      enrollments: {
        where: { cancelledAt: null, participationEndsAt: null, student: { access: { some: { userId } } } },
        orderBy: [{ endsOn: { sort: "desc", nulls: "first" } }, { startsOn: "desc" }],
        select: { id: true, startsOn: true, endsOn: true },
      },
      _count: { select: { enrollments: { where: openMemberships(day) } } },
    },
    orderBy: { updatedAt: "desc" },
  });
  return classes.map(c => {
    const mine = c.enrollments.find(e => e.startsOn <= day && (!e.endsOn || e.endsOn >= day)) ?? c.enrollments[0];
    return serializeStudentClass(c, c._count.enrollments, mine ?? null, day);
  });
}

export async function findClassByPublicCode(userId: string, rawCode: string) {
  const code = rawCode.trim();
  if (!isPublicCode(code)) return null;
  const day = pricingDay();
  const cls = await prisma.class.findFirst({
    where: { publicCode: { equals: code, mode: "insensitive" }, status: ClassStatus.PUBLISHED, selfEnrollmentEnabled: true },
    include: withStudentPricing(userId, day),
  });
  if (!cls) return null;
  const enrollments = await prisma.enrollment.findMany({
    where: { classId: cls.id, cancelledAt: null, participationEndsAt: null, student: { access: { some: { userId } } } },
    orderBy: { startsOn: "desc" },
  });
  const mine = enrollments.find(e => e.startsOn <= day && (!e.endsOn || e.endsOn >= day)) ?? enrollments[0];
  return serializeStudentClass(cls, await countActive(prisma, cls.id), mine ?? null, day);
}

/**
 * Immediate enrollment. Serialised per tutor and student account, then per class, so two
 * requests cannot take the last place or create two profiles for the same account.
 */
export async function enrollInClass(userId: string, fullName: string, classId: string) {
  return changeMembership(prisma, async (tx) => {
    const target = await tx.class.findUnique({ where: { id: classId }, select: { tutorId: true } });
    if (!target) throw new ClassError(404, "NOT_FOUND", "Class not found.");

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${target.tutorId}:${userId}`}, 0))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${classId}, 1))`;

    const priceDay = pricingDay();
    const cls = await tx.class.findUnique({ where: { id: classId }, include: withStudentPricing(userId, priceDay) });
    if (!cls || cls.status !== ClassStatus.PUBLISHED) {
      throw new ClassError(404, "NOT_FOUND", "Class not found.");
    }
    if (!cls.selfEnrollmentEnabled) {
      throw new ClassError(403, "SELF_ENROLLMENT_CLOSED", "Self-enrollment is not open for this class.");
    }

    if (cls.classType === "WORKSHOP" && await tx.lessonSession.findFirst({
      where: { classId, tutorId: cls.tutorId, OR: [{ startsAt: { lte: new Date() } }, { status: { not: "SCHEDULED" } }] },
      select: { id: true },
    })) throw new ClassError(409, "WORKSHOP_CLOSED", "This workshop no longer accepts enrollment.");

    const day = priceDay;
    const access = await tx.studentAccess.findFirst({
      where: { userId, student: { tutorId: cls.tutorId } },
      select: { studentId: true, student: { select: { status: true } } },
    });
    if (access) {
      if (access.student.status !== "ACTIVE") throw new ClassError(409, "STUDENT_ARCHIVED", "Ask your tutor to restore your student profile first.");
      const duplicate = await tx.enrollment.findFirst({
        where: { classId, studentId: access.studentId, cancelledAt: null, OR: [{ endsOn: null }, { endsOn: { gte: day } }] },
      });
      if (duplicate) throw new ClassError(409, "ALREADY_ENROLLED", "You are already enrolled in this class.");
    }

    const taken = await countActive(tx, classId);
    if (cls.classType !== "FLEXIBLE_PRIVATE" && cls.capacity != null && taken >= cls.capacity) {
      throw new ClassError(409, "CLASS_FULL", "This class is full and cannot accept new enrollments.");
    }

    // Reuse the profile this account is linked to under the tutor; never match by name.
    let studentId = access?.studentId;
    if (!studentId) {
      const student = await tx.student.create({ data: { tutorId: cls.tutorId, fullName } });
      await tx.studentAccess.create({ data: { userId, studentId: student.id, accessType: "SELF" } });
      studentId = student.id;
    }

    const fixedFeeSnapshot = await fixedFeeAtEnrollment(tx, classId, cls.tuitionPolicy, day);
    const enrollment = await tx.enrollment.create({ data: { classId, studentId, startsOn: day, fixedFeeSnapshot } });
    await syncFutureRoster(tx, cls.tutorId, enrollment);
    await queueNotification(tx, "STUDENT_SELF_ENROLLED", `enrollment:self:${enrollment.id}`, [cls.tutorId], "New class enrollment", `${fullName} enrolled in ${cls.name}.`, `/tutor/students?studentId=${studentId}&classId=${cls.id}`);
    return serializeStudentClass(cls, taken + 1, enrollment, day);
  });
}
