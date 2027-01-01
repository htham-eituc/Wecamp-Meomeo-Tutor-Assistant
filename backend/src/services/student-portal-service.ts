import { feedbackEligible, validMakeUps, beforeCutoff, hasHistoricalNote, participates, participationSelect } from "./participation.js";
import type { AttendanceStatus, BillItemType, ClassType, LessonStatus, PaymentMethod, Prisma } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";
import { ServiceError } from "./service-error.js";

/**
 * Read-only views for the student portal: lessons with attendance, and tuition bills.
 * Every query is scoped to enrollments of Student profiles the signed-in account is linked to,
 * so a student can never read another student's records, even by guessing ids.
 */

/** Lessons are scheduled in Vietnam time (see scheduling-service), so show them the same way. */
const LOCAL_OFFSET_MS = 7 * 3_600_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 400;

export function mineWhere(userId: string): Prisma.EnrollmentWhereInput {
  return { student: { access: { some: { userId } } } };
}

export function localParts(instant: Date): { date: string; time: string } {
  const local = new Date(instant.getTime() + LOCAL_OFFSET_MS).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function parseClassId(value: unknown): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new ServiceError(400, "VALIDATION_ERROR", "classId must be a valid id.");
  }
  return value;
}

/** Optional `from`/`to` (yyyy-mm-dd, `to` exclusive) in Vietnam time. */
export function parseRange(from: unknown, to: unknown): { gte?: Date; lt?: Date } {
  const parse = (value: unknown, name: string) => {
    if (value === undefined || value === "") return undefined;
    if (typeof value !== "string" || !DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
      throw new ServiceError(400, "VALIDATION_ERROR", `${name} must be a date in yyyy-mm-dd format.`);
    }
    return new Date(`${value}T00:00:00+07:00`);
  };
  const gte = parse(from, "from");
  const lt = parse(to, "to");
  if (gte && lt && (lt <= gte || lt.getTime() - gte.getTime() > MAX_RANGE_DAYS * 86_400_000)) {
    throw new ServiceError(400, "VALIDATION_ERROR", `Choose a date range of at most ${MAX_RANGE_DAYS} days.`);
  }
  return { ...(gte && { gte }), ...(lt && { lt }) };
}

const lessonInclude = {
  lessonSession: {
    select: {
      id: true, tutorId: true, availabilitySlotId: true,
      classId: true,
      startsAt: true,
      endsAt: true,
      status: true,
      topic: true,
      cancellationReason: true,
      class: { select: { tutorId: true, classType: true, name: true, tutor: { select: { fullName: true } } } },
    },
  },
  makeUpFor: { select: { lessonSession: { select: { startsAt: true } } } },
  enrollment: { select: { ...participationSelect, classId: true, student: { select: { tutorId: true, status: true, access: { where: { accessType: "SELF" }, select: { userId: true } } } } } },
  // Only charges and prepaid credits that still count.
  billItems: { where: { voidedAt: null }, select: { id: true } },
  ledgerEntries: { where: { reason: "LESSON_CONSUMPTION", reversals: { none: {} } }, select: { id: true } },
} satisfies Prisma.LessonParticipantInclude;

type PortalRow = Prisma.LessonParticipantGetPayload<{ include: typeof lessonInclude }>;

type ParticipantRow = Omit<PortalRow, "enrollment" | "lessonSession"> & {
  enrollment: Pick<PortalRow["enrollment"], keyof typeof participationSelect>;
  lessonSession: Omit<PortalRow["lessonSession"], "tutorId" | "class" | "availabilitySlotId"> & {
    availabilitySlotId?: string | null;
    class: Pick<PortalRow["lessonSession"]["class"], "name" | "tutor"> & { classType?: ClassType };
  };
};

/**
 * Lessons are generated ahead of time, so a student can still be on the roster of lessons outside
 * their enrollment dates (both inclusive, Vietnam days) after those dates change. Hide those, but
 * keep any the tutor recorded something for: attendance, a note, a charge or a make-up.
 */
export function isStudentLesson(
  row: Pick<
    ParticipantRow,
    "attendanceStatus" | "note" | "noteUpdatedAt" | "billabilityOverride" | "makeUpForParticipantId" | "billItems" | "ledgerEntries"
  > & {
    enrollment: { startsOn: Date; endsOn: Date | null };
    lessonSession: { startsAt: Date };
  },
): boolean {
  const start = row.lessonSession.startsAt;
  if (!beforeCutoff(row.enrollment, start)) return false;
  if (participates(row.enrollment, start)) return true;
  if (start > new Date()) return false;
  return (
    row.attendanceStatus !== "PENDING" ||
    hasHistoricalNote(row, start) ||
    row.billabilityOverride !== null ||
    row.makeUpForParticipantId !== null ||
    row.billItems.length > 0 ||
    row.ledgerEntries.length > 0
  );
}

export type StudentLessonView = {
  id: string;
  participantId: string;
  classId: string;
  className: string;
  classType?: ClassType;
  tutorName: string;
  date: string;
  start: string;
  end: string;
  cancelBy?: string;
  lessonStatus: LessonStatus;
  attendance: AttendanceStatus;
  /** The date of the missed lesson this one makes up for, if any. */
  makeUpFor: string | null;
  topic: string | null;
  cancellationReason: string | null;
  tutorNote: string | null;
};

export function toLessonView(row: ParticipantRow): StudentLessonView {
  const lesson = row.lessonSession;
  const start = localParts(lesson.startsAt);
  return {
    id: lesson.id,
    participantId: row.id,
    classId: lesson.classId,
    className: lesson.class.name,
    classType: lesson.class.classType,
    tutorName: lesson.class.tutor.fullName,
    date: start.date,
    start: start.time,
    end: localParts(lesson.endsAt).time,
    ...(lesson.availabilitySlotId && lesson.status === "SCHEDULED" && {
      cancelBy: new Date(+lesson.startsAt - 2 * 3600000).toISOString(),
    }),
    lessonStatus: lesson.status,
    attendance: row.attendanceStatus,
    makeUpFor: row.makeUpFor ? localParts(row.makeUpFor.lessonSession.startsAt).date : null,
    topic: lesson.topic,
    cancellationReason: lesson.status === "CANCELLED" ? lesson.cancellationReason : null,
    tutorNote: row.noteUpdatedAt ? row.note : null,
  };
}

const billInclude = {
  enrollment: { select: { classId: true, class: { select: { name: true } } } },
  items: {
    where: { voidedAt: null },
    orderBy: [{ billingMonth: "asc" }, { createdAt: "asc" }],
    include: { lessonParticipant: { select: { lessonSession: { select: { startsAt: true } } } } },
  },
  adjustments: { orderBy: { createdAt: "asc" } },
  payment: true,
} satisfies Prisma.BillInclude;

type BillRow = Prisma.BillGetPayload<{ include: typeof billInclude }>;

export type BillPaymentStatus = "PAID" | "UNPAID";

export type StudentBillView = {
  id: string;
  classId: string;
  className: string;
  periodStartsOn: string;
  periodEndsOn: string;
  issuedAt: string;
  note: string | null;
  items: {
    id: string;
    type: BillItemType;
    description: string;
    /** Lesson date for session items, first day of the month for monthly items. */
    date: string | null;
    quantity: number;
    unitAmount: number;
    amount: number;
  }[];
  adjustments: { id: string; description: string; amount: number }[];
  payment: { amount: number; paidAt: string; method: PaymentMethod } | null;
  total: number;
  paid: number;
  remaining: number;
  status: BillPaymentStatus;
};

function itemTime(item: BillRow["items"][number]): number {
  return (item.lessonParticipant?.lessonSession.startsAt ?? item.billingMonth ?? item.createdAt).getTime();
}

/**
 * `totalAmount` already includes the adjustments, and a payment always covers the full bill
 * (docs/database-schema.md, enforced by database triggers).
 */
export function toBillView(bill: BillRow): StudentBillView {
  const total = Number(bill.totalAmount);
  const paid = bill.payment ? Number(bill.payment.amount) : 0;
  return {
    id: bill.id,
    classId: bill.enrollment.classId,
    className: bill.enrollment.class.name,
    periodStartsOn: isoDate(bill.periodStartsOn),
    periodEndsOn: isoDate(bill.periodEndsOn),
    issuedAt: bill.issuedAt.toISOString(),
    note: bill.note,
    // Items of one bill are created together, so createdAt cannot order lessons: use their dates.
    items: [...bill.items].sort((a, b) => itemTime(a) - itemTime(b)).map((item) => {
      const lessonStart = item.lessonParticipant?.lessonSession.startsAt;
      return {
        id: item.id,
        type: item.itemType,
        description: item.description,
        date: lessonStart ? localParts(lessonStart).date : item.billingMonth ? isoDate(item.billingMonth) : null,
        quantity: Number(item.quantity),
        unitAmount: Number(item.unitAmount),
        amount: Number(item.amount),
      };
    }),
    adjustments: bill.adjustments.map((a) => ({ id: a.id, description: a.description, amount: Number(a.amountDelta) })),
    payment: bill.payment
      ? { amount: paid, paidAt: bill.payment.paidAt.toISOString(), method: bill.payment.method }
      : null,
    total,
    paid,
    remaining: bill.payment ? 0 : total,
    status: bill.payment ? "PAID" : "UNPAID",
  };
}

export function summarizeBills(bills: StudentBillView[]) {
  return bills.reduce(
    (sum, bill) => ({ total: sum.total + bill.total, paid: sum.paid + bill.paid, remaining: sum.remaining + bill.remaining }),
    { total: 0, paid: 0, remaining: 0 },
  );
}

export type Db = Pick<typeof prisma, "studentAccess" | "enrollment" | "lessonParticipant" | "bill" | "prepaidSessionLedger">;

export function createStudentPortalService(db: Db = prisma) {
  /** A class the student has no enrollment in looks the same as one that does not exist. */
  async function requireMyClass(userId: string, classId: string | undefined) {
    if (!classId) return;
    const found = await db.enrollment.count({ where: { classId, ...mineWhere(userId) } });
    if (!found) throw new ServiceError(404, "NOT_FOUND", "Class not found.");
  }

  return {
    /** Whether a tutor has linked this account to a student profile (by invitation or self-enrollment). */
    async linkStatus(userId: string) {
      const [profiles, enrollments] = await Promise.all([
        db.studentAccess.count({ where: { userId } }),
        db.enrollment.count({ where: { ...mineWhere(userId), cancelledAt: null, participationEndsAt: null } }),
      ]);
      return { linked: profiles > 0, enrollmentCount: enrollments };
    },

    async lessons(userId: string, query: { classId?: unknown; from?: unknown; to?: unknown }) {
      const classId = parseClassId(query.classId);
      const range = parseRange(query.from, query.to);
      await requireMyClass(userId, classId);
      const rows = await db.lessonParticipant.findMany({
        where: {
          enrollment: { ...mineWhere(userId), ...(classId && { classId }) },
          ...(Object.keys(range).length > 0 && { lessonSession: { startsAt: range } }),
        },
        include: lessonInclude,
        orderBy: [{ lessonSession: { startsAt: "asc" } }, { id: "asc" }],
      });
      const now = new Date();
      const valid = await validMakeUps(db, rows, now);
      return { items: rows.filter(row => row.makeUpForParticipantId ? valid.has(row.id) : isStudentLesson(row)).map(row => {
        const { enrollment: e, lessonSession: l } = row;
        const own = row.noteUpdatedAt && e.student.access.some(a => a.userId === userId) && e.classId === l.classId &&
          e.student.tutorId === l.tutorId && l.class.tutorId === l.tutorId &&
          feedbackEligible(e, l.startsAt, row, valid, now);
        return toLessonView(own ? row : { ...row, note: null });
      }) };
    },

    async bills(userId: string, query: { classId?: unknown }) {
      const classId = parseClassId(query.classId);
      await requireMyClass(userId, classId);
      const enrollmentWhere = { ...mineWhere(userId), ...(classId && { classId }) };
      const [rows, ledger, enrollments] = await Promise.all([
        db.bill.findMany({
          where: { status: "ISSUED", enrollment: enrollmentWhere },
          include: billInclude,
          orderBy: [{ periodStartsOn: "desc" }, { issuedAt: "desc" }],
        }),
        db.prepaidSessionLedger.groupBy({
          by: ["enrollmentId"],
          where: { enrollment: enrollmentWhere },
          _sum: { deltaSessions: true },
        }),
        db.enrollment.findMany({ where: enrollmentWhere, select: { id: true, classId: true, class: { select: { name: true } } } }),
      ]);
      const items = rows.map(toBillView);
      // Prepaid packages only exist for enrollments with ledger entries.
      const prepaid = ledger.flatMap((entry) => {
        const enrollment = enrollments.find((e) => e.id === entry.enrollmentId);
        return enrollment
          ? [{ classId: enrollment.classId, className: enrollment.class.name, sessionsLeft: entry._sum.deltaSessions ?? 0 }]
          : [];
      });
      return { items, summary: summarizeBills(items), prepaid };
    },
  };
}

export type StudentPortalService = ReturnType<typeof createStudentPortalService>;
export const studentPortalService = createStudentPortalService();
