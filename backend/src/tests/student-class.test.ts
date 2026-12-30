import { test } from "node:test";
import assert from "node:assert/strict";
import { ClassType } from "../generated/prisma/client.js";
import { summarizeSchedule } from "../services/student-class-service.js";

const t = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);

test("groups weekdays that share the same time", () => {
  const summary = summarizeSchedule(ClassType.FIXED_GROUP, [
    { weekday: 2, startTime: t("19:30"), endTime: t("21:00") },
    { weekday: 4, startTime: t("19:30"), endTime: t("21:00") },
  ]);
  assert.equal(summary, "Tue & Thu · 19:30 – 21:00");
});

test("lists each day when times differ", () => {
  const summary = summarizeSchedule(ClassType.FIXED_GROUP, [
    { weekday: 1, startTime: t("18:00"), endTime: t("19:00") },
    { weekday: 3, startTime: t("20:00"), endTime: t("21:00") },
  ]);
  assert.equal(summary, "Mon 18:00–19:00, Wed 20:00–21:00");
});

test("flexible private classes are booked from open slots", () => {
  assert.equal(summarizeSchedule(ClassType.FLEXIBLE_PRIVATE, []), "Flexible · Book available slots");
});

test("a class without a schedule says so", () => {
  assert.equal(summarizeSchedule(ClassType.COURSE, []), "No fixed weekly schedule");
});
