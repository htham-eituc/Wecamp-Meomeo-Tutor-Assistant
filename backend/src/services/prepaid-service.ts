import { prisma } from "../config/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { billingId, billingInputError, billingText } from "./billing-rules.js";
import { ServiceError } from "./service-error.js";

type Tx = Prisma.TransactionClient;
type Input = Record<string, unknown>;

const eligible = (cls: { classType: string; tuitionPolicy: string }) =>
  cls.tuitionPolicy === "PREPAID_PACKAGE" || (cls.classType === "FIXED_PRIVATE" || cls.classType === "FLEXIBLE_PRIVATE") &&
  ["PER_SCHEDULED_SESSION", "PER_SESSION", "PER_BOOKED_SESSION", "HOURLY"].includes(cls.tuitionPolicy);

async function getEnrollment(db: Tx, tutorId: string, id: string) {
  const row = await db.enrollment.findFirst({
    where: { id, class: { tutorId } },
    select: {
      id: true, class: { select: { classType: true, tuitionPolicy: true } },
    },
  });
  if (!row) throw new ServiceError(404, "NOT_FOUND", "Enrollment not found.");
  if (!eligible(row.class)) throw new ServiceError(409, "PREPAID_NOT_AVAILABLE", "Prepaid sessions are unavailable for this class policy.");
  return row;
}

type Enrollment = Awaited<ReturnType<typeof getEnrollment>>;

async function ledger(tx: Tx, enrollment: Enrollment) {
  const entries = await tx.prepaidSessionLedger.findMany({
    where: { enrollmentId: enrollment.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const reversed = new Set(entries.flatMap((entry) => entry.reversalOfId ? [entry.reversalOfId] : []));
  return {
    entries,
    credited: entries.filter((entry) => (entry.reason === "OPENING_BALANCE" || entry.reason === "MANUAL_CREDIT" || entry.reason === "PACKAGE_PURCHASE") && !reversed.has(entry.id)).reduce((sum, entry) => sum + entry.deltaSessions, 0),
    used: entries.filter((entry) => entry.reason === "LESSON_CONSUMPTION" && !reversed.has(entry.id)).length,
    remaining: entries.reduce((sum, entry) => sum + entry.deltaSessions, 0),
  };
}

const lock = (tx: Tx, id: string) => tx.$queryRaw`SELECT id FROM public.enrollments WHERE id = ${id}::uuid FOR UPDATE`;

export function createPrepaidService(db = prisma) {
  return {
    async history(tutorId: string, rawId: string) {
      const enrollment = await getEnrollment(db, tutorId, billingId(rawId));
      return ledger(db, enrollment);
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
      return db.$transaction(async (tx) => {
        const enrollment = await getEnrollment(tx, tutorId, id);
        await lock(tx, id);
        const current = await ledger(tx, enrollment);
        if (current.remaining + deltaSessions < 0) throw new ServiceError(409, "INSUFFICIENT_SESSIONS", "Remaining sessions cannot be negative.");
        if (reason === "OPENING_BALANCE" && current.entries.some((entry) => entry.reason === "OPENING_BALANCE")) {
          throw new ServiceError(409, "OPENING_BALANCE_EXISTS", "An opening balance has already been recorded.");
        }
        await tx.prepaidSessionLedger.create({ data: { enrollmentId: id, reason, deltaSessions, description, createdByUserId: tutorId } });
        return ledger(tx, enrollment);
      });
    },
  };
}

export const prepaidService = createPrepaidService();
