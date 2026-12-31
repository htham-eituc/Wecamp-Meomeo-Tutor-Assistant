import { toDbDate } from "./enrollment-rules.js";

/** Vietnam is UTC+7 all year, so "local" means shifting by a fixed offset. */
const VIETNAM_OFFSET_MS = 7 * 3600000;
const DAY_MS = 86400000;
const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shifted(date: Date) {
  return new Date(+date + VIETNAM_OFFSET_MS);
}

/** The Vietnam calendar date as yyyy-mm-dd. */
export function localDate(date: Date) {
  return shifted(date).toISOString().slice(0, 10);
}

/** The Vietnam clock time as HH:mm. */
export function localTime(date: Date) {
  return shifted(date).toISOString().slice(11, 16);
}

/** Today's Vietnam date as the UTC-midnight Date that `@db.Date` columns are compared with. */
export function todayDbDate(now: Date) {
  return toDbDate(localDate(now));
}

/** Midnight, Vietnam time, at the start of the day that contains `date`. */
export function startOfDay(date: Date) {
  const day = shifted(date);
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) - VIETNAM_OFFSET_MS);
}

/** Midnight, Vietnam time, on the first day of a month. `month` is 1-12; values outside roll over. */
function monthStart(year: number, month: number) {
  return new Date(Date.UTC(year, month - 1, 1) - VIETNAM_OFFSET_MS);
}

export type MonthRange = { month: string; label: string; start: Date; end: Date };

function monthAt(year: number, month: number): MonthRange {
  const first = monthStart(year, month);
  const parts = shifted(first);
  const y = parts.getUTCFullYear();
  const m = parts.getUTCMonth();
  return {
    month: `${y}-${String(m + 1).padStart(2, "0")}`,
    label: MONTH_LABELS[m],
    start: first,
    end: monthStart(year, month + 1),
  };
}

/** The Vietnam calendar month that contains `now`; `end` is exclusive. */
export function currentMonth(now: Date): MonthRange {
  const day = shifted(now);
  return monthAt(day.getUTCFullYear(), day.getUTCMonth() + 1);
}

/** The last `count` months, oldest first; the last one is the current month. Empty months are still listed. */
export function lastMonths(now: Date, count = 6): MonthRange[] {
  const day = shifted(now);
  const year = day.getUTCFullYear();
  const month = day.getUTCMonth() + 1;
  return Array.from({ length: count }, (_, index) => monthAt(year, month - (count - 1 - index)));
}

/** From the start of today to the end of this week (Sunday). `end` is exclusive: Monday 00:00. */
export function remainingWeek(now: Date) {
  const start = startOfDay(now);
  const weekday = shifted(now).getUTCDay();
  const daysLeft = weekday === 0 ? 1 : 8 - weekday;
  return { start, end: new Date(+start + daysLeft * DAY_MS) };
}

/** PRESENT / (PRESENT + ABSENT + NO_SHOW), 0 to 1. Pending marks are ignored. 0 when nothing has been marked. */
export function attendanceRate(counts: Partial<Record<"PRESENT" | "ABSENT" | "NO_SHOW" | "PENDING", number>>) {
  const present = counts.PRESENT ?? 0;
  const marked = present + (counts.ABSENT ?? 0) + (counts.NO_SHOW ?? 0);
  return marked === 0 ? 0 : present / marked;
}

/** Aggregate totals arrive as BigInt or null. The API sends plain numbers (VND is far below 2^53). */
export function money(value: bigint | null | undefined) {
  return Number(value ?? 0n);
}

/** Paid, overdue and not-yet-due totals of the same bills, so that the three always add up to what was billed. */
export function paymentSplit(totals: { paid: bigint | null; overdue: bigint | null; notDue: bigint | null }) {
  return { paid: money(totals.paid), unpaid: money(totals.notDue), overdue: money(totals.overdue) };
}
