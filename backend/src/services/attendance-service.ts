import { mayExpand, validMakeUps, eligibleParticipant, beforeCutoff, hasHistoricalNote, participates, participationSelect, writeConflict } from "./participation.js";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { localDay } from "./scheduling-plan.js";
import { fromDbDate, toDbDate } from "./enrollment-rules.js";
import { requirePrice, resolvePrice } from "./pricing-service.js";
import { ServiceError } from "./service-error.js";
import { billable, conflict, filters, needsRate, submission, supportsPrepaid, uuid } from "./attendance-rules.js";

type Tx = Prisma.TransactionClient;
const student = { id: true, fullName: true, status: true, tutorId: true } as const;
const enrollment = { id: true, classId: true, ...participationSelect, createdAt: true, student: { select: student } } as const;
export const include = {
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

function hasHistory(p: Participant, start: Date) {
  // Only the filtered relations above determine active financial and make-up claims.
  return p.attendanceStatus !== "PENDING" || hasHistoricalNote(p, start) || p.billabilityOverride !== null ||
    p.makeUpForParticipantId !== null || p._count.billItems > 0 || p._count.ledgerEntries > 0 || p._count.makeUps > 0;
}

export function roster(lesson: Lesson, now: Date, valid: Set<string>) {
  const cls = lesson.class;
  const rows: { member: Member; participant?: Participant }[] = [];
  const existing = new Set<string>();
  for (const p of lesson.participants) {
    if (p.lessonSessionId !== lesson.id || p.enrollmentId !== p.enrollment.id || p.enrollment.classId !== lesson.classId || p.enrollment.student.tutorId !== lesson.tutorId ||
        p.makeUps.some(m => m.lessonSession.tutorId !== lesson.tutorId) ||
        (p.makeUpFor && p.makeUpFor.lessonSession.tutorId !== lesson.tutorId) ||
        p.ledgerEntries.some(l => l.enrollmentId !== p.enrollmentId)) missing();
    existing.add(p.enrollmentId);
    // Current archival cannot establish whether a persisted student attended in the past.
    if (!beforeCutoff(p.enrollment, lesson.startsAt)) continue;
    if (lesson.startsAt > now && p.enrollment.student.status !== "ACTIVE") continue;
    if (eligibleParticipant(p.enrollment, lesson.startsAt, p, valid) ||
        (!p.makeUpForParticipantId && lesson.startsAt <= now && hasHistory(p, lesson.startsAt)))
      rows.push({ member: p.enrollment, participant: p });
  }
  if (mayExpand(lesson, now)) {
    for (const e of cls.enrollments) {
      if (e.student.tutorId === lesson.tutorId && e.classId === lesson.classId && !existing.has(e.id) &&
          e.student.status === "ACTIVE" && participates(e, lesson.startsAt) && e.createdAt < lesson.startsAt)
        rows.push({ member: e });
    }
  }
  return rows;
}

export async function archiveBlockers(tx: Tx, tutorId: string, studentId: string, now: Date) {
  const lessons = await tx.lessonSession.findMany({
    where: { tutorId, startsAt: { lte: now }, status: { not: "CANCELLED" },
      class: { tutorId, enrollments: { some: { studentId, cancelledAt: null } } } },
    include, orderBy: { startsAt: "asc" },
  });
  const valid = await validMakeUps(tx, lessons.flatMap(l => l.participants), now);
  return lessons.flatMap(lesson => {
    const rows = roster(lesson, now, valid).filter(r => r.member.student.id === studentId &&
      (!r.participant || eligibleParticipant(r.member, lesson.startsAt, r.participant, valid)));
    if (!rows.length) return [];
    const ongoing = lesson.status === "SCHEDULED" && now < lesson.endsAt;
    const pending = rows.filter(r => !r.participant || r.participant.attendanceStatus === "PENDING");
    if (!ongoing && !pending.length) return [];
    if (!ongoing && pending.some(({ member, participant: p }) => p?.billItems.length || p?.makeUps.length ||
        (needsRate(lesson.class.tuitionPolicy) && p?.unitRateSnapshot == null &&
          resolvePrice(lesson.class.pricingTerms, toDbDate(localDay(lesson.startsAt)), member.id) === null)))
      throw new ServiceError(409, "ATTENDANCE_BLOCKED", "Resolve locked attendance or missing pricing in " + lesson.class.name + " on " + localDay(lesson.startsAt) + " before archiving.");
    return [{ lessonId: lesson.id, className: lesson.class.name, startsAt: lesson.startsAt, endsAt: lesson.endsAt, ongoing }];
  });
}

function represent(lesson: Lesson, balances: Map<string, number>, now: Date, valid: Set<string>) {
  const { id, classId, startsAt, endsAt, status, rosterMode, updatedAt } = lesson;
  const { classType, tuitionPolicy, name, pricingTerms } = lesson.class;
  const delivered = status === "COMPLETED";
  const prepaid = supportsPrepaid(classType, tuitionPolicy);
  const day = toDbDate(localDay(startsAt));
  const rows = roster(lesson, now, valid).map(({ member, participant: p }) => {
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
      studentName: member.student.fullName, attendanceStatus, markLockReason, note: p?.note ?? null, noteUpdatedAt: p?.noteUpdatedAt ?? null,
      makeUpForParticipantId: p?.makeUpForParticipantId ?? null, originalLessonId: p?.makeUpFor?.lessonSessionId ?? null,
      activeMakeUp: linked ? { lessonId: linked.lessonSessionId, participantId: linked.id } : null,
      makeUpEligible: delivered && endsAt <= now && attendanceStatus === "ABSENT" && !linked && !p?.makeUpForParticipantId &&
        member.student.status === "ACTIVE" && !member.participationEndsAt && participates(member, startsAt) &&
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
    member.id, member.student.id, member.student.status, member.startsOn, member.endsOn, member.participationEndsAt, member.cancelledAt,
    p?.id, p?.updatedAt, p?.attendanceStatus, p?.note, p?.noteUpdatedAt, p?.billabilityOverride, p?.makeUpForParticipantId,
    p?.makeUps.map(m => m.id), p?.unitRateSnapshot?.toString(), rate?.toString(), consumption,
    p?.billItems.map(item => item.id).sort(), p?._count.billItems, p?._count.ledgerEntries, p?._count.makeUps,
  ]);
  const header = [id, classId, classType, tuitionPolicy, lesson.class.status, startsAt, endsAt,
    status, rosterMode, lesson.availabilitySlotId, updatedAt];
  const digest = (fields: unknown[]) => createHash("sha256").update(JSON.stringify([header, fields])).digest("hex");
  const revision = digest(state);
  // A second comparison token protects hidden state during feedback reconciliation.
  // Normalize only an empty participant becoming a priced pending row. The client
  // separately verifies IDs, note text, timestamps and every exposed DTO field.
  const attendanceGuard = digest(rows.map(({ member, p, consumption, rate }) => [
    member.id, member.student.id, member.student.status, member.startsOn, member.endsOn,
    member.participationEndsAt, member.cancelledAt, p?.attendanceStatus ?? "PENDING",
    p?.billabilityOverride, p?.makeUpForParticipantId, p?.makeUps.map(m => m.id) ?? [],
    rate?.toString(), consumption, p?.billItems.map(item => item.id).sort() ?? [],
    p?._count.billItems ?? 0, p?._count.ledgerEntries ?? 0, p?._count.makeUps ?? 0,
  ]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  const participants = rows.map(r => r.value);
  const marked = participants.filter(p => p.attendanceStatus !== "PENDING").length;
  return { lesson, rows, result: { id, classId, className: name, classType, tuitionPolicy, startsAt, endsAt,
    status, rosterMode, delivered, revision, attendanceGuard, participants, progress: { marked, total: participants.length } } };
}

async function read(tx: Tx, tutorId: string, where: Prisma.LessonSessionWhereInput, now: Date) {
  const lessons = await tx.lessonSession.findMany({
    where: { ...where, tutorId, class: { tutorId } }, include, orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  const valid = await validMakeUps(tx, lessons.flatMap(l => l.participants), now);
  const ids = lessons.filter(l => supportsPrepaid(l.class.classType, l.class.tuitionPolicy))
    .flatMap(l => roster(l, now, valid).map(r => r.member.id));
  const totals = ids.length ? await tx.prepaidSessionLedger.groupBy({
    by: ["enrollmentId"], where: { enrollmentId: { in: [...new Set(ids)] } }, _sum: { deltaSessions: true },
  }) : [];
  const balances = new Map(totals.map(t => [t.enrollmentId, t._sum.deltaSessions ?? 0]));
  return lessons.map(l => represent(l, balances, now, valid));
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
    // Legacy clients can seed an empty tutor note, never replace or publish
    // feedback. Student-visible edits require the dedicated revision-checked PUT.
    const note = value.note === null ? mark.note?.trim() || undefined : undefined;
    const changed = mark.attendanceStatus !== value.attendanceStatus;
    if (changed && mark.attendanceStatus === "PENDING" && (member.participationEndsAt || member.student.status === "ARCHIVED"))
      conflict("A closed enrollment cannot return to pending attendance.", "ARCHIVED_STUDENT");
    if (changed && value.markLockReason === "ARCHIVED_STUDENT")
      conflict("Cannot record a first attendance mark for an archived student.", "ARCHIVED_STUDENT");
    if (changed && value.markLockReason === "MAKEUP_CONFLICT") conflict("An active make-up depends on this absence.", "MAKEUP_CONFLICT");
    if ((changed || completing) && p?.billItems.length) conflict("Attendance is already billed.", "FINANCIAL_CONFLICT");
    const consume = (completing || (changed && result.delivered)) && mark.attendanceStatus === "PRESENT" &&
      !consumption && (value.prepaidRemaining ?? 0) > 0 && value.billabilityOverride !== false;
    const reverse = changed && consumption && mark.attendanceStatus !== "PRESENT";
    const update = !p || changed || note !== undefined;
    if ((!p || changed || completing) && needsRate(result.tuitionPolicy)) {
      requirePrice(rate);
    }
    return { p, member, mark, previous: value.attendanceStatus, note, consume, reverse, consumption, update, rate };
  });
  if (!completing && changes.every(c => !c.update)) return result;

  // Every save advances the parent even for participant-only changes. Serialize concurrent writes
  // on this lesson and let PostgreSQL SSI detect cross-lesson ledger read/write conflicts.
  await tx.lessonSession.update({ where: { id, tutorId }, data: {
    updatedAt: new Date(Math.max(+now, +lesson.updatedAt + 1)), ...(completing && { status: "COMPLETED" }),
  } });
  const events: Prisma.AttendanceAuditEventCreateManyInput[] = [];
  for (const { p, member, mark, previous, note, consume, reverse, consumption, update, rate } of changes) {
    let participantId = p?.id;
    const data = { attendanceStatus: mark.attendanceStatus, ...(note && { note }) };
    if (!p) {
      const created = await tx.lessonParticipant.create({ data: {
        ...data, lessonSessionId: id, enrollmentId: member.id, unitRateSnapshot: rate,
      } });
      participantId = created.id;
    } else if (update || (completing && p.unitRateSnapshot === null && rate !== null)) {
      await tx.lessonParticipant.update({ where: { id: p.id, lessonSessionId: id }, data: {
        ...data,
        ...((completing || mark.attendanceStatus !== p.attendanceStatus) && p.unitRateSnapshot === null && rate !== null && { unitRateSnapshot: rate }),
      } });
    }
    if (previous !== mark.attendanceStatus) {
      if (!participantId) conflict("Missing participant for attendance history.");
      events.push({
        lessonSessionId: id, lessonParticipantId: participantId, changedByUserId: tutorId,
        previousAttendanceStatus: previous, newAttendanceStatus: mark.attendanceStatus,
      });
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
  // Keep events local to this attempt. Any failed insert aborts marks, delivery and ledger writes.
  if (events.length) await tx.attendanceAuditEvent.createMany({ data: events });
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
          if (writeConflict(error) && attempt < 2) continue;
          if (writeConflict(error) || code === "P2002" || code === "P2025")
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
