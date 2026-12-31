import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attendanceRate, currentMonth, lastMonths, localDate, localTime, money, paymentSplit, remainingWeek, startOfDay, todayDbDate,
} from "../services/dashboard-rules.js";

const iso = (date: Date) => date.toISOString();

test("a late evening in UTC is already the next day, and month, in Vietnam", () => {
  const now = new Date("2026-12-31T18:00:00Z");
  assert.equal(localDate(now), "2027-01-01");
  assert.equal(localTime(now), "01:00");
  assert.equal(iso(todayDbDate(now)), "2027-01-01T00:00:00.000Z");
  const month = currentMonth(now);
  assert.equal(month.month, "2027-01");
  assert.equal(month.label, "Jan");
  assert.equal(iso(month.start), "2026-12-31T17:00:00.000Z");
  assert.equal(iso(month.end), "2027-01-31T17:00:00.000Z");
});

test("a time just before Vietnam midnight stays in the old month", () => {
  const now = new Date("2026-12-31T16:59:00Z");
  assert.equal(currentMonth(now).month, "2026-12");
  assert.equal(iso(currentMonth(now).end), "2026-12-31T17:00:00.000Z");
  assert.equal(iso(startOfDay(now)), "2026-12-30T17:00:00.000Z");
});

test("the last 6 months are oldest first, cross the year and include months without bills", () => {
  const months = lastMonths(new Date("2027-02-10T03:00:00Z"));
  assert.deepEqual(months.map((m) => m.month), ["2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02"]);
  assert.deepEqual(months.map((m) => m.label), ["Sep", "Oct", "Nov", "Dec", "Jan", "Feb"]);
  for (let i = 1; i < months.length; i++) assert.equal(+months[i].start, +months[i - 1].end);
  assert.equal(+months[5].start, +currentMonth(new Date("2027-02-10T03:00:00Z")).start);
});

test("the remaining week runs from today to the end of Sunday", () => {
  // Wednesday 30 Dec 2026, Vietnam: the week ends before Monday 4 Jan.
  const wednesday = remainingWeek(new Date("2026-12-30T05:00:00Z"));
  assert.equal(iso(wednesday.start), "2026-12-29T17:00:00.000Z");
  assert.equal(iso(wednesday.end), "2027-01-03T17:00:00.000Z");
  // On Sunday only today is left.
  const sunday = remainingWeek(new Date("2027-01-03T05:00:00Z"));
  assert.equal(iso(sunday.start), "2027-01-02T17:00:00.000Z");
  assert.equal(iso(sunday.end), "2027-01-03T17:00:00.000Z");
  // Monday morning in Vietnam is still Sunday evening in UTC, but already a new week.
  const monday = remainingWeek(new Date("2027-01-03T18:00:00Z"));
  assert.equal(iso(monday.end), "2027-01-10T17:00:00.000Z");
});

test("the attendance rate ignores pending marks and is 0 when nobody was marked", () => {
  assert.equal(attendanceRate({ PRESENT: 6, ABSENT: 2, NO_SHOW: 2, PENDING: 40 }), 0.6);
  assert.equal(attendanceRate({ PRESENT: 5 }), 1);
  assert.equal(attendanceRate({ ABSENT: 3 }), 0);
  assert.equal(attendanceRate({}), 0);
  assert.equal(attendanceRate({ PENDING: 9 }), 0);
});

test("money turns BigInt and null into numbers, and the payment split keeps every total", () => {
  assert.equal(money(1_500_000n), 1_500_000);
  assert.equal(money(null), 0);
  const split = paymentSplit({ paid: 600_000n, overdue: 300_000n, notDue: 100_000n });
  assert.deepEqual(split, { paid: 600_000, unpaid: 100_000, overdue: 300_000 });
  assert.equal(split.paid + split.unpaid + split.overdue, 1_000_000);
  assert.deepEqual(paymentSplit({ paid: null, overdue: null, notDue: null }), { paid: 0, unpaid: 0, overdue: 0 });
});
