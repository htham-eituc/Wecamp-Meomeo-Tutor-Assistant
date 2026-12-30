import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatDueLabel,
  attendanceAction,
  attendanceLessonLink,
  canTakeAttendance,
  formatLaterLabel,
  formatPercent,
  formatPeriod,
  lessonPhase,
  pickNextLesson,
  splitLessons,
  topUnpaidBills,
  viewAllBillsLabel,
} from "../src/features/dashboard/logic.ts";
import type { DashboardLesson } from "../src/features/dashboard/types.ts";

// Wednesday 2026-12-23, 10:30 local time.
const now = new Date(2026, 11, 23, 10, 30);

function lesson(id: string, date: string, startTime: string, endTime: string, status: DashboardLesson["status"] = "scheduled"): DashboardLesson {
  return { id, classId: "class-" + id, date, startTime, endTime, className: id, studentCount: 2, status };
}

test("formatPercent rounds to a whole percent", () => {
  assert.equal(formatPercent(0.923), "92%");
  assert.equal(formatPercent(1), "100%");
  assert.equal(formatPercent(Number.NaN), "0%");
});

test("formatDueLabel words overdue, today and future dates", () => {
  assert.equal(formatDueLabel("2026-12-17", now), "Overdue by 6 days");
  assert.equal(formatDueLabel("2026-12-22", now), "Overdue by 1 day");
  assert.equal(formatDueLabel("2026-12-23", now), "Due today");
  assert.equal(formatDueLabel("2026-12-24", now), "Due in 1 day");
  assert.equal(formatDueLabel("2026-12-30", now), "Due in 7 days");
});

test("topUnpaidBills puts the most overdue first and keeps three", () => {
  const bill = (id: string, dueDate: string) => ({ id, studentName: id, className: "Class", period: "2026-12", amount: 1, dueDate });
  const top = topUnpaidBills(
    [bill("c", "2026-12-30"), bill("a", "2026-12-17"), bill("d", "2027-01-05"), bill("b", "2026-12-25")],
    now,
  );
  assert.deepEqual(top.map((b) => b.id), ["a", "b", "c"]);
});

test("lessonPhase uses the clock and the lesson status", () => {
  assert.equal(lessonPhase(lesson("a", "2026-12-23", "08:00", "09:00"), now), "awaiting-confirmation");
  assert.equal(lessonPhase(lesson("a2", "2026-12-23", "08:00", "09:00", "completed"), now), "completed");
  assert.equal(lessonPhase(lesson("b", "2026-12-23", "10:00", "11:00"), now), "in-progress");
  assert.equal(lessonPhase(lesson("c", "2026-12-23", "14:00", "15:00"), now), "upcoming");
  assert.equal(lessonPhase(lesson("d", "2026-12-23", "14:00", "15:00", "cancelled"), now), "cancelled");
});

test("pickNextLesson skips finished and cancelled lessons", () => {
  const today = [
    lesson("done", "2026-12-23", "08:00", "09:00"),
    lesson("called-off", "2026-12-23", "10:00", "11:00", "cancelled"),
    lesson("later", "2026-12-23", "16:00", "17:00"),
    lesson("soon", "2026-12-23", "12:00", "13:00"),
  ];
  assert.equal(pickNextLesson(today, now)?.id, "soon");
  assert.equal(pickNextLesson([today[0], today[1]], now), undefined);
});

test("pickNextLesson counts a lesson in progress as next", () => {
  const today = [lesson("now", "2026-12-23", "10:00", "11:00"), lesson("after", "2026-12-23", "14:00", "15:00")];
  assert.equal(pickNextLesson(today, now)?.id, "now");
});

test("splitLessons separates today from later days up to Sunday", () => {
  const { today, later } = splitLessons(
    [
      lesson("fri", "2026-12-25", "09:00", "10:00"),
      lesson("t2", "2026-12-23", "15:00", "16:00"),
      lesson("t1", "2026-12-23", "09:00", "10:00"),
      lesson("sun", "2026-12-27", "09:00", "10:00"),
      lesson("next-week", "2026-12-28", "09:00", "10:00"),
      lesson("past", "2026-12-22", "09:00", "10:00"),
    ],
    now,
  );
  assert.deepEqual(today.map((l) => l.id), ["t1", "t2"]);
  assert.deepEqual(later.map((l) => l.id), ["fri", "sun"]);
});

test("splitLessons on a Sunday has no later lessons this week", () => {
  const sunday = new Date(2026, 11, 27, 9, 0);
  const { later } = splitLessons([lesson("mon", "2026-12-28", "09:00", "10:00")], sunday);
  assert.deepEqual(later, []);
});

test("formatLaterLabel shows the weekday and start time", () => {
  assert.equal(formatLaterLabel(lesson("x", "2026-12-25", "09:30", "10:30")), "Fri 09:30");
});

test("formatPeriod turns yyyy-mm into a short month and year", () => {
  assert.equal(formatPeriod("2026-12"), "Dec 2026");
  assert.equal(formatPeriod("2027-01"), "Jan 2027");
  assert.equal(formatPeriod("not a month"), "not a month");
});

test("viewAllBillsLabel includes the count", () => {
  assert.equal(viewAllBillsLabel(5), "View all 5 bills");
  assert.equal(viewAllBillsLabel(1), "View all 1 bill");
});

test("attendanceLessonLink opens the lesson's roster on the attendance page", () => {
  const link = attendanceLessonLink("/tutor/attendance", lesson("english", "2026-12-23", "08:00", "09:00"));
  assert.equal(link, "/tutor/attendance?lessonId=english&date=2026-12-23&classId=class-english");
});

test("canTakeAttendance follows the lesson's phase on today's date", () => {
  const today = lesson("a", "2026-12-23", "11:00", "12:00");
  const at = (h: number, m: number) => new Date(2026, 11, 23, h, m);
  assert.equal(canTakeAttendance(today, at(10, 59)), false, "one minute before start");
  assert.equal(canTakeAttendance(today, at(11, 0)), true, "at start");
  assert.equal(canTakeAttendance(today, at(11, 59)), true, "one minute before end");
  assert.equal(canTakeAttendance(today, at(12, 0)), true, "at end, awaiting confirmation");
  assert.equal(canTakeAttendance(today, at(18, 0)), true, "still awaiting confirmation later in the day");
});

test("canTakeAttendance is false for cancelled, completed, started-marking and other-day lessons", () => {
  const during = new Date(2026, 11, 23, 11, 30);
  assert.equal(canTakeAttendance(lesson("c", "2026-12-23", "11:00", "12:00", "cancelled"), during), false);
  assert.equal(canTakeAttendance(lesson("d", "2026-12-23", "11:00", "12:00", "completed"), during), false);
  assert.equal(canTakeAttendance({ ...lesson("e", "2026-12-23", "11:00", "12:00"), attendanceStarted: true }, during), false);
  assert.equal(canTakeAttendance(lesson("f", "2026-12-24", "11:00", "12:00"), during), false);
});

test("attendanceAction offers Continue once marking has started, in progress or after the lesson", () => {
  const started = { ...lesson("g", "2026-12-23", "11:00", "12:00"), attendanceStarted: true };
  assert.equal(attendanceAction(started, new Date(2026, 11, 23, 10, 59)), null, "not before it starts");
  assert.equal(attendanceAction(started, new Date(2026, 11, 23, 11, 30)), "continue", "in progress");
  assert.equal(attendanceAction(started, new Date(2026, 11, 23, 15, 0)), "continue", "awaiting confirmation");
  assert.equal(attendanceAction(lesson("h", "2026-12-23", "11:00", "12:00"), new Date(2026, 11, 23, 11, 30)), "take");
  assert.equal(attendanceAction({ ...started, status: "completed" }, new Date(2026, 11, 23, 11, 30)), null);
  assert.equal(attendanceAction({ ...started, status: "cancelled" }, new Date(2026, 11, 23, 11, 30)), null);
});
