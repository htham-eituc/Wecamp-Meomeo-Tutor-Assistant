import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { localDay } from "./scheduling-plan.js";
import { fromDbDate, toDbDate } from "./enrollment-rules.js";
import { requirePrice, resolvePrice } from "./pricing-service.js";
import { ServiceError } from "./service-error.js";
import { billable, conflict, filters, needsRate, submission, supportsPrepaid, uuid } from "./attendance-rules.js";

type Tx = Prisma.TransactionClient;
const student = { id: true, fullName: true, status: true, tutorId: true } as const;
const enrollment = { id: true, classId: true, startsOn: true, endsOn: true, createdAt: true, student: { select: student } } as const;
const include = {
  class: { select: {
    tutorId: true, name: true, classType: true, tuitionPolicy: true, status: true,
    enrollments: { select: enrollment, orderBy: { id: "asc" } },
    pricingTerms: { select: { amount: true, enrollmentId: true, effectiveFrom: true, effectiveTo: true } },
  } },
  participants: { orderBy: { id: "asc" }, include: {
    enrollment: { select: enrollment },
    // Include even cancelled links, reversed credits and voided bills for retention.
    _count: { select: { makeUps: true, ledgerEntries: true, billItems: true } },
    makeUpFor: { select: { lessonSessionId: true, lessonSession: { select: { tutorId: true } } } },
    makeUps: { where: { lessonSession: { status: { not: "CANCELLED" } } },
      orderBy: { id: "asc" }, select: { id: true, lessonSessionId: true, lessonSession: { select: { tutorId: true } } } },
    ledgerEntries: { where: { reason: "LESSON_CONSUMPTION", reversals: { none: {} } }, select: { id: true, enrollmentId: true } },
    billItems: { where: { voidedAt: null }, select: { id: true } },
  } },
} satisfies Prisma.LessonSessionInclude;
type Lesson = Prisma.LessonSessionGetPayload<{ include: typeof include }>;
type Member = Lesson["class"]["enrollments"][number];
type Participant = Lesson["participants"][number];

function missing(): never {
  throw new ServiceError(404, "NOT_FOUND", "Lesson not found.");
}

function coversDay(member: Member, day: Date) {
  return member.startsOn <= day && (!member.endsOn || member.endsOn >= day);
}

function hasHistory(p: Participant) {
  // Only the filtered relations above determine active financial and make-up claims.
  return p.attendanceStatus !== "PENDING" || p.note !== null || p.billabilityOverride !== null ||
    p.makeUpForParticipantId !== null || p._count.billItems > 0 || p._count.ledgerEntries > 0 || p._count.makeUps > 0;
}

function mayExpand(lesson: Lesson, now: Date) {
  if (lesson.status !== "SCHEDULED") return false;
  if (lesson.startsAt > now) return true;
  // Do not backfill a started lesson after marks or financial activity.
  return !lesson.participants.some(p =>
    p.attendanceStatus !== "PENDING" || p._count.billItems > 0 || p._count.ledgerEntries > 0);
}

function roster(lesson: Lesson, now: Date) {
  const day = toDbDate(localDay(lesson.startsAt));
  const cls = lesson.class;
  const automatic = lesson.rosterMode === "CLASS_ROSTER" && cls.classType !== "FLEXIBLE_PRIVATE";
  const rows: { member: Member; participant?: Participant }[] = [];
  const existing = new Set<string>();
  for (const p of lesson.participants) {
    if (p.lessonSessionId !== lesson.id || p.enrollmentId !== p.enrollment.id || p.enrollment.classId !== lesson.classId || p.enrollment.student.tutorId !== lesson.tutorId ||
        p.makeUps.some(m => m.lessonSession.tutorId !== lesson.tutorId) ||
        (p.makeUpFor && p.makeUpFor.lessonSession.tutorId !== lesson.tutorId) ||
        p.ledgerEntries.some(l => l.enrollmentId !== p.enrollmentId)) missing();
    existing.add(p.enrollmentId);
    // Current archival cannot establish whether a persisted student attended in the past.
    if (!automatic || coversDay(p.enrollment, day) || hasHistory(p))
      rows.push({ member: p.enrollment, participant: p });
  }
  if (automatic && mayExpand(lesson, now)) {
    for (const e of cls.enrollments) {
      if (e.student.tutorId === lesson.tutorId && e.classId === lesson.classId && !existing.has(e.id) &&
          e.student.status === "ACTIVE" && coversDay(e, day) &&
          (cls.classType !== "WORKSHOP" || e.createdAt < lesson.startsAt))
        rows.push({ member: e });
    }
  }
  return rows;
}

function represent(lesson: Lesson, balances: Map<string, number>, now: Date) {
  const { id, classId, startsAt, endsAt, status, rosterMode, updatedAt } = lesson;
  const { classType, tuitionPolicy, name, pricingTerms } = lesson.class;
  const delivered = status === "COMPLETED";
  const prepaid = supportsPrepaid(classType, tuitionPolicy);
  const day = toDbDate(localDay(startsAt));
  const rows = roster(lesson, now).map(({ member, participant: p }) => {
    const attendanceStatus = p?.attendanceStatus ?? "PENDING";
    const override = p?.billabilityOverride ?? null;
    const consumption = p?.ledgerEntries[0]?.id;
    const linked = p?.makeUps[0];
    const rate = p?.unitRateSnapshot ?? (needsRate(tuitionPolicy) ? resolvePrice(pricingTerms, day, member.id) : null);
    // A participant-level lock applies in addition to whole-lesson restrictions.
    const markLockReason = attendanceStatus === "PENDING" && member.student.status === "ARCHIVED"
      ? "ARCHIVED_STUDENT" : linked ? "MAKEUP_CONFLICT" : p?.billItems.length ? "FINANCIAL_CONFLICT" : null;
    const value = {
      participantId: p?.id ?? null, enrollmentId: member.id, studentId: member.student.id,
      enrollmentStartsOn: fromDbDate(member.startsOn),
      enrollmentEndsOn: member.endsOn ? fromDbDate(member.endsOn) : null,
      confirmedBooking: classType === "FLEXIBLE_PRIVATE" && lesson.availabilitySlotId != null && !!p,
      includedMakeUp: !!p?.makeUpForParticipantId && override === false,
      studentName: member.student.fullName, attendanceStatus, markLockReason, note: p?.note ?? null,
      makeUpForParticipantId: p?.makeUpForParticipantId ?? null, originalLessonId: p?.makeUpFor?.lessonSessionId ?? null,
      activeMakeUp: linked ? { lessonId: linked.lessonSessionId, participantId: linked.id } : null,
      makeUpEligible: delivered && endsAt <= now && attendanceStatus === "ABSENT" && !linked &&
        ["FIXED_PRIVATE", "FLEXIBLE_PRIVATE"].includes(classType) && !["ARCHIVED", "COMPLETED"].includes(lesson.class.status),
      prepaidRemaining: prepaid ? balances.get(member.id) ?? 0 : null, prepaidCovered: !!consumption,
      billabilityOverride: override, billable: billable(tuitionPolicy, attendanceStatus, delivered, override, !!consumption),
      unitRateSnapshot: p?.unitRateSnapshot?.toString() ?? null,
      effectiveRate: rate?.toString() ?? null,
    };
    return { value, p, rate, consumption, member };
  });
  // Exclude wall-clock eligibility and credits purchased for other sessions from the revision.
  const state = rows.map(({ p, member, rate, consumption }) => [
    member.id, member.student.id, member.student.status, member.startsOn, member.endsOn,
    p?.id, p?.updatedAt, p?.attendanceStatus, p?.note, p?.billabilityOverride, p?.makeUpForParticipantId,
    p?.makeUps.map(m => m.id), p?.unitRateSnapshot?.toString(), rate?.toString(), consumption,
    p?.billItems.map(item => item.id).sort(), p?._count.billItems, p?._count.ledgerEntries, p?._count.makeUps,
  ]);
  const revision = createHash("sha256").update(JSON.stringify([id, classId, classType, tuitionPolicy,
    lesson.class.status, startsAt, endsAt, status, rosterMode, lesson.availabilitySlotId, updatedAt, state])).digest("hex");
  const participants = rows.map(r => r.value);
  const marked = participants.filter(p => p.attendanceStatus !== "PENDING").length;
  return { lesson, rows, result: { id, classId, className: name, classType, tuitionPolicy, startsAt, endsAt,
    status, rosterMode, delivered, revision, participants, progress: { marked, total: participants.length } } };
}

async function read(tx: Tx, tutorId: string, where: Prisma.LessonSessionWhereInput, now: Date) {
  const lessons = await tx.lessonSession.findMany({
    where: { ...where, tutorId, class: { tutorId } }, include, orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  const ids = lessons.filter(l => supportsPrepaid(l.class.classType, l.class.tuitionPolicy))
    .flatMap(l => roster(l, now).map(r => r.member.id));
  const totals = ids.length ? await tx.prepaidSessionLedger.groupBy({
    by: ["enrollmentId"], where: { enrollmentId: { in: [...new Set(ids)] } }, _sum: { deltaSessions: true },
  }) : [];
  const balances = new Map(totals.map(t => [t.enrollmentId, t._sum.deltaSessions ?? 0]));
  return lessons.map(l => represent(l, balances, now));
}

async function one(tx: Tx, tutorId: string, id: string, now: Date) {
  return (await read(tx, tutorId, { id }, now))[0] ?? missing();
}

async function write(tx: Tx, tutorId: string, id: string, input: ReturnType<typeof submission>, now: Date) {
  const { lesson, rows, result } = await one(tx, tutorId, id, now);
  if (result.revision !== input.revision) conflict("Reload attendance before saving.", "STALE_REVISION");
  if (lesson.status === "CANCELLED") conflict("Cancelled lessons cannot be marked.");
  if (lesson.startsAt > now) conflict("Attendance opens at lesson start.");
  if (!rows.length) conflict("No eligible participants.", "EMPTY_ROSTER");
  const completing = !result.delivered && input.delivered;
  const changes = rows.map(({ p, member, value, rate, consumption }) => {
    const mark = input.marks.get(p?.id ?? "new:" + member.id);
    if (!mark || input.marks.size !== rows.length)
      throw new ServiceError(400, "INVALID_ROSTER", "Submit the complete current roster.");
    const note = mark.note === undefined ? value.note : mark.note;
    const changed = mark.attendanceStatus !== value.attendanceStatus;
    if (changed && value.markLockReason === "ARCHIVED_STUDENT")
      conflict("Cannot record a first attendance mark for an archived student.", "ARCHIVED_STUDENT");
    if (changed && value.markLockReason === "MAKEUP_CONFLICT") conflict("An active make-up depends on this absence.", "MAKEUP_CONFLICT");
    if ((changed || completing) && p?.billItems.length) conflict("Attendance is already billed.", "FINANCIAL_CONFLICT");
    const consume = (completing || (changed && result.delivered)) && mark.attendanceStatus === "PRESENT" &&
      !consumption && (value.prepaidRemaining ?? 0) > 0 && value.billabilityOverride !== false;
    const reverse = changed && consumption && mark.attendanceStatus !== "PRESENT";
    const update = !p || changed || note !== value.note;
    if ((!p || changed || completing) && needsRate(result.tuitionPolicy)) {
      requirePrice(rate);
    }
    return { p, member, mark, note, consume, reverse, consumption, update, rate };
  });
  if (!completing && changes.every(c => !c.update)) return result;

  // Every save advances the parent even for participant-only changes. Serialize concurrent writes
  // on this lesson and let PostgreSQL SSI detect cross-lesson ledger read/write conflicts.
  await tx.lessonSession.update({ where: { id, tutorId }, data: {
    updatedAt: new Date(Math.max(+now, +lesson.updatedAt + 1)), ...(completing && { status: "COMPLETED" }),
  } });
  for (const { p, member, mark, note, consume, reverse, consumption, update, rate } of changes) {
    let participantId = p?.id;
    const data = { attendanceStatus: mark.attendanceStatus, note };
    if (!p) {
      const created = await tx.lessonParticipant.create({ data: {
        ...data, lessonSessionId: id, enrollmentId: member.id, unitRateSnapshot: rate,
      } });
      participantId = created.id;
    } else if (update || (completing && p.unitRateSnapshot === null && rate !== null)) {
      await tx.lessonParticipant.update({ where: { id: p.id, lessonSessionId: id }, data: {
        ...data, ...((completing || mark.attendanceStatus !== p.attendanceStatus) && p.unitRateSnapshot === null && rate !== null && { unitRateSnapshot: rate }),
      } });
    }
    if (consume || reverse) {
      if (!participantId) conflict("Missing participant for prepaid entry.");
      await tx.prepaidSessionLedger.create({ data: {
        enrollmentId: member.id, lessonParticipantId: participantId, createdByUserId: tutorId,
        deltaSessions: consume ? -1 : 1, reason: consume ? "LESSON_CONSUMPTION" : "REVERSAL",
        reversalOfId: consume ? null : consumption,
      } });
    }
  }
  return (await one(tx, tutorId, id, now)).result;
}

export function createAttendanceService(db: PrismaClient, clock = () => new Date()) {
  return {
    async list(tutorId: string, query: unknown) {
      const { where, studentId } = filters(query);
      const data = await db.$transaction(tx => read(tx, tutorId, where, clock()), { isolationLevel: "RepeatableRead" });
      return { items: data.map(d => d.result).filter(l => !studentId || l.participants.some(p => p.studentId === studentId)) };
    },
    async detail(tutorId: string, lessonId: string) {
      const id = uuid(lessonId);
      return db.$transaction(async tx => (await one(tx, tutorId, id, clock())).result, { isolationLevel: "RepeatableRead" });
    },
    async save(tutorId: string, lessonId: string, body: unknown) {
      const id = uuid(lessonId);
      const input = submission(body);
      for (let attempt = 0; ; attempt++) {
        try {
          return await db.$transaction(tx => write(tx, tutorId, id, input, clock()), { isolationLevel: "Serializable", maxWait: 10_000, timeout: 60_000 });
        } catch (error) {
          const code = (error as { code?: string })?.code;
          if (code === "P2034" && attempt < 2) continue;
          if (code === "P2034" || code === "P2002" || code === "P2025")
            conflict("Attendance changed. Reload and retry.", "STALE_REVISION");
          if (error instanceof Error && /Session rate snapshot does not match policy/i.test(error.message))
            conflict("The database rejected the session rate snapshot for this policy.", "DATABASE_RULE_CONFLICT");
          if (code === "P2004" || code === "P2003" || (error instanceof Error &&
              /Prepaid is restricted|Prepaid balance|Participant already covered/.test(error.message)))
            conflict("Database constraints prevent this attendance change.", "DATABASE_RULE_CONFLICT");
          throw error;
        }
      }
    },
  };
}
