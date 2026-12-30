import { parseISO, toISO, toMinutes } from "../../lib/date.ts";
import type { DashboardLesson, LessonPhase, UnpaidBill } from "./types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

function minutesOfDay(now: Date): number {
  return now.getHours() * 60 + now.getMinutes();
}

/** 0.923 becomes "92%". */
export function formatPercent(rate: number): string {
  return `${Math.round((Number(rate) || 0) * 100)}%`;
}

/** Whole days from `now`'s date to `dueDate`. Negative when the date has passed. */
export function daysUntil(dueDate: string, now: Date): number {
  const today = parseISO(now);
  return Math.round((parseISO(dueDate).getTime() - today.getTime()) / DAY_MS);
}

export function formatDueLabel(dueDate: string, now: Date): string {
  const days = daysUntil(dueDate, now);
  if (days < 0) return `Overdue by ${-days} ${-days === 1 ? "day" : "days"}`;
  if (days === 0) return "Due today";
  return `Due in ${days} ${days === 1 ? "day" : "days"}`;
}

export function isOverdue(dueDate: string, now: Date): boolean {
  return daysUntil(dueDate, now) < 0;
}

/** The most overdue bills first, then the soonest due. */
export function topUnpaidBills(bills: UnpaidBill[], now: Date, limit = 3): UnpaidBill[] {
  return [...bills]
    .sort((a, b) => daysUntil(a.dueDate, now) - daysUntil(b.dueDate, now))
    .slice(0, limit);
}

/** Phase of a lesson that is on today's date. */
export function lessonPhase(lesson: DashboardLesson, now: Date): LessonPhase {
  if (lesson.status === "cancelled") return "cancelled";
  if (lesson.status === "completed") return "completed";
  const minutes = minutesOfDay(now);
  if (minutes >= toMinutes(lesson.endTime)) return "awaiting-confirmation";
  if (minutes >= toMinutes(lesson.startTime)) return "in-progress";
  return "upcoming";
}

function byStart(a: DashboardLesson, b: DashboardLesson): number {
  return a.date.localeCompare(b.date) || toMinutes(a.startTime) - toMinutes(b.startTime);
}

/**
 * Today's lessons in time order, and the lessons on later days up to the end of
 * the week (Sunday).
 */
export function splitLessons(
  lessons: DashboardLesson[],
  now: Date,
): { today: DashboardLesson[]; later: DashboardLesson[] } {
  const today = toISO(now);
  const daysToSunday = (7 - now.getDay()) % 7;
  const sunday = toISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysToSunday));
  const sorted = [...lessons].sort(byStart);
  return {
    today: sorted.filter((l) => l.date === today),
    later: sorted.filter((l) => l.date > today && l.date <= sunday),
  };
}

export type AttendanceAction = "take" | "continue";

/**
 * The attendance button shows from the start of today's lesson, and stays after it ends until the
 * tutor confirms it. Not before it starts, and not for cancelled or completed lessons.
 * "continue" once the tutor has already marked someone, otherwise "take".
 */
export function attendanceAction(lesson: DashboardLesson, now: Date): AttendanceAction | null {
  if (lesson.date !== toISO(now)) return null;
  const phase = lessonPhase(lesson, now);
  if (phase !== "in-progress" && phase !== "awaiting-confirmation") return null;
  return lesson.attendanceStarted ? "continue" : "take";
}

/** True when the lesson is open for attendance and marking has not started yet. */
export function canTakeAttendance(lesson: DashboardLesson, now: Date): boolean {
  return attendanceAction(lesson, now) === "take";
}

/** The first of today's lessons that has not finished and is not cancelled. */
export function pickNextLesson(today: DashboardLesson[], now: Date): DashboardLesson | undefined {
  return [...today]
    .sort(byStart)
    .find((l) => {
      const phase = lessonPhase(l, now);
      return phase === "upcoming" || phase === "in-progress";
    });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12" becomes "Dec 2026". */
export function formatPeriod(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && month ? `${month} ${match[1]}` : period;
}

/** "View all 5 bills". */
export function viewAllBillsLabel(count: number): string {
  return `View all ${count} ${count === 1 ? "bill" : "bills"}`;
}

/** The attendance page opens the roster of the lesson named in the URL. */
export function attendanceLessonLink(base: string, lesson: DashboardLesson): string {
  const query = new URLSearchParams({ lessonId: lesson.id, date: lesson.date, classId: lesson.classId });
  return `${base}?${query.toString()}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Tue 12:00" style label for the later-this-week list. */
export function formatLaterLabel(lesson: DashboardLesson): string {
  return `${WEEKDAYS[parseISO(lesson.date).getDay()]} ${lesson.startTime}`;
}
