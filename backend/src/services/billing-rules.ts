import type { AttendanceStatus, LessonStatus, PaymentMethod, TuitionPolicy } from "../generated/prisma/client.js";
import { fromDbDate, isIsoDate, toDbDate } from "./enrollment-rules.js";
import { ServiceError } from "./service-error.js";

export function billingInputError(message: string): never {
  throw new ServiceError(400, "VALIDATION_ERROR", message);
}

export function billingId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) {
    return billingInputError("Choose a valid record.");
  }
  return value.toLowerCase();
}

export function billingDate(value: unknown): Date {
  if (!isIsoDate(value)) return billingInputError("Choose a valid date.");
  return toDbDate(value);
}

export function billingMonth(value: unknown) {
  const start = billingDate(typeof value === "string" && /^\d{4}-\d{2}$/.test(value) ? value + "-01" : null);
  const next = new Date(start);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { start, end: new Date(+next - 86400000), next };
}

function billingDateRange(startsOn: unknown, endsOn: unknown) {
  const start = billingDate(startsOn);
  const end = billingDate(endsOn);
  if (end < start) return billingInputError("The end date cannot be before the start date.");
  return { start, end, next: new Date(+end + 86400000) };
}

export function billingListPeriod(input: Record<string, unknown>) {
  const hasRange = input.startsOn !== undefined || input.endsOn !== undefined;
  if (hasRange && input.month !== undefined) return billingInputError("Choose a month or a date range.");
  if (hasRange) return billingDateRange(input.startsOn, input.endsOn);
  return input.month === undefined ? null : billingMonth(input.month);
}

export function billingText(value: unknown, label: string, required = true): string | null {
  if (!required && (value === undefined || value === null || value === "")) return null;
  if (typeof value !== "string" || !value.trim() || value.trim().length > 500) {
    return billingInputError(`${label} must contain 1 to 500 characters.`);
  }
  return value.trim();
}

export function billingMoney(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d{1,19}$/.test(value)) {
    const amount = BigInt(value);
    if (amount >= -9223372036854775808n && amount <= 9223372036854775807n) return amount;
  }
  return billingInputError("Enter a whole VND amount.");
}

export function billingPaymentInput(input: Record<string, unknown>, now: Date): {
  method: PaymentMethod; paidAt: Date; amount: bigint; note: string | null;
} {
  const method = input.method;
  if (method !== "CASH" && method !== "BANK_TRANSFER") return billingInputError("Choose Cash or Bank transfer.");
  const rawDate = input.paidAt;
  const paidAt = isIsoDate(rawDate) ? vietnamMidnight(toDbDate(rawDate)) :
    typeof rawDate === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(rawDate) && isIsoDate(rawDate.slice(0, 10))
      ? new Date(rawDate) : new Date(NaN);
  if (!Number.isFinite(+paidAt) || paidAt > now) return billingInputError("Choose a valid payment date that is not in the future.");
  const amount = billingMoney(input.amount);
  const note = billingText(input.note, "Payment note", false);
  return { method, paidAt, amount, note };
}

export function billingScope(policy: TuitionPolicy, input: Record<string, unknown>) {
  if (policy === "FIXED_MONTHLY") return billingMonth(input.month);
  if (policy === "FIXED_COURSE_FEE" || policy === "ONE_TIME_WORKSHOP_FEE") return null;
  return billingDateRange(input.startsOn, input.endsOn);
}

export function sessionCharge(policy: TuitionPolicy, input: {
  status: LessonStatus;
  attendance: AttendanceStatus;
  billabilityOverride: boolean | null;
  claimed: boolean;
  prepaid: boolean;
  startsAt: Date;
  endsAt: Date;
  rate: bigint | null;
  now: Date;
}) {
  const durationMs = BigInt(+input.endsAt - +input.startsAt);
  const minutes = Number(durationMs) / 60000;
  const quantity = policy === "HOURLY" ? minutes / 60 : 1;
  const pending = input.status !== "CANCELLED" && input.endsAt <= input.now && input.attendance === "PENDING";
  let exclusion: string | null = null;
  if (input.status === "CANCELLED") exclusion = "CANCELLED";
  else if (input.claimed) exclusion = "ALREADY_BILLED";
  else if (input.prepaid) exclusion = "PREPAID";
  else if (pending) exclusion = "ATTENDANCE_PENDING";
  else if (input.status !== "COMPLETED" || input.endsAt > input.now) exclusion = "NOT_COMPLETED";
  else if (input.billabilityOverride === false) exclusion = "MARKED_NON_BILLABLE";
  else if (input.billabilityOverride !== true && policy === "PER_ATTENDED_SESSION" && input.attendance !== "PRESENT") exclusion = "NOT_ATTENDED";
  else if (input.billabilityOverride !== true && policy === "PER_SESSION" && input.attendance === "ABSENT") exclusion = "EXCUSED_ABSENCE";

  if (exclusion) return { amount: 0n, minutes, quantity, exclusion, pending };
  if (input.rate === null) throw new ServiceError(409, "NO_PRICING", "A completed lesson is missing its frozen rate.");
  // Round each hourly line half up at 1,000 VND, before adding adjustments.
  const amount = policy === "HOURLY"
    ? (input.rate * durationMs + 1800000000n) / 3600000000n * 1000n
    : input.rate;
  return { amount, minutes, quantity, exclusion: null, pending };
}

export function vietnamMidnight(date: Date) {
  return new Date(`${fromDbDate(date)}T00:00:00+07:00`);
}
