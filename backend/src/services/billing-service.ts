import { createHash } from "node:crypto";
import { prisma } from "../config/prisma.js";
import { Prisma, type BillItemType } from "../generated/prisma/client.js";
import { billingId, billingInputError, billingMoney, billingMonth, billingScope, billingText, sessionCharge, vietnamMidnight } from "./billing-rules.js";
import { isIsoDate } from "./enrollment-rules.js";
import { pricingDay, requirePrice, resolvePrice } from "./pricing-service.js";
import { ServiceError } from "./service-error.js";

type Tx = Prisma.TransactionClient;
type Input = Record<string, unknown>;
type ChargeSource = {
  itemType: BillItemType; lessonParticipantId: string | null; billingMonth: Date | null;
  description: string; quantity: number; unitAmount: bigint; amount: bigint;
};

const notFound = () => new ServiceError(404, "NOT_FOUND", "Billing record not found.");
const conflict = (message: string) => new ServiceError(409, "BILLING_CONFLICT", message);

const billInclude = {
  enrollment: { select: { studentId: true, classId: true, student: { select: { fullName: true } }, class: { select: { name: true } } } },
  items: { orderBy: { createdAt: "asc" } },
  adjustments: true,
  payment: true,
} satisfies Prisma.BillInclude;

function billView(bill: Prisma.BillGetPayload<{ include: typeof billInclude }>) {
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
  const scope = billingScope(policy, input);
  if (enrollmentId && scope) billingInputError("Select an enrollment only for a course or workshop fee.");
  const monthly = policy === "FIXED_MONTHLY";
  const fixedFee = !scope;
  const sessions = scope && !monthly ? scope : null;
  const enrollments = await tx.enrollment.findMany({
    where: {
      classId, studentId, id: enrollmentId,
      ...(scope ? { startsOn: { lte: scope.end }, OR: [{ endsOn: null }, { endsOn: { gte: scope.start } }] } : {}),
    },
    orderBy: { id: "asc" },
    select: {
      id: true, startsOn: true, endsOn: true, fixedFeeSnapshot: true,
      student: { select: { id: true, fullName: true } },
    },
  });
  if (enrollmentId && !enrollments.length) throw notFound();
  const ids = enrollments.map((enrollment) => enrollment.id);
  const participants = sessions && ids.length ? await tx.lessonParticipant.findMany({
    where: {
      enrollmentId: { in: ids },
      lessonSession: { startsAt: { gte: vietnamMidnight(sessions.start), lt: vietnamMidnight(sessions.next) } },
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
    select: { enrollmentId: true, lessonParticipantId: true },
  });
  const covered = participantIds.length ? await tx.prepaidSessionLedger.findMany({
    where: { lessonParticipantId: { in: participantIds }, reason: "LESSON_CONSUMPTION", reversals: { none: {} } },
    select: { lessonParticipantId: true },
  }) : [];
  const claimedParticipants = new Set(claimed.map(({ lessonParticipantId }) => lessonParticipantId));
  const claimedEnrollments = new Set(claimed.map((item) => item.enrollmentId));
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
  const rows = enrollments.map((enrollment) => {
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
      const day = pricingDay(lesson.startsAt);
      if (day < enrollment.startsOn || (enrollment.endsOn && day > enrollment.endsOn)) return [];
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
    return {
      enrollmentId: enrollment.id, student: enrollment.student, periodStartsOn, periodEndsOn, lessons, items,
      subtotal: items.reduce((sum, item) => sum + item.amount, 0n),
    };
  });
  const result = { classId, policy, rows };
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

export function createBillingService(db = prisma, clock = () => new Date()) {
  return {
    preview(tutorId: string, input: Input) {
      return preview(db, tutorId, input, clock());
    },
    async issue(tutorId: string, input: Input) {
      if (typeof input.revision !== "string") return billingInputError("Preview the charges before issuing bills.");
      const adjustments = parseAdjustments(input.adjustments);
      const { bills, notices } = await db.$transaction(async (tx) => {
        const now = clock();
        const initial = await preview(tx, tutorId, input, now);
        for (const row of initial.rows) await lockEnrollment(tx, row.enrollmentId);
        const current = await preview(tx, tutorId, input, now);
        if (current.revision !== input.revision) throw conflict("Charges changed. Preview them again before issuing.");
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
      const month = input.month === undefined ? null : billingMonth(input.month);
      const status = input.status;
      if (status !== undefined && status !== "UNPAID" && status !== "PAID" && status !== "VOID") billingInputError("Choose a valid bill status.");
      const view = input.view ?? "bills";
      if (view !== "bills" && view !== "payments") billingInputError("Choose a valid billing view.");
      const page = input.page === undefined ? 1 : Number(input.page);
      if (!Number.isInteger(page) || page < 1 || page > 100000) billingInputError("Choose a valid page.");
      const payment = view === "payments";
      const where: Prisma.BillWhereInput = {
        enrollment: { studentId, classId, class: { tutorId } },
        ...(status === "VOID" ? { status: "VOID" } : status ? { status: "ISSUED" } : {}),
        ...(status === "UNPAID" ? { payment: { is: null } } : payment || status === "PAID" ? {
          payment: { is: payment && month ? { paidAt: { gte: vietnamMidnight(month.start), lt: vietnamMidnight(month.next) } } : {} },
        } : {}),
        ...(!payment && month ? { periodStartsOn: { lte: month.end }, periodEndsOn: { gte: month.start } } : {}),
        ...(payment && status === "UNPAID" ? { id: { in: [] } } : {}),
      };
      const [bills, total] = await db.$transaction([
        db.bill.findMany({ where, include: billInclude, orderBy: payment ? [{ payment: { paidAt: "desc" } }, { id: "desc" }] : [{ issuedAt: "desc" }, { id: "desc" }], skip: (page - 1) * 25, take: 25 }),
        db.bill.count({ where }),
      ]);
      return { items: bills.map(billView), total, page, pageSize: 25 };
    },
    async detail(tutorId: string, rawId: string) {
      const bill = await db.bill.findFirst({ where: { id: billingId(rawId), enrollment: { class: { tutorId } } }, include: billInclude });
      if (!bill) throw notFound();
      return billView(bill);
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
      const method = input.method;
      if (method !== "CASH" && method !== "BANK_TRANSFER") return billingInputError("Choose Cash or Bank transfer.");
      const now = clock();
      const rawDate = input.paidAt;
      const paidAt = isIsoDate(rawDate) ? new Date(`${rawDate}T00:00:00+07:00`) :
        typeof rawDate === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(rawDate) && isIsoDate(rawDate.slice(0, 10)) ? new Date(rawDate) : new Date(NaN);
      if (!Number.isFinite(+paidAt) || paidAt > now) return billingInputError("Choose a valid payment date that is not in the future.");
      const amount = billingMoney(input.amount);
      const note = billingText(input.note, "Payment note", false);
      const { result, notice } = await db.$transaction(async (tx) => {
        const bill = await lockedBill(tx, tutorId, id);
        if (amount <= 0n || amount !== bill.totalAmount) billingInputError("Record the full outstanding bill amount.");
        const payment = await tx.payment.create({ data: { billId: id, amount, method, paidAt, note } });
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
