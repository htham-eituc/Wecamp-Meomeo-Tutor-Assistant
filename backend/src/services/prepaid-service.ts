import { prisma } from "../config/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { billingId, billingInputError, billingText } from "./billing-rules.js";
import { ServiceError } from "./service-error.js";

type Tx = Prisma.TransactionClient;
type Input = Record<string, unknown>;

const eligible = (cls: { classType: string; tuitionPolicy: string }) =>
  (cls.classType === "FIXED_PRIVATE" || cls.classType === "FLEXIBLE_PRIVATE") &&
  ["PER_SCHEDULED_SESSION", "PER_SESSION", "PER_BOOKED_SESSION", "HOURLY"].includes(cls.tuitionPolicy);

async function getEnrollment(db: Tx, tutorId: string, id: string) {
  const row = await db.enrollment.findFirst({
    where: { id, class: { tutorId } },
    select: { id: true, class: { select: { classType: true, tuitionPolicy: true } } },
  });
  if (!row) throw new ServiceError(404, "NOT_FOUND", "Enrollment not found.");
  if (!eligible(row.class)) throw new ServiceError(409, "PREPAID_NOT_AVAILABLE", "Prepaid sessions are unavailable for this class policy.");
  return row;
}

async function ledger(tx: Tx, enrollmentId: string) {
  const entries = await tx.prepaidSessionLedger.findMany({
    where: { enrollmentId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const reversed = new Set(entries.flatMap((entry) => entry.reversalOfId ? [entry.reversalOfId] : []));
  return {
    entries,
    credited: entries.filter((entry) => (entry.reason === "OPENING_BALANCE" || entry.reason === "MANUAL_CREDIT") && !reversed.has(entry.id)).reduce((sum, entry) => sum + entry.deltaSessions, 0),
    used: entries.filter((entry) => entry.reason === "LESSON_CONSUMPTION" && !reversed.has(entry.id)).length,
    remaining: entries.reduce((sum, entry) => sum + entry.deltaSessions, 0),
  };
}

const lock = (tx: Tx, id: string) => tx.$queryRaw`SELECT id FROM public.enrollments WHERE id = ${id}::uuid FOR UPDATE`;

export const prepaidService = {
  async history(tutorId: string, rawId: string) {
    const { id } = await getEnrollment(prisma, tutorId, billingId(rawId));
    return ledger(prisma, id);
  },
  async record(tutorId: string, rawId: string, input: Input) {
    const id = billingId(rawId);
    const reason = input.reason;
    if (reason !== "OPENING_BALANCE" && reason !== "MANUAL_CREDIT" && reason !== "MANUAL_ADJUSTMENT") {
      return billingInputError("Choose an opening balance, credit or adjustment.");
    }
    const deltaSessions = input.deltaSessions;
    if (typeof deltaSessions !== "number" || !Number.isInteger(deltaSessions) || Math.abs(deltaSessions) > 2147483647 ||
      deltaSessions === 0 || (reason !== "MANUAL_ADJUSTMENT" && deltaSessions < 0)) {
      return billingInputError("Enter a valid number of sessions.");
    }
    const description = billingText(input.description, "Adjustment description", reason === "MANUAL_ADJUSTMENT");
    return prisma.$transaction(async (tx) => {
      await getEnrollment(tx, tutorId, id);
      await lock(tx, id);
      const current = await ledger(tx, id);
      if (current.remaining + deltaSessions < 0) throw new ServiceError(409, "INSUFFICIENT_SESSIONS", "Remaining sessions cannot be negative.");
      if (reason === "OPENING_BALANCE" && current.entries.some((entry) => entry.reason === "OPENING_BALANCE")) {
        throw new ServiceError(409, "OPENING_BALANCE_EXISTS", "An opening balance has already been recorded.");
      }
      await tx.prepaidSessionLedger.create({ data: { enrollmentId: id, reason, deltaSessions, description, createdByUserId: tutorId } });
      return ledger(tx, id);
    });
  },
};

/** WM-32 calls this in the attendance write transaction, after saving the
 * participant and lesson status. Acquire Enrollment locks before attendance writes. */
export async function syncPrepaidAttendance(tx: Tx, tutorId: string, participantId: string) {
  const target = await tx.lessonParticipant.findFirst({
    where: { id: participantId, enrollment: { class: { tutorId } } },
    select: { enrollmentId: true, enrollment: { select: { class: { select: { classType: true, tuitionPolicy: true } } } } },
  });
  if (!target || !eligible(target.enrollment.class)) return;
  await lock(tx, target.enrollmentId);
  const participant = await tx.lessonParticipant.findUniqueOrThrow({
    where: { id: participantId },
    include: {
      lessonSession: { select: { status: true } },
      billItems: { where: { voidedAt: null }, select: { id: true } },
      ledgerEntries: { where: { reason: "LESSON_CONSUMPTION", reversals: { none: {} } }, select: { id: true } },
    },
  });
  const entry = participant.ledgerEntries[0];
  const consumes = participant.lessonSession.status === "COMPLETED" && participant.attendanceStatus === "PRESENT" &&
    participant.billabilityOverride !== false && !participant.billItems.length;
  const fields = { enrollmentId: target.enrollmentId, lessonParticipantId: participantId, createdByUserId: tutorId };
  if (entry && !consumes) {
    await tx.prepaidSessionLedger.create({ data: { ...fields, reason: "REVERSAL", deltaSessions: 1, reversalOfId: entry.id } });
  } else if (!entry && consumes) {
    const { _sum } = await tx.prepaidSessionLedger.aggregate({ where: { enrollmentId: target.enrollmentId }, _sum: { deltaSessions: true } });
    if ((_sum.deltaSessions ?? 0) > 0) {
      await tx.prepaidSessionLedger.create({ data: { ...fields, reason: "LESSON_CONSUMPTION", deltaSessions: -1 } });
    }
  }
}
