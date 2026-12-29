import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { pricingDay, requirePrice, resolvePrice } from "./pricing-service.js";
import { needsRate } from "./attendance-rules.js";
import { ServiceError, translateDbError } from "./service-error.js";

type Tx = Prisma.TransactionClient;
type Membership = {
  startsOn: Date;
  endsOn: Date | null;
  participationEndsAt?: Date | null;
  cancelledAt?: Date | null;
};

export const participationSelect = {
  startsOn: true, endsOn: true, participationEndsAt: true, cancelledAt: true,
} as const;

export function openMemberships(day: Date): Prisma.EnrollmentWhereInput {
  return { cancelledAt: null, participationEndsAt: null, OR: [{ endsOn: null }, { endsOn: { gte: day } }] };
}

export function beforeCutoff(member: Membership, start: Date) {
  return !member.cancelledAt && (!member.participationEndsAt || start < member.participationEndsAt);
}

// Outside enrollment dates, a preparation note alone is not evidence of attendance.
export function hasHistoricalNote(row: { note: string | null; noteUpdatedAt: Date | null }, start: Date) {
  return row.note !== null && row.noteUpdatedAt !== null && row.noteUpdatedAt >= start;
}

export function participates(member: Membership, start: Date) {
  const day = pricingDay(start);
  return beforeCutoff(member, start) && member.startsOn <= day && (!member.endsOn || day <= member.endsOn);
}

// A natural end date only bounds the original lesson. An archive cutoff
// bounds both. Matching enrollment IDs also establishes student identity.
export function allowsMakeUp(member: Membership, original: Date, start: Date) {
  return participates(member, original) && beforeCutoff(member, start) &&
    pricingDay(start) > pricingDay(original);
}

type Link = { id: string; makeUpForParticipantId: string | null };

// Batch only linked rows, using IDs already scoped by the caller. The extra
// projection is internal and never becomes part of a student's response.
export async function validMakeUps(tx: Pick<Tx, "lessonParticipant">, rows: Link[],
  now: Date, moved = new Map<string, Date>()) {
  const ids = rows.filter(p => p.makeUpForParticipantId).map(p => p.id);
  const valid = new Set<string>();
  if (!ids.length) return valid;
  const links = await tx.lessonParticipant.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, enrollmentId: true,
      enrollment: { select: { ...participationSelect, classId: true, student: { select: { tutorId: true, status: true } } } },
      lessonSession: { select: { classId: true, tutorId: true, startsAt: true, rosterMode: true, status: true,
        class: { select: { classType: true, tutorId: true } } } },
      makeUpFor: { select: {
        enrollmentId: true, attendanceStatus: true, makeUpForParticipantId: true,
        lessonSession: { select: { classId: true, tutorId: true, startsAt: true, endsAt: true, status: true } },
        makeUps: { where: { lessonSession: { status: { not: "CANCELLED" } } }, select: { id: true } },
      } },
    },
  });
  for (const { id, enrollmentId, enrollment, lessonSession: lesson, makeUpFor: source } of links) {
    if (!source || source.enrollmentId !== enrollmentId || source.attendanceStatus !== "ABSENT" ||
        source.makeUpForParticipantId || lesson.rosterMode !== "SELECTED_PARTICIPANTS") continue;
    const original = source.lessonSession;
    const start = moved.get(id) ?? lesson.startsAt;
    if (lesson.classId !== enrollment.classId || lesson.classId !== original.classId ||
        lesson.tutorId !== original.tutorId || lesson.tutorId !== enrollment.student.tutorId ||
        lesson.tutorId !== lesson.class.tutorId || !["FIXED_PRIVATE", "FLEXIBLE_PRIVATE"].includes(lesson.class.classType) ||
        original.status === "CANCELLED" || original.endsAt > now || original.endsAt > start ||
        !allowsMakeUp(enrollment, original.startsAt, start)) continue;
    // Cancelled occurrences remain readable even after another attempt is booked.
    if (lesson.status !== "CANCELLED" && (source.makeUps.length !== 1 || source.makeUps[0].id !== id ||
        (start > now && enrollment.student.status !== "ACTIVE"))) continue;
    valid.add(id);
  }
  return valid;
}

export function eligibleParticipant(member: Membership, start: Date, row: Link, valid: Set<string>) {
  return row.makeUpForParticipantId ? valid.has(row.id) : participates(member, start);
}

// Prisma may expose a commit-time serialization failure directly from adapter-pg.
export function writeConflict(error: unknown) {
  const failure = error as { code?: string; cause?: { originalCode?: string } };
  return failure?.code === "P2034" || failure?.cause?.originalCode === "40001" ||
    failure?.cause?.originalCode === "40P01";
}

// Scheduling and attendance also use Serializable. Retry the entire operation,
// including authorization, capacity, roster reads and transactional notifications.
export async function changeMembership<T>(db: PrismaClient, run: (tx: Tx) => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(run, { isolationLevel: "Serializable", timeout: 30000 });
    } catch (error) {
      if (!writeConflict(error) && (error as { code?: string })?.code !== "P2002")
        return translateDbError(error);
      if (attempt >= 2) throw new ServiceError(409, "ROSTER_CHANGED", "The roster changed. Refresh and try again.");
    }
  }
}

export async function syncFutureRoster(tx: Tx, tutorId: string,
  member: Membership & { id: string; classId: string }, now = new Date()) {
  const { classId, id } = member;
  const cls = await tx.class.findFirst({ where: { id: classId, tutorId },
    select: { classType: true, tuitionPolicy: true, status: true } });
  if (!cls) throw new ServiceError(404, "NOT_FOUND", "Class not found.");
  if (cls.classType === "FLEXIBLE_PRIVATE" || cls.status !== "PUBLISHED") return;
  const lessons = await tx.lessonSession.findMany({
    where: { classId, tutorId, status: "SCHEDULED", rosterMode: "CLASS_ROSTER",
      startsAt: { gt: now }, availabilitySlotId: null,
      participants: { none: { OR: [{ enrollmentId: id }, { makeUpForParticipantId: { not: null } }] } } },
    select: { id: true, startsAt: true },
  });
  const eligible = lessons.filter(l => participates(member, l.startsAt));
  if (!eligible.length) return;
  const rate = needsRate(cls.tuitionPolicy);
  const terms = rate ? await tx.pricingTerm.findMany({
    where: { classId, OR: [{ enrollmentId: null }, { enrollmentId: id }] },
    select: { enrollmentId: true, amount: true, effectiveFrom: true, effectiveTo: true },
  }) : [];
  await tx.lessonParticipant.createMany({ data: eligible.map(l => ({
    lessonSessionId: l.id, enrollmentId: id, attendanceStatus: "PENDING",
    unitRateSnapshot: rate ? requirePrice(resolvePrice(terms, pricingDay(l.startsAt), id)) : null,
  })), skipDuplicates: true });
}

export function mayExpand(lesson: {
  startsAt: Date; status: string; rosterMode: string; availabilitySlotId: string | null;
  class: { classType: string };
  participants: { attendanceStatus: string; makeUpForParticipantId: string | null;
    _count: { billItems: number; ledgerEntries: number } }[];
}, now: Date) {
  if (lesson.status !== "SCHEDULED" || lesson.rosterMode !== "CLASS_ROSTER" ||
      lesson.class.classType === "FLEXIBLE_PRIVATE" || lesson.availabilitySlotId ||
      lesson.participants.some(p => p.makeUpForParticipantId)) return false;
  if (lesson.startsAt > now) return true;
  // Do not backfill a started lesson after marks or financial activity.
  return !lesson.participants.some(p =>
    p.attendanceStatus !== "PENDING" || p._count.billItems > 0 || p._count.ledgerEntries > 0);
}

export function feedbackEligible(member: Membership & { student: { status: string } },
  start: Date, row: Link | undefined, valid: Set<string>, now: Date) {
  if (member.student.status !== "ACTIVE" && start > now) return false;
  return row ? eligibleParticipant(member, start, row, valid) : participates(member, start);
}
