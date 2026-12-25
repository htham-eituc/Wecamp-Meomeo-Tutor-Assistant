import { addDays, pad2, toISO } from "../../lib/date";
import type { DashboardLesson, DashboardStats, Trends, UnpaidBill } from "./types";

export const MOCK_STATS: DashboardStats = {
  activeStudents: 24,
  attendanceRate: 0.92,
  billedRevenue: 18_400_000,
  unpaidCount: 5,
  unpaidAmount: 6_250_000,
};

/** Lessons from today through the next few days, with dates relative to `now`. */
export function mockLessons(now: Date): DashboardLesson[] {
  const day = (n: number) => toISO(addDays(now, n));
  const lesson = (
    id: string,
    offset: number,
    startTime: string,
    endTime: string,
    className: string,
    studentCount: number,
    status: DashboardLesson["status"] = "scheduled",
  ): DashboardLesson => ({ id, date: day(offset), startTime, endTime, className, studentCount, status });
  return [
    lesson("l1", 0, "08:00", "09:00", "English A1", 4),
    lesson("l2", 0, "10:00", "11:00", "Academic writing", 6),
    lesson("l3", 0, "14:00", "15:00", "Algebra", 3, "cancelled"),
    lesson("l4", 0, "16:00", "17:00", "IELTS speaking", 1),
    lesson("l5", 0, "18:00", "19:30", "English B2", 12),
    lesson("l6", 1, "09:30", "10:30", "English B2", 12),
    lesson("l7", 2, "13:00", "14:00", "Piano practice", 1),
    lesson("l8", 3, "08:00", "09:00", "English A1", 4),
    lesson("l9", 4, "17:00", "18:00", "Conversation club", 8),
  ];
}

export function mockUnpaidBills(now: Date): UnpaidBill[] {
  const day = (n: number) => toISO(addDays(now, n));
  return [
    { id: "b1", studentName: "Linh Pham", amount: 1_800_000, dueDate: day(-6) },
    { id: "b2", studentName: "Mai Nguyen", amount: 1_200_000, dueDate: day(-2) },
    { id: "b3", studentName: "Oliver Le", amount: 900_000, dueDate: day(3) },
    { id: "b4", studentName: "Sofia Vu", amount: 1_450_000, dueDate: day(7) },
    { id: "b5", studentName: "Theo Ho", amount: 900_000, dueDate: day(12) },
  ];
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Fixed numbers, oldest first. The last value matches MOCK_STATS (18.4M billed). */
const REVENUE = [14_200_000, 15_800_000, 13_600_000, 16_900_000, 17_300_000, 18_400_000];

/** The last six months ending this month. Labels come from `now`, the numbers are fixed. */
export function mockTrends(now: Date): Trends {
  const revenueByMonth = REVENUE.map((amount, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (REVENUE.length - 1 - index), 1);
    return { month: `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`, label: MONTH_NAMES[date.getMonth()], amount };
  });
  // Paid, unpaid and overdue add up to this month's 18.4M billed.
  return {
    revenueByMonth,
    paymentStatusThisMonth: { paid: 12_150_000, unpaid: 3_450_000, overdue: 2_800_000 },
  };
}
