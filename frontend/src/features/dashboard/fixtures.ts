import { addDays, pad2, toISO } from "../../lib/date";
import type { DashboardLesson, DashboardStats, Trends, UnpaidBill } from "./types";

export const MOCK_STATS: DashboardStats = {
  activeStudents: 24,
  attendanceRate: 0.92,
  billedRevenue: 18_400_000,
  unpaidCount: 5,
  unpaidAmount: 6_250_000,
};

/**
 * Lessons from today through the next few days, with dates relative to `now`.
 * The ids and class ids match the attendance mock, so "Take attendance" opens a real roster.
 */
export function mockLessons(now: Date): DashboardLesson[] {
  const day = (n: number) => toISO(addDays(now, n));
  const lesson = (
    id: string,
    classId: string,
    offset: number,
    startTime: string,
    endTime: string,
    className: string,
    studentCount: number,
    status: DashboardLesson["status"] = "scheduled",
  ): DashboardLesson => ({ id, classId, date: day(offset), startTime, endTime, className, studentCount, status });
  return [
    lesson("early", "club", 0, "07:00", "08:00", "Conversation club", 2, "completed"),
    lesson("english", "english-a1", 0, "08:00", "09:00", "English A1", 4),
    lesson("course", "writing", 0, "09:00", "10:00", "Academic writing", 4, "completed"),
    lesson("speaking", "speaking", 0, "11:00", "12:00", "IELTS speaking", 1),
    lesson("piano", "piano", 0, "13:00", "14:00", "Piano practice", 1),
    lesson("math", "algebra", 0, "14:00", "15:00", "Algebra", 1, "cancelled"),
    lesson("unbooked", "speaking", 0, "16:00", "17:00", "IELTS speaking", 1),
    lesson("next", "english-a1", 1, "08:00", "09:00", "English A1", 2),
    lesson("piano-follow-up", "piano", 2, "13:00", "14:00", "Piano practice", 1),
  ];
}

export function mockUnpaidBills(now: Date): UnpaidBill[] {
  const day = (n: number) => toISO(addDays(now, n));
  const month = (offset: number) => {
    const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
  };
  return [
    { id: "b1", studentName: "Linh Pham", className: "English B2", period: month(-1), amount: 1_800_000, dueDate: day(-6) },
    { id: "b2", studentName: "Mai Nguyen", className: "Academic writing", period: month(-1), amount: 1_200_000, dueDate: day(-2) },
    { id: "b3", studentName: "Oliver Le", className: "IELTS speaking", period: month(0), amount: 900_000, dueDate: day(3) },
    { id: "b4", studentName: "Sofia Vu", className: "Piano practice", period: month(0), amount: 1_450_000, dueDate: day(7) },
    { id: "b5", studentName: "Linh Pham", className: "Piano practice", period: month(0), amount: 900_000, dueDate: day(12) },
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
