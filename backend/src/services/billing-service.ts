import { eligibleParticipant, validMakeUps, participationSelect, writeConflict } from "./participation.js";
import { createHash } from "node:crypto";
import { prisma } from "../config/prisma.js";
import { Prisma, type BillItemType } from "../generated/prisma/client.js";
import { billingId, billingInputError, billingListPeriod, billingMoney, billingPaymentInput, billingScope, billingText, sessionCharge, vietnamMidnight } from "./billing-rules.js";
import { activePriceOn, pricingDay, requirePrice, resolvePrice } from "./pricing-service.js";
import { ServiceError } from "./service-error.js";

type Tx = Prisma.TransactionClient;
type Input = Record<string, unknown>;
type ChargeSource = {
  itemType: BillItemType; lessonParticipantId: string | null; billingMonth: Date | null;
  description: string; quantity: number; unitAmount: bigint; amount: bigint;
  packageSessions?: number;
};

const notFound = () => new ServiceError(404, "NOT_FOUND", "Billing record not found.");
const conflict = (message: string) => new ServiceError(409, "BILLING_CONFLICT", message);
const packageEnrollment = (day: Date, tutorId: string) => ({
  cancelledAt: null, participationEndsAt: null,
  OR: [{ endsOn: null }, { endsOn: { gte: day } }],
  class: { status: "PUBLISHED", tutorId }, student: { status: { not: "ARCHIVED" } },
} satisfies Prisma.EnrollmentWhereInput);
const unpaidPackage = {
  itemType: "PREPAID_PACKAGE", voidedAt: null, bill: { status: "ISSUED", payment: { is: null } },
} satisfies Prisma.BillItemWhereInput;
type BillingPeriod = NonNullable<ReturnType<typeof billingScope>>;

function lessonsInPeriod(period: BillingPeriod) {
  return { startsAt: { gte: vietnamMidnight(period.start), lt: vietnamMidnight(period.next) } };
}

function makeUpEnrollments(rows: { id: string; enrollmentId: string; lessonSession: { status: string } }[], valid: Set<string>) {
  return new Set(rows.filter(row => valid.has(row.id) && row.lessonSession.status !== "CANCELLED").map(row => row.enrollmentId));
}

function outsideBillingPeriod(enrollment: { id: string; startsOn: Date; endsOn: Date | null }, period: BillingPeriod, makeUps: Set<string>) {
  if (enrollment.startsOn > period.end) return "BEFORE_ENROLLMENT";
  if (enrollment.endsOn && enrollment.endsOn < period.start && !makeUps.has(enrollment.id)) return "AFTER_ENROLLMENT";
  return null;
}

const billListInclude = {
  enrollment: { select: { studentId: true, classId: true, student: { select: { fullName: true } }, class: { select: { name: true } } } },
  payment: true,
} satisfies Prisma.BillInclude;
const billInclude = {
  ...billListInclude,
  items: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
  adjustments: true,
} satisfies Prisma.BillInclude;

function billView<T extends Prisma.BillGetPayload<{ include: typeof billListInclude }>>(bill: T) {
  return {
    ...bill,
    paymentStatus: bill.status === "VOID" ? "VOID" : bill.payment ? "PAID" : "UNPAID",
    balanceDue: bill.status === "VOID" || bill.payment ? 0n : bill.totalAmount,
  };
}

export function billingJson(value: unknown) {
  return JSON.stringify(value, (_key, member) => typeof member === "bigint" ? member.toString() : member);
}

async function preview(tx: Tx, tutorId: string, input: Input, now: Date) {
  const classId = billingId(input.classId);
  const studentId = input.studentId === undefined ? undefined : billingId(input.studentId);
  const enrollmentId = input.enrollmentId === undefined ? undefined : billingId(input.enrollmentId);
  const cls = await tx.class.findFirst({
    where: { id: classId, tutorId },
    select: { id: true, name: true, tuitionPolicy: true },
  });
  if (!cls) throw notFound();
  const policy = cls.tuitionPolicy;
  if (policy === "PREPAID_PACKAGE") {
    if (!enrollmentId || studentId) billingInputError("Choose one enrollment for the prepaid package.");
    const packageSessions = input.packageSessions;
    if (typeof packageSessions !== "number" || !Number.isInteger(packageSessions) || packageSessions < 1 || packageSessions > 2147483647) {
      return billingInputError("Enter a positive whole number of sessions.");
    }
    const day = pricingDay(now);
    const enrollment = await tx.enrollment.findFirst({
      where: { id: enrollmentId, classId, ...packageEnrollment(day, tutorId) },
      select: { id: true, student: { select: { id: true, fullName: true } } },
    });
    if (!enrollment) throw notFound();
    const unpaid = await tx.billItem.findFirst({
      where: { enrollmentId, ...unpaidPackage },
      select: { id: true },
    });
    if (unpaid) throw conflict("This enrollment already has an unpaid package bill. Record payment or void it first.");
    // Include the most recent claim even after payment or void, so replaying an old preview cannot sell a second package.
    const latest = await tx.billItem.findFirst({
      where: { enrollmentId, itemType: "PREPAID_PACKAGE" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true },
    });
    const terms = input.packageAmount === undefined
      ? await tx.pricingTerm.findMany({ where: { classId, ...activePriceOn(day),
        AND: [{ OR: [{ enrollmentId: null }, { enrollmentId }] }] } }) : [];
    const amount = input.packageAmount === undefined
      ? requirePrice(resolvePrice(terms, day, enrollmentId)) : billingMoney(input.packageAmount);
    if (amount <= 0n) return billingInputError("Enter a positive package amount.");
    const items: ChargeSource[] = [{ itemType: "PREPAID_PACKAGE", lessonParticipantId: null, billingMonth: null,
      description: `Prepaid package (${packageSessions} sessions)`, quantity: 1, packageSessions, unitAmount: amount, amount }];
    const result = { classId, policy, attendancePending: false, rows: [{
      enrollmentId: enrollment.id, student: enrollment.student, periodStartsOn: day, periodEndsOn: day,
      lessons: [], items, attendancePending: false, pendingLessons: [], existingMonthlyBillId: undefined,
      existingFixedFeeBillId: undefined, subtotal: amount,
    }] };
    return { ...result, revision: createHash("sha256").update(billingJson({ result, latest })).digest("hex") };
  }
  const scope = billingScope(policy, input);
  if (enrollmentId && scope) billingInputError("Select an enrollment only for a course or workshop fee.");
  const monthly = policy === "FIXED_MONTHLY";
  const fixedFee = !scope;
  const sessions = scope && !monthly ? scope : null;
  const enrollments = await tx.enrollment.findMany({
    where: {
      classId, studentId, id: enrollmentId, cancelledAt: null,
      ...(scope ? { startsOn: { lte: scope.end }, OR: [
        { endsOn: null }, { endsOn: { gte: scope.start } },
        ...(sessions ? [{ participants: { some: { makeUpForParticipantId: { not: null },
          lessonSession: { tutorId, classId, status: { not: "CANCELLED" as const },
            ...lessonsInPeriod(sessions) } } } }] : []),
      ] } : {}),
    },
    orderBy: { id: "asc" },
    select: {
      id: true, ...participationSelect, fixedFeeSnapshot: true,
      student: { select: { id: true, fullName: true } },
    },
  });
  if (enrollmentId && !enrollments.length) throw notFound();
  const ids = enrollments.map((enrollment) => enrollment.id);
  const participants = sessions && ids.length ? await tx.lessonParticipant.findMany({
    where: {
      enrollmentId: { in: ids },
      lessonSession: lessonsInPeriod(sessions),
    },
    orderBy: [{ lessonSession: { startsAt: "asc" } }, { id: "asc" }],
    include: { lessonSession: { select: { id: true, status: true, startsAt: true, endsAt: true, availabilitySlotId: true, topic: true } } },
  }) : [];
  const participantIds = participants.map(({ id }) => id);
  const claimed = await tx.billItem.findMany({
    where: {
      enrollmentId: { in: ids }, voidedAt: null,
      ...(sessions ? { itemType: "SESSION", lessonParticipantId: { in: participantIds } }
        : monthly ? { itemType: "MONTHLY", billingMonth: scope?.start }
        : { itemType: policy === "FIXED_COURSE_FEE" ? "COURSE" : "WORKSHOP" }),
    },
    select: { enrollmentId: true, lessonParticipantId: true, billId: true },
  });
  const covered = participantIds.length ? await tx.prepaidSessionLedger.findMany({
    where: { lessonParticipantId: { in: participantIds }, reason: "LESSON_CONSUMPTION", reversals: { none: {} } },
    select: { lessonParticipantId: true },
  }) : [];
  const claimedParticipants = new Set(claimed.map(({ lessonParticipantId }) => lessonParticipantId));
  const claimedEnrollments = new Map(claimed.map((item) => [item.enrollmentId, item.billId]));
  const coveredParticipants = new Set(covered.map(({ lessonParticipantId }) => lessonParticipantId));
  const byEnrollment = new Map<string, typeof participants>();
  for (const participant of participants) {
    const rows = byEnrollment.get(participant.enrollmentId);
    if (rows) rows.push(participant);
    else byEnrollment.set(participant.enrollmentId, [participant]);
  }
  const terms = monthly && scope ? await tx.pricingTerm.findMany({
    where: { classId, effectiveFrom: { lte: scope.end }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: scope.start } }] },
  }) : [];
  const pendingFees = !sessions && ids.length ? await tx.lessonParticipant.findMany({
    where: {
      enrollmentId: { in: ids }, attendanceStatus: "PENDING",
      lessonSession: {
        status: { in: ["SCHEDULED", "COMPLETED"] }, endsAt: { lte: now },
        ...(scope ? lessonsInPeriod(scope) : {}),
      },
    },
    select: { id: true, makeUpForParticipantId: true, enrollmentId: true, lessonSession: { select: { id: true, startsAt: true } } },
  }) : [];
  const valid = await validMakeUps(tx, sessions ? participants : pendingFees, now);
  const enrollmentMap = new Map(enrollments.map((row) => [row.id, row]));
  const pendingByEnrollment = new Map<string, { id: string; startsAt: Date }[]>();
  for (const row of pendingFees) {
    const enrollment = enrollmentMap.get(row.enrollmentId);
    if (enrollment && eligibleParticipant(enrollment, row.lessonSession.startsAt, row, valid)) {
      const pending = pendingByEnrollment.get(row.enrollmentId) ?? [];
      pending.push(row.lessonSession);
      pendingByEnrollment.set(row.enrollmentId, pending);
    }
  }
  const makeUps = makeUpEnrollments(participants, valid);
  const rows = enrollments.filter(e => !scope || !outsideBillingPeriod(e, scope, makeUps)).map((enrollment) => {
    const items: ChargeSource[] = [];
    const periodStartsOn = scope?.start ?? enrollment.startsOn;
    const periodEndsOn = scope?.end ?? enrollment.endsOn ?? enrollment.startsOn;
    if (monthly || fixedFee) {
      const itemType = monthly ? "MONTHLY" : policy === "FIXED_COURSE_FEE" ? "COURSE" : "WORKSHOP";
      const billingMonth = monthly ? periodStartsOn : null;
      if (!claimedEnrollments.has(enrollment.id)) {
        const anchor = enrollment.startsOn > periodStartsOn ? enrollment.startsOn : periodStartsOn;
        const amount = requirePrice(monthly ? resolvePrice(terms, anchor, enrollment.id) : enrollment.fixedFeeSnapshot);
        if (amount > 0n) items.push({
          itemType, lessonParticipantId: null, billingMonth, quantity: 1, unitAmount: amount, amount,
          description: monthly ? "Monthly tuition" : itemType === "COURSE" ? "Course fee" : "Workshop fee",
        });
      }
    }
    const lessons = (byEnrollment.get(enrollment.id) ?? []).flatMap((participant) => {
      const lesson = participant.lessonSession;
      if (!eligibleParticipant(enrollment, lesson.startsAt, participant, valid)) return [];
      const booked = policy !== "PER_BOOKED_SESSION" || lesson.availabilitySlotId !== null ||
        (participant.makeUpForParticipantId !== null && participant.billabilityOverride === true);
      const amount = sessionCharge(policy, {
        status: lesson.status, startsAt: lesson.startsAt, endsAt: lesson.endsAt, now,
        attendance: participant.attendanceStatus, rate: booked ? participant.unitRateSnapshot : 0n,
        billabilityOverride: participant.billabilityOverride,
        claimed: claimedParticipants.has(participant.id), prepaid: coveredParticipants.has(participant.id),
      });
      const result = booked || amount.exclusion ? amount : { ...amount, amount: 0n, exclusion: "NOT_A_BOOKING" };
      if (result.amount > 0n) items.push({
        itemType: "SESSION", lessonParticipantId: participant.id, billingMonth: null,
        description: lesson.topic || (policy === "HOURLY" ? "Hourly tuition" : "Lesson tuition"),
        unitAmount: participant.unitRateSnapshot!, amount: result.amount, quantity: result.quantity,
      });
      return { ...lesson, attendance: participant.attendanceStatus, participantId: participant.id, rate: participant.unitRateSnapshot, ...result };
    });
    const pendingLessons = sessions
      ? lessons.filter((lesson) => lesson.pending).map(({ id, startsAt }) => ({ id, startsAt }))
      : pendingByEnrollment.get(enrollment.id) ?? [];
    return {
      enrollmentId: enrollment.id, student: enrollment.student, periodStartsOn, periodEndsOn, lessons, items,
      existingMonthlyBillId: monthly ? claimedEnrollments.get(enrollment.id) : undefined,
      existingFixedFeeBillId: fixedFee ? claimedEnrollments.get(enrollment.id) : undefined,
      pendingLessons,
      attendancePending: pendingLessons.length > 0,
      subtotal: items.reduce((sum, item) => sum + item.amount, 0n),
    };
  });
  const result = { classId, policy, rows, attendancePending: rows.some((row) => row.attendancePending) };
  return { ...result, revision: createHash("sha256").update(billingJson(result)).digest("hex") };
}

async function queueNotice(tx: Tx, eventType: string, billId: string, studentId: string) {
  const recipients = await tx.studentAccess.findMany({ where: { studentId }, select: { userId: true } });
  if (!recipients.length) return null;
  const event = await tx.notificationOutbox.create({
    data: {
      eventType, dedupeKey: `billing:${eventType}:${billId}`,
      payload: { billId, recipientIds: recipients.map(({ userId }) => userId), resourcePath: "/student/balance" },
    },
  });
  return {
    outboxId: event.id, recipientIds: recipients.map(({ userId }) => userId), eventType,
  };
}

async function deliverNotice(db: typeof prisma, notice: Awaited<ReturnType<typeof queueNotice>>) {
  if (!notice) return;
  try {
    const issued = notice.eventType === "BILL_ISSUED";
    await db.$transaction([
      db.notification.createMany({
        data: notice.recipientIds.map((recipientUserId) => ({
          recipientUserId, outboxId: notice.outboxId, resourcePath: "/student/balance",
          title: issued ? "New tuition bill" : "Tuition payment recorded",
          body: issued ? "Your tutor issued a new bill." : "Your tutor recorded your tuition payment.",
        })),
        skipDuplicates: true,
      }),
      db.notificationOutbox.update({ where: { id: notice.outboxId }, data: { status: "PROCESSED", processedAt: new Date() } }),
    ]);
  } catch (error) {
    console.error("Billing notification delivery failed; event remains pending.", error);
  }
}

async function lockEnrollment(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM public.enrollments WHERE id = ${id}::uuid FOR UPDATE`;
}

async function lockedBill(tx: Tx, tutorId: string, id: string, lockSource = false) {
  const where = { id, enrollment: { class: { tutorId } } };
  const owned = await tx.bill.findFirst({ where, select: { enrollmentId: true } });
  if (!owned) throw notFound();
  if (lockSource) await lockEnrollment(tx, owned.enrollmentId);
  await tx.$queryRaw`SELECT id FROM public.bills WHERE id = ${id}::uuid FOR UPDATE`;
  const bill = await tx.bill.findFirst({ where, include: billInclude });
  if (!bill) throw notFound();
  if (bill.status !== "ISSUED" || bill.payment) throw conflict("Only an issued unpaid bill can be changed.");
  return bill;
}

// Both sides of the attendance/charge dependency must use Serializable.
// Only retry known transaction aborts. Delivery stays outside this boundary.
async function issueTransaction<T>(db: typeof prisma, run: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(run, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error instanceof ServiceError) throw error;
      const failure = error as { code?: string; meta?: { code?: string; driverAdapterError?: unknown } } | null;
      const code = failure?.code;
      // Raw enrollment locks can surface SQLSTATE inside Prisma P2010.
      const state = code === "P2010" ? failure?.meta?.code : code;
      const aborted = writeConflict(error) || state === "40001" || state === "40P01" ||
        (code === "P2010" && writeConflict(failure?.meta?.driverAdapterError));
      if (aborted && attempt < 2) continue;
      if (aborted || code === "P2002") throw conflict("Charges changed. Preview them again before issuing.");
      throw error;
    }
  }
}

export function createBillingService(db = prisma, clock = () => new Date()) {
  return {
    async options(tutorId: string) {
      const classes = await db.class.findMany({ where: { tutorId }, orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, name: true, classType: true, tuitionPolicy: true } });
      const students = await db.student.findMany({ where: { tutorId }, orderBy: [{ fullName: "asc" }, { id: "asc" }],
        select: { id: true, fullName: true, phone: true } });
      return { classes, students };
    },
    async enrollments(tutorId: string, rawId: string, packageOnly = false, input: Input = {}) {
      const classId = billingId(rawId);
      const cls = await db.class.findFirst({
        where: { id: classId, tutorId, ...(packageOnly ? { tuitionPolicy: "PREPAID_PACKAGE" } : {}) },
        select: { tuitionPolicy: true },
      });
      if (!cls) throw notFound();
      const hasPeriod = input.month !== undefined || input.startsOn !== undefined || input.endsOn !== undefined;
      const scope = hasPeriod && cls.tuitionPolicy !== "PREPAID_PACKAGE" ? billingScope(cls.tuitionPolicy, input) : null;
      const items = await db.enrollment.findMany({
        where: packageOnly ? {
          classId, ...packageEnrollment(pricingDay(clock()), tutorId),
          billItems: { none: unpaidPackage },
        } : { classId, cancelledAt: null, class: { tutorId } },
        orderBy: [{ student: { fullName: "asc" } }, { startsOn: "desc" }, { id: "asc" }],
        select: { id: true, startsOn: true, endsOn: true, student: { select: { id: true, fullName: true, phone: true } } },
      });
      if (!scope) return { items };
      const ended = cls.tuitionPolicy === "FIXED_MONTHLY" ? [] : items
        .filter(item => item.startsOn <= scope.end && item.endsOn && item.endsOn < scope.start)
        .map(item => item.id);
      const candidates = ended.length ? await db.lessonParticipant.findMany({
        where: {
          enrollmentId: { in: ended }, makeUpForParticipantId: { not: null },
          lessonSession: { tutorId, classId, status: { not: "CANCELLED" }, ...lessonsInPeriod(scope) },
        },
        select: { id: true, enrollmentId: true, makeUpForParticipantId: true, lessonSession: { select: { status: true } } },
      }) : [];
      const makeUps = makeUpEnrollments(candidates, await validMakeUps(db, candidates, clock()));
      return { items: items.map(item => ({ ...item, outsidePeriod: outsideBillingPeriod(item, scope, makeUps) })) };
    },
    preview(tutorId: string, input: Input) {
      return preview(db, tutorId, input, clock());
    },
    async issue(tutorId: string, input: Input) {
      if (typeof input.revision !== "string") return billingInputError("Preview the charges before issuing bills.");
      const revision = input.revision;
      const { bills, notices } = await issueTransaction(db, async (tx) => {
        const adjustments = parseAdjustments(input.adjustments);
        const now = clock();
        const initial = await preview(tx, tutorId, input, now);
        for (const row of initial.rows) await lockEnrollment(tx, row.enrollmentId);
        const current = await preview(tx, tutorId, input, now);
        if (current.attendancePending) {
          throw new ServiceError(409, "ATTENDANCE_PENDING", "Complete pending attendance for the selected students before issuing bills.");
        }
        if (current.revision !== revision) throw conflict("Charges changed. Preview them again before issuing.");
        if ([...adjustments.keys()].some((id) => !current.rows.some((row) => row.enrollmentId === id && row.items.length))) {
          billingInputError("Adjustments require an eligible tuition charge.");
        }
        const bills = [];
        const notices = [];
        for (const row of current.rows) {
          const adjustment = adjustments.get(row.enrollmentId);
          const totalAmount = row.subtotal + (adjustment?.amountDelta ?? 0n);
          if (totalAmount < 0n || totalAmount > 9223372036854775807n) billingInputError("The bill total is outside the valid range.");
          if (!row.items.length || totalAmount === 0n) continue;
          const bill = await tx.bill.create({ data: {
            enrollmentId: row.enrollmentId, periodStartsOn: row.periodStartsOn, periodEndsOn: row.periodEndsOn, totalAmount,
            items: { create: row.items.map((item) => ({ ...item, enrollmentId: row.enrollmentId })) },
            ...(adjustment ? { adjustments: { create: { ...adjustment, createdByUserId: tutorId } } } : {}),
          }, include: billInclude });
          notices.push(await queueNotice(tx, "BILL_ISSUED", bill.id, row.student.id));
          bills.push(billView(bill));
        }
        return { bills, notices };
      });
      for (const notice of notices) await deliverNotice(db, notice);
      return { bills };
    },
    async list(tutorId: string, input: Input) {
      const classId = input.classId === undefined ? undefined : billingId(input.classId);
      const studentId = input.studentId === undefined ? undefined : billingId(input.studentId);
      const period = billingListPeriod(input);
      const status = input.status;
      if (status !== undefined && status !== "UNPAID" && status !== "PAID" && status !== "VOID") billingInputError("Choose a valid bill status.");
      const view = input.view ?? "bills";
      if (view !== "bills" && view !== "payments") billingInputError("Choose a valid billing view.");
      const page = input.page === undefined ? 1 : Number(input.page);
      if (!Number.isInteger(page) || page < 1 || page > 100000) billingInputError("Choose a valid page.");
      const pageSize = input.pageSize === undefined ? 25 : Number(input.pageSize);
      if (![10, 20, 25, 50].includes(pageSize)) billingInputError("Choose a valid page size.");
      const payment = view === "payments";
      const direction = input.direction ?? "desc";
      if (direction !== "asc" && direction !== "desc") billingInputError("Choose a valid sort direction.");
      const sort = input.sort ?? "issued";
      if (sort !== "issued" && sort !== "reference" && sort !== "student" && sort !== "total") billingInputError("Choose a valid sort column.");
      const order: Prisma.BillOrderByWithRelationInput = sort === "student" ? { enrollment: { student: { fullName: direction } } }
        : sort === "total" ? { totalAmount: direction } : sort === "reference" ? { id: direction }
        : payment ? { payment: { paidAt: direction } } : { issuedAt: direction };
      const search = input.search === undefined ? "" : billingText(input.search, "Search", false) ?? "";
      const prefix = search.replace(/^BILL-/i, "");
      const matchesEveryReference = Boolean(search) && "bill-".includes(search.toLowerCase());
      const idPrefix = /^[a-f0-9-]{1,36}$/i.test(prefix) ? prefix.toLowerCase() : null;
      const referenceText = /^[a-f0-9bil-]{1,13}$/i.test(search) ? search : null;
      const references = !matchesEveryReference && (idPrefix || referenceText) ? await db.$queryRaw<{ id: string }[]>`
        SELECT b.id FROM public.bills b
        JOIN public.enrollments e ON e.id = b.enrollment_id JOIN public.classes c ON c.id = e.class_id
        WHERE c.tutor_id = ${tutorId}::uuid AND (
          ('BILL-' || upper(left(b.id::text, 8))) ILIKE ${referenceText && `%${referenceText}%`}
          OR b.id::text LIKE ${idPrefix && `${idPrefix}%`}
        )
      ` : [];
      const where: Prisma.BillWhereInput = {
        enrollment: { studentId, classId, class: { tutorId } },
        ...(search && !matchesEveryReference ? { OR: [
          { enrollment: { student: { fullName: { contains: search.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } } } },
          { id: { in: references.map(({ id }) => id) } },
        ] } : {}),
        ...(status === "VOID" ? { status: "VOID" } : status ? { status: "ISSUED" } : {}),
        ...(status === "UNPAID" ? { payment: { is: null } } : payment || status === "PAID" ? {
          payment: { is: payment && period ? { paidAt: { gte: vietnamMidnight(period.start), lt: vietnamMidnight(period.next) } } : {} },
        } : {}),
        ...(!payment && period ? { periodStartsOn: { lte: period.end }, periodEndsOn: { gte: period.start } } : {}),
        ...(payment && status === "UNPAID" ? { id: { in: [] } } : {}),
      };
      const [bills, total, billed, unpaid] = await db.$transaction([
        db.bill.findMany({ where, include: billListInclude, orderBy: sort === "reference" ? [order] : [order, { id: direction }], skip: (page - 1) * pageSize, take: pageSize }),
        db.bill.count({ where }),
        db.bill.aggregate({ where: { status: "ISSUED", enrollment: { class: { tutorId } } }, _sum: { totalAmount: true } }),
        db.bill.aggregate({ where: { status: "ISSUED", payment: { is: null }, enrollment: { class: { tutorId } } }, _sum: { totalAmount: true } }),
      ]);
      const totalBilled = billed._sum.totalAmount ?? 0n;
      const outstanding = unpaid._sum.totalAmount ?? 0n;
      return { items: bills.map(billView), total, page, pageSize,
        summary: { totalBilled, outstanding, paymentsRecorded: totalBilled - outstanding } };
    },
    async detail(tutorId: string, rawId: string) {
      return db.$transaction(async (tx) => {
        const bill = await tx.bill.findFirst({ where: { id: billingId(rawId), enrollment: { class: { tutorId } } }, include: billInclude });
        if (!bill) throw notFound();
        const dates = await tx.$queryRaw<{ id: string; startsAt: Date }[]>`
          SELECT bi.id, ls.starts_at AS "startsAt" FROM public.bill_items bi
          JOIN public.lesson_participants lp ON lp.id = bi.lesson_participant_id
          JOIN public.lesson_sessions ls ON ls.id = lp.lesson_session_id
          WHERE bi.bill_id = ${bill.id}::uuid
        `;
        const lessonDates = new Map(dates.map(({ id, startsAt }) => [id, startsAt]));
        return billView({ ...bill, items: bill.items.map((item) => ({ ...item, lessonStartsAt: lessonDates.get(item.id) })) });
      });
    },
    void(tutorId: string, rawId: string, input: Input) {
      const id = billingId(rawId);
      const reason = billingText(input.reason, "Void reason");
      return db.$transaction(async (tx) => {
        await lockedBill(tx, tutorId, id, true);
        const voidedAt = clock();
        await tx.billItem.updateMany({ where: { billId: id, voidedAt: null }, data: { voidedAt } });
        const bill = await tx.bill.update({ where: { id }, data: { status: "VOID", voidedAt, voidReason: reason }, include: billInclude });
        return billView(bill);
      });
    },
    async recordPayment(tutorId: string, rawId: string, input: Input) {
      const id = billingId(rawId);
      const paymentInput = billingPaymentInput(input, clock());
      const { result, notice } = await db.$transaction(async (tx) => {
        const bill = await lockedBill(tx, tutorId, id, true);
        if (paymentInput.amount <= 0n || paymentInput.amount !== bill.totalAmount) billingInputError("Record the full outstanding bill amount.");
        const payment = await tx.payment.create({ data: { billId: id, ...paymentInput } });
        const notice = await queueNotice(tx, "PAYMENT_RECORDED", id, bill.enrollment.studentId);
        return { result: billView({ ...bill, payment }), notice };
      });
      await deliverNotice(db, notice);
      return result;
    },
  };
}

function parseAdjustments(raw: unknown) {
  const values = new Map<string, { amountDelta: bigint; description: string }>();
  if (raw === undefined) return values;
  if (!Array.isArray(raw)) return billingInputError("Provide adjustments as a list.");
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return billingInputError("Provide a valid adjustment.");
    const id = billingId(item.enrollmentId);
    const amountDelta = billingMoney(item.amountDelta);
    if (amountDelta === 0n || values.has(id)) billingInputError("Provide one non-zero adjustment per enrollment.");
    values.set(id, { amountDelta, description: billingText(item.description, "Adjustment description")! });
  }
  return values;
}

export const billingService = createBillingService();
