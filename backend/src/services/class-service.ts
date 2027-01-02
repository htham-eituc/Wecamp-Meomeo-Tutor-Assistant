import { openMemberships } from "./participation.js";
import { ClassStatus, ClassType, TuitionPolicy, type Prisma } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";
import { ALLOWED_POLICIES } from "../constants/class-rules.js";
import { createPublicCode } from "./public-code.js";
import { nextPriceDay, pricingDay, resolvePrice } from "./pricing-service.js";
import { fromDbDate } from "./enrollment-rules.js";
import { tutorInviteState } from "./invitation-rules.js";

const defaultPriceTerms = (day: Date) => ({
  where: { enrollmentId: null, OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }] },
  orderBy: { effectiveFrom: "asc" as const },
  select: { id: true, enrollmentId: true, amount: true, effectiveFrom: true, effectiveTo: true },
});

const classPriceInfo = (day: Date) => ({
  pricingTerms: defaultPriceTerms(day),
  enrollments: { where: openMemberships(day), select: { id: true } },
  _count: { select: { enrollments: true, lessonSessions: true } },
});

function priceChangeDay(cls: {
  status: ClassStatus;
  tuitionPolicy: TuitionPolicy;
  _count?: { enrollments: number; lessonSessions?: number };
}, day: Date, pendingDay?: Date): Date {
  if (cls.status === ClassStatus.DRAFT && cls._count?.enrollments === 0 && cls._count.lessonSessions === 0) return day;
  return pendingDay ?? nextPriceDay(cls.tuitionPolicy, day);
}

export class ClassError extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: Record<string, string>) {
    super(message);
  }
}

export interface CreateClassInput {
  name: string;
  subject?: string | null;
  description?: string | null;
  coverImagePath?: string | null;
  classType: ClassType;
  tuitionPolicy: TuitionPolicy;
  tuitionAmount: number;
  capacity?: number | null;
  totalSessions?: number | null;
  selfEnrollmentEnabled?: boolean;
}

export interface UpdateClassInput {
  name?: string;
  subject?: string | null;
  description?: string | null;
  coverImagePath?: string | null;
  tuitionAmount?: number;
  replacePendingPriceId?: string;
  capacity?: number | null;
  selfEnrollmentEnabled?: boolean;
  status?: ClassStatus;
}

function validatePolicyForType(classType: ClassType, policy: TuitionPolicy): void {
  const allowed = ALLOWED_POLICIES[classType];
  if (!allowed.includes(policy)) {
    throw new ClassError(400, "VALIDATION_ERROR", `Policy "${policy}" is not allowed for class type "${classType}".`, {
      tuitionPolicy: `Allowed policies: ${allowed.join(", ")}`,
    });
  }
}

export function validateCoverImagePath(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") {
    throw new ClassError(400, "VALIDATION_ERROR", "Invalid input.", {
      coverImagePath: "Cover image path must be a string.",
    });
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 500 || trimmed.includes("..") || trimmed.startsWith("/") || trimmed.startsWith("\\")) {
    throw new ClassError(400, "VALIDATION_ERROR", "Invalid input.", {
      coverImagePath: "Invalid cover image path.",
    });
  }
  return trimmed;
}

function validateCreateInput(input: CreateClassInput): void {
  const fields: Record<string, string> = {};

  if (!input.name || !input.name.trim()) fields.name = "Name is required.";
  if (!Object.values(ClassType).includes(input.classType)) fields.classType = "Invalid class type.";
  if (!Object.values(TuitionPolicy).includes(input.tuitionPolicy)) fields.tuitionPolicy = "Invalid tuition policy.";
  if (!Number.isSafeInteger(input.tuitionAmount) || input.tuitionAmount <= 0) fields.tuitionAmount = "Enter a positive whole VND amount.";

  if (input.classType === ClassType.COURSE) {
    if (!input.totalSessions || input.totalSessions <= 0) fields.totalSessions = "Total sessions is required and must be greater than 0 for a Fixed Course.";
  }

  if (
    (input.classType === ClassType.FIXED_PRIVATE || input.classType === ClassType.FLEXIBLE_PRIVATE) &&
    input.capacity != null &&
    input.capacity !== 1
  ) {
    fields.capacity = "Private class capacity must be 1.";
  }

  if (Object.keys(fields).length > 0) {
    throw new ClassError(400, "VALIDATION_ERROR", "Invalid input.", fields);
  }

  validatePolicyForType(input.classType, input.tuitionPolicy);
}

export function resolveCapacity(classType: ClassType, capacity: number | null | undefined): number | null {
  if (classType === ClassType.FIXED_PRIVATE) return 1;
  if (classType === ClassType.FLEXIBLE_PRIVATE) return null;
  return capacity ?? null;
}

export async function createClass(tutorId: string, input: CreateClassInput, db: Pick<typeof prisma, "class"> = prisma) {
  validateCreateInput(input);
  const coverImagePath = validateCoverImagePath(input.coverImagePath);

  const day = pricingDay();
  return db.class.create({
    include: classPriceInfo(day),
    data: {
      tutorId,
      name: input.name.trim(),
      subject: input.subject?.trim() || null,
      description: input.description?.trim() || null,
      coverImagePath,
      classType: input.classType,
      tuitionPolicy: input.tuitionPolicy,
      pricingTerms: { create: { amount: BigInt(input.tuitionAmount), effectiveFrom: day, createdByUserId: tutorId } },
      capacity: resolveCapacity(input.classType, input.capacity),
      plannedSessionCount: input.classType === ClassType.COURSE ? input.totalSessions! : null,
      selfEnrollmentEnabled: input.selfEnrollmentEnabled ?? false,
      status: ClassStatus.DRAFT,
    },
  });
}

async function hasHistory(classId: string): Promise<boolean> {
  const [enrollmentCount, lessonCount] = await Promise.all([
    prisma.enrollment.count({ where: { classId } }),
    prisma.lessonSession.count({ where: { classId } }),
  ]);
  return enrollmentCount > 0 || lessonCount > 0;
}

export async function updateClass(tutorId: string, classId: string, input: UpdateClassInput, db: Pick<typeof prisma, "$transaction"> = prisma) {
  return db.$transaction(async tx => {
    return updateOwnedClass(tx, tutorId, classId, input);
  });
}

export async function updateOwnedClass(tx: Prisma.TransactionClient, tutorId: string, classId: string, input: UpdateClassInput) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${classId}, 1))`;
  if (input.tuitionAmount !== undefined) {
    // Serialize price changes with lesson writes after taking the shared class advisory lock.
    await tx.$executeRaw`SELECT id FROM public.classes WHERE id = ${classId}::uuid AND tutor_id = ${tutorId}::uuid FOR UPDATE`;
  }
  const day = pricingDay();
  const include = classPriceInfo(day);
  const existing = await tx.class.findFirst({ where: { id: classId, tutorId }, include });
  if (!existing) throw new ClassError(404, "NOT_FOUND", "Class not found.");
  // An archived class accepts one change only: being restored. Everything else
  // waits until it is back, so a stale form cannot quietly edit a closed class.
  if (existing.status === ClassStatus.ARCHIVED) {
    const onlyStatus = Object.keys(input).every(key => key === "status");
    if (!onlyStatus || input.status === undefined) {
      throw new ClassError(409, "INVALID_STATE", "Restore this class before editing it.");
    }
  }

  const fields: Record<string, string> = {};
  const data: Record<string, unknown> = {};

  if (input.name !== undefined) {
    if (!input.name.trim()) { fields.name = "Name is required."; }
    else { data.name = input.name.trim(); }
  }

  if (input.subject !== undefined) {
    data.subject = input.subject?.trim() || null;
  }

  if (input.description !== undefined) {
    data.description = input.description?.trim() || null;
  }

  if (input.coverImagePath !== undefined) {
    data.coverImagePath = validateCoverImagePath(input.coverImagePath);
  }

  if (input.selfEnrollmentEnabled !== undefined) {
    data.selfEnrollmentEnabled = input.selfEnrollmentEnabled;
  }

  if (input.tuitionAmount !== undefined && (!Number.isSafeInteger(input.tuitionAmount) || input.tuitionAmount <= 0)) {
    fields.tuitionAmount = "Enter a positive whole VND amount.";
  }

  if (input.capacity !== undefined) {
    if (existing.classType === ClassType.FLEXIBLE_PRIVATE) {
      if (input.capacity !== null && input.capacity !== 1) {
        fields.capacity = "Flexible Private has no class-wide capacity.";
      }
    } else if (existing.classType === ClassType.FIXED_PRIVATE) {
      if (input.capacity !== 1) {
        fields.capacity = "Private class capacity is always 1.";
      } else if (existing.capacity !== 1) {
        data.capacity = 1;
      }
    } else if (input.capacity != null) {
      const activeEnrollments = await tx.enrollment.count({
        where: { classId, ...openMemberships(pricingDay()) },
      });
      if (input.capacity < activeEnrollments) {
        fields.capacity = `Capacity cannot be less than current active enrollment count (${activeEnrollments}).`;
      } else {
        data.capacity = input.capacity;
      }
    } else {
      data.capacity = null;
    }
  }

  if (input.status !== undefined) {
    validateStatusTransition(existing.status, input.status, data);
  }

  if (Object.keys(fields).length > 0) {
    throw new ClassError(400, "VALIDATION_ERROR", "Invalid input.", fields);
  }

  if (input.tuitionAmount !== undefined) {
    const amount = BigInt(input.tuitionAmount);
    const current = resolvePrice(existing.pricingTerms, day);
    const pending = existing.pricingTerms.find(term => term.effectiveFrom > day);
    if (input.replacePendingPriceId !== undefined && pending?.id !== input.replacePendingPriceId) {
      throw new ClassError(409, "PRICE_CHANGED", "The scheduled price changed. Reopen the class and try again.");
    }
    if (amount !== pending?.amount && (amount !== current || input.replacePendingPriceId)) {
      if (pending && pending.id !== input.replacePendingPriceId) {
        throw new ClassError(409, "PRICE_ALREADY_SCHEDULED", "Confirm replacement of the scheduled price.");
      }
      const effectiveFrom = priceChangeDay(existing, day, pending?.effectiveFrom);
      if (pending) {
        await tx.pricingTerm.delete({ where: { id: pending.id } });
      }
      if (!pending || effectiveFrom < pending.effectiveFrom) {
        const previous = existing.pricingTerms.find(term => term.effectiveFrom <= day && (!term.effectiveTo || term.effectiveTo >= effectiveFrom));
        if (previous?.effectiveFrom.getTime() === effectiveFrom.getTime()) {
          // The amount is immutable. An unused draft can replace its same-day term.
          await tx.pricingTerm.delete({ where: { id: previous.id } });
        } else if (previous) {
          const effectiveTo = new Date(effectiveFrom);
          effectiveTo.setUTCDate(effectiveTo.getUTCDate() - 1);
          await tx.pricingTerm.update({ where: { id: previous.id }, data: { effectiveTo } });
        }
      }
      await tx.pricingTerm.create({ data: {
        classId, amount, effectiveFrom, effectiveTo: pending?.effectiveTo ?? null, createdByUserId: tutorId,
      } });
      data.updatedAt = new Date();
    }
  }

  if (Object.keys(data).length === 0 && input.tuitionAmount === undefined) {
    throw new ClassError(400, "VALIDATION_ERROR", "No changes provided.");
  }

  if (Object.keys(data).length === 0) return existing;
  return tx.class.update({ where: { id: classId }, data, include });
}

function validateStatusTransition(current: ClassStatus, target: ClassStatus, data: Record<string, unknown>): void {
  const allowed: Record<ClassStatus, ClassStatus[]> = {
    DRAFT: [ClassStatus.PUBLISHED],
    PUBLISHED: [ClassStatus.DRAFT, ClassStatus.ARCHIVED],
    COMPLETED: [ClassStatus.ARCHIVED],
    // Restoring returns the class as a draft, or straight back to published.
    ARCHIVED: [ClassStatus.DRAFT, ClassStatus.PUBLISHED],
  };

  if (!allowed[current].includes(target)) {
    throw new ClassError(409, "INVALID_STATE", `Cannot transition from ${current} to ${target}.`);
  }

  data.status = target;
  if (target === ClassStatus.PUBLISHED) data.publishedAt = new Date();
  if (target === ClassStatus.ARCHIVED) data.archivedAt = new Date();
  // Leaving the archive clears the stamp, so nothing still reads as archived.
  else data.archivedAt = null;
}

export async function archiveClass(tutorId: string, classId: string) {
  const include = classPriceInfo(pricingDay());
  const existing = await prisma.class.findFirst({ where: { id: classId, tutorId }, include });
  if (!existing) throw new ClassError(404, "NOT_FOUND", "Class not found.");
  if (existing.status === ClassStatus.ARCHIVED) return existing;

  if (existing.status !== ClassStatus.PUBLISHED && existing.status !== ClassStatus.COMPLETED) {
    throw new ClassError(409, "INVALID_STATE", `Cannot archive a class in ${existing.status} status. Publish it first or transition to a valid state.`);
  }

  return prisma.class.update({
    where: { id: classId },
    data: { status: ClassStatus.ARCHIVED, archivedAt: new Date() },
    include,
  });
}

/** Gives the class a new share code. A previous code stops working. */
export async function generatePublicCode(tutorId: string, classId: string) {
  const existing = await prisma.class.findFirst({ where: { id: classId, tutorId } });
  if (!existing) throw new ClassError(404, "NOT_FOUND", "Class not found.");
  if (existing.status !== ClassStatus.DRAFT && existing.status !== ClassStatus.PUBLISHED) {
    throw new ClassError(409, "INVALID_STATE", "Only a draft or published class can have a class code.");
  }

  // The column is unique. A clash is very unlikely, so a few tries are enough.
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.class.update({
        where: { id: classId },
        data: { publicCode: createPublicCode() },
        include: classPriceInfo(pricingDay()),
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002" || attempt >= 3) throw error;
    }
  }
}

export async function getClass(tutorId: string, classId: string) {
  const cls = await prisma.class.findFirst({ where: { id: classId, tutorId }, include: classPriceInfo(pricingDay()) });
  if (!cls) throw new ClassError(404, "NOT_FOUND", "Class not found.");
  return cls;
}

export async function listClasses(tutorId: string, status?: ClassStatus) {
  const day = pricingDay();
  return prisma.class.findMany({
    where: { tutorId, ...(status ? { status } : {}) },
    orderBy: [{ updatedAt: "desc" }],
    include: classPriceInfo(day),
  });
}

export async function listClassEnrollments(tutorId: string, classId: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(classId)) {
    throw new ClassError(400, "VALIDATION_ERROR", "Invalid class ID.");
  }
  const now = new Date();
  const day = pricingDay(now);
  const cls = await prisma.class.findFirst({
    where: { id: classId, tutorId },
    select: {
      id: true, name: true, classType: true, status: true, capacity: true,
      _count: { select: { lessonSessions: { where: { status: "SCHEDULED", endsAt: { gt: now } } } } },
      recurringSchedules: {
        where: { isActive: true }, orderBy: [{ weekday: "asc" }, { startTime: "asc" }],
        select: { weekday: true, startTime: true, endTime: true },
      },
      enrollments: {
        where: { student: { tutorId } },
        orderBy: [{ student: { fullName: "asc" } }, { startsOn: "desc" }, { id: "asc" }],
        select: { id: true, startsOn: true, endsOn: true, cancelledAt: true, participationEndsAt: true,
          student: { select: {
            id: true, fullName: true, phone: true, status: true,
            access: { where: { accessType: "SELF" }, take: 1, select: { user: { select: { avatarPath: true } } } },
            _count: { select: { access: true, enrollments: { where: { ...openMemberships(day), class: { tutorId } } } } },
            invitations: {
              where: { status: { notIn: ["REVOKED", "ACCEPTED"] } },
              orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1,
              select: { status: true, expiresAt: true },
            },
          } } },
      },
    },
  });
  if (!cls) throw new ClassError(404, "NOT_FOUND", "Class not found.");

  const { enrollments, recurringSchedules, _count, ...classInfo } = cls;
  const items = enrollments.map(({ startsOn, endsOn, cancelledAt, participationEndsAt, student, id }) => {
    let status = "active";
    if (cancelledAt) status = "cancelled";
    else if ((participationEndsAt && participationEndsAt <= now) || (endsOn && endsOn < day)) status = "ended";
    else if (startsOn > day) status = "upcoming";
    const linked = student._count.access > 0;
    return {
      id, startsOn: fromDbDate(startsOn), endsOn: endsOn ? fromDbDate(endsOn) : null,
      status, canEdit: student.status === "ACTIVE" && !cancelledAt && !participationEndsAt,
      student: {
        id: student.id, fullName: student.fullName, phone: student.phone, linked,
        avatarPath: student.access[0]?.user.avatarPath ?? null,
        inviteState: tutorInviteState(student.invitations, now),
        canInvite: student.status === "ACTIVE" && !linked && student._count.enrollments > 0,
      },
    };
  });
  const count = new Set(items.filter(row => row.status === "active").map(row => row.student.id)).size;
  return {
    class: { ...classInfo, capacity: resolveCapacity(cls.classType, cls.capacity), activeStudentCount: count,
      scheduledLessonCount: _count.lessonSessions },
    items,
    recurringSchedules: recurringSchedules.map(s => ({
      weekday: s.weekday, startTime: s.startTime.toISOString().slice(11, 16), endTime: s.endTime.toISOString().slice(11, 16),
    })),
  };
}

export async function canEditField(tutorId: string, classId: string, field: string): Promise<boolean> {
  const existing = await prisma.class.findFirst({ where: { id: classId, tutorId } });
  if (!existing) return false;

  if (["classType", "tuitionPolicy"].includes(field)) {
    return !(await hasHistory(classId));
  }

  return true;
}

export function serializeClass(cls: {
  id: string; tutorId: string; name: string; subject: string | null;
  description: string | null; classType: ClassType; tuitionPolicy: TuitionPolicy;
  pricingTerms: { id: string; enrollmentId: string | null; amount: bigint; effectiveFrom: Date; effectiveTo: Date | null }[];
  capacity: number | null; plannedSessionCount: number | null;
  selfEnrollmentEnabled: boolean; publicCode: string | null;
  coverImagePath: string | null;
  status: ClassStatus; publishedAt: Date | null; archivedAt: Date | null;
  createdAt: Date; updatedAt: Date;
  enrollments?: { id: string }[];
  _count?: { enrollments: number; lessonSessions?: number };
}) {
  const day = pricingDay();
  const amount = resolvePrice(cls.pricingTerms, day);
  const pending = cls.pricingTerms.find(term => term.effectiveFrom > day);
  return {
    id: cls.id,
    tutorId: cls.tutorId,
    name: cls.name,
    subject: cls.subject,
    description: cls.description,
    coverImagePath: cls.coverImagePath,
    classType: cls.classType,
    tuitionPolicy: cls.tuitionPolicy,
    tuitionAmount: amount === null ? null : Number(amount),
    pendingPrice: pending ? { id: pending.id, amount: Number(pending.amount), effectiveFrom: fromDbDate(pending.effectiveFrom) } : null,
    nextPriceEffectiveFrom: fromDbDate(priceChangeDay(cls, day, pending?.effectiveFrom)),
    capacity: cls.capacity,
    totalSessions: cls.plannedSessionCount,
    selfEnrollmentEnabled: cls.selfEnrollmentEnabled,
    publicCode: cls.publicCode,
    enrollmentCount: cls.enrollments?.length ?? cls._count?.enrollments ?? 0,
    status: cls.status,
    publishedAt: cls.publishedAt,
    archivedAt: cls.archivedAt,
    createdAt: cls.createdAt,
    updatedAt: cls.updatedAt,
  };
}
