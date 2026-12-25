import { TuitionPolicy, type Prisma } from "../generated/prisma/client.js";
import { FIXED_FEE_POLICIES, toDbDate } from "./enrollment-rules.js";
import { ServiceError } from "./service-error.js";

export function pricingDay(now = new Date()): Date {
  return toDbDate(new Date(+now + 7 * 3600000).toISOString().slice(0, 10));
}

export function nextPriceDay(policy: TuitionPolicy, day: Date): Date {
  const next = new Date(day);
  if (policy === TuitionPolicy.FIXED_MONTHLY) next.setUTCMonth(next.getUTCMonth() + 1, 1);
  else next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

export function activePriceOn(day: Date) {
  return { effectiveFrom: { lte: day }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }] };
}

type PriceTerm = { enrollmentId: string | null; amount: bigint; effectiveFrom: Date; effectiveTo: Date | null };

export function resolvePrice(terms: PriceTerm[], day: Date, enrollmentId?: string): bigint | null {
  let defaultAmount: bigint | null = null;
  for (const term of terms) {
    if (term.effectiveFrom > day || (term.effectiveTo && term.effectiveTo < day)) continue;
    if (term.enrollmentId === null) defaultAmount = term.amount;
    else if (term.enrollmentId === enrollmentId) return term.amount;
  }
  return defaultAmount;
}

export function requirePrice(amount: bigint | null): bigint {
  if (amount === null) throw new ServiceError(409, "NO_PRICING", "No tuition price is configured for this date.");
  return amount;
}

export async function fixedFeeAtEnrollment(
  tx: Prisma.TransactionClient, classId: string, policy: TuitionPolicy, day: Date,
): Promise<bigint | null> {
  if (!FIXED_FEE_POLICIES.includes(policy)) return null;
  const term = await tx.pricingTerm.findFirst({ where: { classId, enrollmentId: null, ...activePriceOn(day) } });
  return requirePrice(term?.amount ?? null);
}
