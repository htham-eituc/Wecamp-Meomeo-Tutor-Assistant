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
  // Today's lessons sit around the current time, so every state can be seen at any hour:
  // finished and confirmed, ended and still unmarked, ended and being marked, in progress, upcoming, cancelled.
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const anchor = nowMinutes - (nowMinutes % 5);
  const clock = (minutes: number) => `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
  const todaysLessons = (): DashboardLesson[] =>
    [
      { from: -420, to: -360, id: "early", classId: "club", name: "Conversation club", students: 2, status: "completed" as const },
      { from: -300, to: -240, id: "english", classId: "english-a1", name: "English A1", students: 4, started: true },
      { from: -180, to: -120, id: "course", classId: "writing", name: "Academic writing", students: 4 },
      { from: -30, to: 30, id: "speaking", classId: "speaking", name: "IELTS speaking", students: 1 },
      { from: 60, to: 120, id: "piano", classId: "piano", name: "Piano practice", students: 1 },
      { from: 150, to: 210, id: "math", classId: "algebra", name: "Algebra", students: 1, status: "cancelled" as const },
      { from: 240, to: 300, id: "unbooked", classId: "speaking", name: "IELTS speaking", students: 1 },
    ]
      // Near midnight the lessons that would fall outside today are left out.
      .filter((item) => anchor + item.from >= 0 && anchor + item.to <= 24 * 60 - 1)
      .map((item) => ({
        ...lesson(item.id, item.classId, 0, clock(anchor + item.from), clock(anchor + item.to), item.name, item.students, item.status),
        ...(item.started ? { attendanceStarted: true } : {}),
      }));
  return [
    ...todaysLessons(),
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
