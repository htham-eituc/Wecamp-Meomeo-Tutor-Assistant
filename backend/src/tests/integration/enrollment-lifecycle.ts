// Run explicitly with tsx on a fresh migrated WM-54 test cluster. Fixtures commit locally.
import express from "express";
import { once } from "node:events";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { after, test } from "node:test";
import type { ClassType, TuitionPolicy } from "../../generated/prisma/client.js";

const host = process.env.WM54_PG_DIR ?? "";
assert.equal(process.env.ATTENDANCE_TEST_MODE, "disposable-local");
assert.match(host, /^\/tmp\/wm54-pg-[a-zA-Z0-9]{6}$/);
assert.equal(realpathSync(host), host);
assert.equal(statSync(host).mode & 0o077, 0);
assert.equal(statSync(host).uid, process.getuid?.());
assert.ok(statSync(host + "/.s.PGSQL.55454").isSocket());
Object.assign(process.env, {
  DATABASE_URL: "postgresql://wm54_test@127.0.0.1:55454/attendance_test?host=" + encodeURIComponent(host),
  SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_PUBLISHABLE_KEY: "fixture",
  PORT: "4000", CLIENT_ORIGIN: "http://127.0.0.1:1",
});
const { prisma: db } = await import("../../config/prisma.js");
after(() => db.$disconnect());
assert.deepEqual(await db.$queryRaw`SELECT current_database() AS db, current_user AS actor,
  current_setting('data_directory') AS dir, inet_server_addr()::text AS addr`,
  [{ db: "attendance_test", actor: "wm54_test", dir: host + "/data", addr: null }]);

const { createEnrollment, updateEnrollment } = await import("../../services/enrollment-service.js");
const { enrollInClass } = await import("../../services/student-class-service.js");
const { updateStudent } = await import("../../services/student-service.js");
const { studentPortalService } = await import("../../services/student-portal-service.js");
const { schedulingService } = await import("../../services/scheduling-service.js");
const { createAttendanceService, archiveBlockers } = await import("../../services/attendance-service.js");
const { createBillingService } = await import("../../services/billing-service.js");
const { pricingDay } = await import("../../services/pricing-service.js");
const { syncFutureRoster } = await import("../../services/participation.js");
const attendance = createAttendanceService(db);
const today = pricingDay();
const date = (offset: number) => new Date(+today + offset * 86400000);
const iso = (offset: number) => date(offset).toISOString().slice(0, 10);
const hour = 3600000;

async function actor(role: "TUTOR" | "STUDENT") {
  const id = randomUUID();
  await db.$executeRaw`INSERT INTO auth.users (id) VALUES (${id}::uuid)`;
  await db.appUser.create({ data: { id, role, fullName: "Test " + role } });
  return id;
}

async function fixture(classType: ClassType = "FIXED_GROUP", tuitionPolicy: TuitionPolicy = "PER_ATTENDED_SESSION") {
  const tutorId = await actor("TUTOR");
  const userId = await actor("STUDENT");
  const { id: studentId } = await db.student.create({ data: { tutorId, fullName: "An",
    access: { create: { userId, accessType: "SELF" } } } });
  const addClass = async (name: string) => (await db.class.create({ data: {
    name, tutorId, classType, tuitionPolicy, status: "PUBLISHED", selfEnrollmentEnabled: true,
    capacity: classType === "FIXED_PRIVATE" ? 1 : null, plannedSessionCount: classType === "COURSE" ? 1 : null,
  } })).id;
  const classId = await addClass("Test class");
  const price = (id = classId, enrollmentId: string | null = null) => db.pricingTerm.create({ data: {
    classId: id, createdByUserId: tutorId, amount: enrollmentId ? 80000n : 100000n, effectiveFrom: date(-60), enrollmentId,
  } });
  const lesson = (offset: number, status: "SCHEDULED" | "COMPLETED" | "CANCELLED" = "SCHEDULED",
    selected = false, id = classId, start = date(offset)) => db.lessonSession.create({ data: {
    classId: id, tutorId, startsAt: start, endsAt: new Date(+start + hour), status,
    cancellationReason: status === "CANCELLED" ? "Test" : null,
    rosterMode: selected ? "SELECTED_PARTICIPANTS" : "CLASS_ROSTER",
  } });
  const enroll = (start = 0, end?: number, id = classId) => createEnrollment(tutorId, studentId,
    { classId: id, startsOn: iso(start), endsOn: end === undefined ? null : iso(end) });
  const archive = () => updateStudent(tutorId, studentId, { status: "ARCHIVED", fullName: "Updated" });
  const restore = () => updateStudent(tutorId, studentId, { status: "ACTIVE" });
  return { tutorId, studentId, userId, classId, addClass, price, lesson, enroll, archive, restore };
}

test("late backdated enrollment creates only the three eligible future participants across all views", async () => {
  const f = await fixture();
  await f.price();
  await f.lesson(-8, "COMPLETED");
  await f.lesson(-5, "COMPLETED");
  await f.lesson(-2);
  await f.lesson(0, "SCHEDULED", false, f.classId, new Date(Date.now() - 1000));
  const future = await Promise.all([2, 5, 10].map(n => f.lesson(n)));
  await f.lesson(6, "CANCELLED");
  await f.lesson(7, "SCHEDULED", true);
  await f.lesson(11);
  const e = await f.enroll(-10, 10);
  const rows = await db.lessonParticipant.findMany({ where: { enrollmentId: e.id } });
  assert.deepEqual(rows.map(r => r.lessonSessionId).sort(), future.map(l => l.id).sort());
  assert.ok(rows.every(r => r.attendanceStatus === "PENDING" && r.unitRateSnapshot === 100000n));
  await assert.rejects(f.enroll(-10, 10), { code: "ENROLLMENT_OVERLAP" });
  assert.equal((await studentPortalService.lessons(f.userId, {})).items.length, 3);
  const calendar = await schedulingService.list(f.tutorId, iso(-10), iso(12));
  assert.equal(calendar.items.flatMap(i => i.participants).length, 3);
  for (const item of calendar.items) {
    assert.equal((await attendance.detail(f.tutorId, item.id)).progress.total, item.participants.length);
  }
  assert.equal(await db.bill.count({ where: { enrollmentId: e.id } }), 0);
  assert.equal(await db.prepaidSessionLedger.count({ where: { enrollmentId: e.id } }), 0);
});

test("self enrollment, date extension, override, shortening and repeated extension preserve participant ids", async () => {
  const f = await fixture();
  await f.price();
  const first = await f.lesson(2);
  await enrollInClass(f.userId, "An", f.classId);
  const e = await db.enrollment.findFirstOrThrow({ where: { classId: f.classId } });
  const original = await db.lessonParticipant.findFirstOrThrow({ where: { enrollmentId: e.id } });
  assert.equal(original.lessonSessionId, first.id);
  const change = (end: number) => updateEnrollment(f.tutorId, e.id, { startsOn: iso(0), endsOn: iso(end) });
  await change(2);
  await f.price(f.classId, e.id);
  const next = await f.lesson(3);
  await change(3);
  const added = await db.lessonParticipant.findFirstOrThrow({ where: { lessonSessionId: next.id } });
  assert.equal(added.unitRateSnapshot, 80000n);
  await db.lessonParticipant.update({ where: { id: added.id }, data: { note: "Keep" } });
  await change(2);
  assert.equal((await attendance.detail(f.tutorId, next.id)).progress.total, 0);
  assert.equal((await studentPortalService.lessons(f.userId, {})).items.length, 1);
  await change(3);
  assert.equal((await attendance.detail(f.tutorId, next.id)).participants[0].participantId, added.id);
  assert.equal((await db.lessonParticipant.findUniqueOrThrow({ where: { id: original.id } })).unitRateSnapshot, 100000n);
});

test("missing pricing rolls back enrollment and notification", async () => {
  const f = await fixture();
  await f.lesson(1);
  await assert.rejects(f.enroll(), { code: "NO_PRICING" });
  assert.equal(await db.enrollment.count({ where: { classId: f.classId } }), 0);
});

test("archive validates virtual and stored pending rows across classes, exact boundaries and ownership", async () => {
  const f = await fixture();
  const second = await f.addClass("Other");
  for (const [i, classId] of [f.classId, second].entries()) {
    await f.price(classId);
    const enrollment = await db.enrollment.create({ data: { studentId: f.studentId, classId, startsOn: date(-7), createdAt: date(-7) } });
    const lesson = await f.lesson(i - 4, "SCHEDULED", false, classId);
    if (i) await db.lessonParticipant.create({ data: { lessonSessionId: lesson.id, enrollmentId: enrollment.id, unitRateSnapshot: 100000n } });
  }
  const at = (time: Date) => archiveBlockers(db, f.tutorId, f.studentId, time);
  assert.equal((await at(date(-4)))[0].ongoing, true);
  assert.equal((await at(new Date(+date(-4) + hour)))[0].ongoing, false);
  await assert.rejects(f.archive(), (e: { code: string; lessons: unknown[] }) => e.code === "ATTENDANCE_PENDING" && e.lessons.length === 2);
  await assert.rejects(updateStudent(randomUUID(), f.studentId, { status: "ARCHIVED" }), { code: "NOT_FOUND" });
  assert.equal((await db.student.findUniqueOrThrow({ where: { id: f.studentId } })).fullName, "An");
  assert.equal(await db.lessonParticipant.count({ where: { enrollment: { studentId: f.studentId } } }), 1);
});

test("archive is idempotent, preserves past claims, cancels future enrollment and permits explicit return", async () => {
  const f = await fixture();
  await f.price();
  const ended = await f.enroll(-20, -15);
  const past = await f.lesson(-2, "COMPLETED");
  const later = await f.lesson(1);
  await f.lesson(12);
  const active = await f.enroll(-10, 5);
  const future = await f.enroll(10, 20);
  const saved = await db.lessonParticipant.create({ data: { lessonSessionId: past.id, enrollmentId: active.id,
    attendanceStatus: "PRESENT", unitRateSnapshot: 100000n, note: "Preserve" } });
  const scope = { classId: f.classId, startsOn: iso(-4), endsOn: iso(3) };
  const billing = createBillingService(db, () => new Date(+date(5)));
  const before = await billing.preview(f.tutorId, scope);
  assert.equal(before.attendancePending, true);
  await assert.rejects(billing.issue(f.tutorId, { ...scope, revision: before.revision }), { code: "ATTENDANCE_PENDING" });
  const byId = (id: string) => db.enrollment.findUniqueOrThrow({ where: { id } });
  const old = await byId(ended.id);
  await f.archive();
  const cutoff = await byId(active.id);
  assert.ok(cutoff.participationEndsAt);
  assert.deepEqual(cutoff.endsOn, today);
  const cancelled = await byId(future.id);
  assert.ok(cancelled.cancelledAt);
  assert.deepEqual([cancelled.startsOn, cancelled.endsOn], [date(10), date(20)]);
  await f.archive();
  assert.deepEqual(await byId(active.id), cutoff);
  assert.deepEqual(await byId(future.id), cancelled);
  assert.deepEqual(await byId(ended.id), old);
  assert.equal((await attendance.detail(f.tutorId, later.id)).progress.total, 0);
  const original = await attendance.detail(f.tutorId, past.id);
  await assert.rejects(attendance.save(f.tutorId, past.id, { revision: original.revision, delivered: true,
    participants: [{ participantId: saved.id, attendanceStatus: "PENDING" }] }), { code: "ARCHIVED_STUDENT" });
  await assert.rejects(enrollInClass(f.userId, "An", f.classId), { code: "STUDENT_ARCHIVED" });
  const result = await billing.preview(f.tutorId, scope);
  assert.equal(result.attendancePending, false);
  assert.equal(result.rows[0].subtotal, 100000n);
  assert.equal(result.rows[0].lessons.length, 1);
  await billing.issue(f.tutorId, { ...scope, revision: result.revision });
  const bills = () => db.bill.findMany({ where: { enrollmentId: active.id }, include: { items: true, payment: true } });
  const history = await bills();
  assert.equal(history.length, 1);
  await f.restore();
  assert.deepEqual(await byId(active.id), cutoff);
  assert.deepEqual(await byId(future.id), cancelled);
  assert.equal((await studentPortalService.lessons(f.userId, {})).items.length, 1);
  await assert.rejects(f.enroll(0), { code: "ENROLLMENT_OVERLAP" });
  await assert.rejects(updateEnrollment(f.tutorId, future.id, { startsOn: iso(1) }), { code: "ENROLLMENT_CLOSED" });
  const again = await f.enroll(1);
  assert.equal((await attendance.detail(f.tutorId, later.id)).participants[0].enrollmentId, again.id);
  assert.deepEqual(await bills(), history);
  assert.deepEqual(await db.lessonParticipant.findUnique({ where: { id: saved.id } }), saved);
  assert.equal(await db.prepaidSessionLedger.count({ where: { enrollmentId: again.id } }), 0);
});

test("cancelled enrollment frees a seat and overlapping inserts still have one winner", async () => {
  const f = await fixture();
  await f.price();
  await db.class.update({ where: { id: f.classId }, data: { capacity: 1 } });
  await f.enroll(2);
  await f.archive();
  await f.restore();
  const input = { studentId: f.studentId, classId: f.classId, startsOn: date(2), endsOn: date(3) };
  const insert = () => db.enrollment.create({ data: input });
  const results = await Promise.allSettled([insert(), insert()]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  await assert.rejects(db.enrollment.create({ data: { ...input, startsOn: date(3) } }), /enrollment_no_overlap|23P01/);
  await assert.rejects(db.enrollment.create({ data: { ...input, startsOn: date(4) } }), /enrollments_dates_check|23514/);
  await f.enroll(4);
});

test("private cancellation retains participants and never restores the lesson or prepaid balance", async () => {
  const f = await fixture("FIXED_PRIVATE", "HOURLY");
  await f.price();
  const lesson = await f.lesson(2);
  const e = await f.enroll();
  const entry = await db.prepaidSessionLedger.create({ data: { enrollmentId: e.id, createdByUserId: f.tutorId,
    reason: "OPENING_BALANCE", deltaSessions: 3 } });
  await f.archive();
  await f.archive();
  assert.equal(await db.notificationOutbox.count({
    where: { dedupeKey: "schedule:" + f.tutorId + ":archive:" + lesson.id },
  }), 1);
  await f.restore();
  const again = await f.enroll(1);
  assert.equal((await db.lessonSession.findUniqueOrThrow({ where: { id: lesson.id } })).status, "CANCELLED");
  assert.equal(await db.lessonParticipant.count({ where: { lessonSessionId: lesson.id } }), 1);
  assert.deepEqual(await db.prepaidSessionLedger.findMany({ where: { enrollmentId: e.id } }), [entry]);
  assert.equal(await db.prepaidSessionLedger.count({ where: { enrollmentId: again.id } }), 0);
});

test("concurrent scheduling, enrollment and archive never leave a visible archived student", async () => {
  const f = await fixture();
  await f.price();
  const schedule = (day: number) => schedulingService.create(f.tutorId, f.classId, {
    requestId: randomUUID(), date: iso(day), start: "09:00", end: "10:00",
  });
  const [e] = await Promise.all([f.enroll(), schedule(2)]);
  assert.equal(await db.lessonParticipant.count({ where: { enrollmentId: e.id } }), 1);
  const other = await f.addClass("Another class");
  await f.price(other);
  const [archived, scheduled, enrollment] = await Promise.allSettled([f.archive(), schedule(3), f.enroll(1, 4, other)]);
  if (archived.status === "rejected") throw archived.reason;
  if (scheduled.status === "rejected") throw scheduled.reason;
  assert.equal(archived.status, "fulfilled");
  assert.equal(scheduled.status, "fulfilled");
  if (enrollment.status === "rejected") assert.equal(enrollment.reason.code, "STUDENT_ARCHIVED");
  assert.equal(await db.enrollment.count({ where: { studentId: f.studentId, participationEndsAt: null, cancelledAt: null } }), 0);
  assert.equal((await studentPortalService.lessons(f.userId, {})).items.length, 0);
});

for (const [kind, policy] of [["COURSE", "FIXED_COURSE_FEE"], ["WORKSHOP", "ONE_TIME_WORKSHOP_FEE"],
  ["FIXED_GROUP", "FIXED_MONTHLY"], ["FLEXIBLE_PRIVATE", "HOURLY"]] as const) {
  test(kind + " honors automatic roster restrictions and cancelled future fees", async () => {
    const f = await fixture(kind, policy);
    await f.price();
    if (kind !== "FLEXIBLE_PRIVATE") await f.lesson(2);
    const e = await f.enroll(2);
    const member = await db.enrollment.findUniqueOrThrow({ where: { id: e.id } });
    await db.$transaction(tx => syncFutureRoster(tx, f.tutorId, member));
    const rows = await db.lessonParticipant.findMany({ where: { enrollmentId: e.id } });
    assert.equal(rows.length, kind === "FLEXIBLE_PRIVATE" ? 0 : 1);
    assert.ok(rows.every(row => row.unitRateSnapshot === null));
    await f.archive();
    if (kind === "COURSE" || kind === "WORKSHOP") {
      const preview = await createBillingService(db).preview(f.tutorId, { classId: f.classId });
      assert.equal(preview.rows.length, 0);
    }
    await f.restore();
    await f.enroll(2);
  });
}

test("exact Vietnam noon cutoff excludes the same afternoon, even with a retained note", async () => {
  const { closeEnrollments } = await import("../../services/archive-service.js");
  const f = await fixture();
  await f.price();
  const e = await f.enroll(1, 10);
  const noon = new Date(iso(2) + "T12:00:00+07:00");
  for (const h of [-4, 0, 3, 20]) {
    const lesson = await f.lesson(2, h < 0 ? "COMPLETED" : "SCHEDULED", false, f.classId, new Date(+noon + h * hour));
    await db.lessonParticipant.create({ data: {
      lessonSessionId: lesson.id, enrollmentId: e.id, unitRateSnapshot: 100000n, note: "Keep",
      attendanceStatus: h < 0 ? "PRESENT" : "PENDING",
    } });
    if (h === 0) {
      await assert.rejects(db.$transaction(tx => closeEnrollments(tx, f.tutorId, f.studentId, noon)), { code: "LESSON_IN_PROGRESS" });
      await schedulingService.cancel(f.tutorId, lesson.id, { reason: "Fixture", requestId: randomUUID() });
    }
  }
  await db.$transaction(tx => closeEnrollments(tx, f.tutorId, f.studentId, noon));
  const member = await db.enrollment.findUniqueOrThrow({ where: { id: e.id } });
  assert.deepEqual(member.endsOn, date(2));
  assert.deepEqual(member.participationEndsAt, noon);
  for (const row of await db.lessonSession.findMany({ where: { classId: f.classId, startsAt: { gte: noon } } })) {
    await assert.rejects(editor(f, row.id), { status: 404 });
    await assert.rejects(feedback.studentFeedback(f.userId, row.id), { status: 404 });
  }
  const later = createBillingService(db, () => date(6));
  const preview = await later.preview(f.tutorId, { classId: f.classId, studentId: f.studentId, startsOn: iso(2), endsOn: iso(4) });
  assert.equal(preview.attendancePending, false);
  assert.equal(preview.rows[0].subtotal, 100000n);
  assert.equal(preview.rows[0].lessons.length, 1);
  assert.equal((await studentPortalService.lessons(f.userId, {})).items.length, 1);
  assert.equal(await db.lessonParticipant.count({ where: { enrollmentId: e.id } }), 4);
});

test("archiving during attendance correction cannot commit an archived pending participant", async () => {
  const f = await fixture();
  await f.price();
  const e = await f.enroll(-5);
  const lesson = await f.lesson(-1, "COMPLETED");
  const p = await db.lessonParticipant.create({ data: { lessonSessionId: lesson.id, enrollmentId: e.id,
    attendanceStatus: "PRESENT", unitRateSnapshot: 100000n } });
  const view = await attendance.detail(f.tutorId, lesson.id);
  const [archive, save] = await Promise.allSettled([f.archive(), attendance.save(f.tutorId, lesson.id, {
    revision: view.revision, delivered: true, participants: [{ participantId: p.id, attendanceStatus: "PENDING" }],
  })]);
  const current = await db.lessonParticipant.findUniqueOrThrow({ where: { id: p.id } });
  const student = await db.student.findUniqueOrThrow({ where: { id: f.studentId } });
  if (archive.status === "fulfilled") {
    assert.equal(student.status, "ARCHIVED");
    assert.equal(current.attendanceStatus, "PRESENT");
    assert.equal(save.status, "rejected");
    assert.ok(["STALE_REVISION", "ARCHIVED_STUDENT"].includes(save.reason.code));
  } else {
    assert.equal(archive.reason.code, "ATTENDANCE_PENDING");
    assert.equal(save.status, "fulfilled");
    assert.equal(student.status, "ACTIVE");
    assert.equal(current.attendanceStatus, "PENDING");
  }
});

test("blocked private booking never releases a slot or partially archives the profile", async () => {
  const f = await fixture("FLEXIBLE_PRIVATE", "HOURLY");
  await f.price();
  const e = await f.enroll();
  const interval = { tutorId: f.tutorId, startsAt: date(1), endsAt: new Date(+date(1) + hour) };
  const slot = await db.tutorAvailabilitySlot.create({ data: interval });
  const lesson = await db.lessonSession.create({ data: {
    ...interval, classId: f.classId, availabilitySlotId: slot.id, rosterMode: "SELECTED_PARTICIPANTS",
    participants: { create: { enrollmentId: e.id, unitRateSnapshot: 100000n } },
  } });
  await db.tutorAvailabilitySlot.update({ where: { id: slot.id }, data: { isOpen: false } });
  await assert.rejects(f.archive(), { code: "BOOKING_CONFLICT" });
  assert.equal((await db.tutorAvailabilitySlot.findUniqueOrThrow({ where: { id: slot.id } })).isOpen, false);
  assert.equal((await db.lessonSession.findUniqueOrThrow({ where: { id: lesson.id } })).status, "SCHEDULED");
  assert.equal((await db.student.findUniqueOrThrow({ where: { id: f.studentId } })).status, "ACTIVE");
  assert.equal((await db.enrollment.findUniqueOrThrow({ where: { id: e.id } })).participationEndsAt, null);
});

test("monthly tuition remains whole, paid bills are unchanged and the next month is excluded", async () => {
  const f = await fixture("FIXED_GROUP", "FIXED_MONTHLY");
  await f.price();
  const e = await f.enroll(-1);
  const billing = createBillingService(db);
  const scope = { classId: f.classId, month: iso(0).slice(0, 7) };
  const preview = await billing.preview(f.tutorId, scope);
  assert.equal(preview.rows[0].subtotal, 100000n);
  const { bills } = await billing.issue(f.tutorId, { ...scope, revision: preview.revision });
  await billing.recordPayment(f.tutorId, bills[0].id, { amount: 100000, method: "CASH", paidAt: iso(0) });
  const history = () => db.bill.findMany({ where: { enrollmentId: e.id }, include: { payment: true, items: true } });
  const paid = await history();
  assert.equal(paid[0].payment?.amount, 100000n);
  await f.archive();
  assert.deepEqual(await history(), paid);
  const next = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
  assert.equal((await billing.preview(f.tutorId, { ...scope, month: next.toISOString().slice(0, 7) })).rows.length, 0);
});

test("self-enrollment cannot create an obligation for a past workshop", async () => {
  const f = await fixture("WORKSHOP", "ONE_TIME_WORKSHOP_FEE");
  await f.price();
  await f.lesson(-1, "COMPLETED");
  await assert.rejects(enrollInClass(f.userId, "An", f.classId), { code: "WORKSHOP_CLOSED" });
  assert.equal(await db.enrollment.count({ where: { classId: f.classId } }), 0);
});

test("archival preserves another student's class lesson and ignores an ineligible pending row", async () => {
  const f = await fixture();
  await f.price();
  const lesson = await f.lesson(1);
  const e = await f.enroll();
  const past = await f.lesson(-2);
  await db.lessonParticipant.create({ data: { enrollmentId: e.id, lessonSessionId: past.id, unitRateSnapshot: 100000n } });
  const other = await db.student.create({ data: { tutorId: f.tutorId, fullName: "Another" } });
  const enrolled = await createEnrollment(f.tutorId, other.id, { classId: f.classId, startsOn: iso(0) });
  await f.archive();
  const detail = await attendance.detail(f.tutorId, lesson.id);
  assert.equal(detail.status, "SCHEDULED");
  assert.deepEqual(detail.participants.map(p => p.enrollmentId), [enrolled.id]);
  assert.equal(await db.lessonParticipant.count({ where: { enrollmentId: e.id } }), 2);
});

test("a duplicate tutor submission has one enrollment, participant and notification", async () => {
  const f = await fixture();
  await f.price();
  await f.lesson(1);
  const results = await Promise.allSettled([f.enroll(), f.enroll()]);
  const success = results.find(r => r.status === "fulfilled");
  const failure = results.find(r => r.status === "rejected");
  assert.ok(success && failure);
  assert.equal(failure.reason.code, "ENROLLMENT_OVERLAP");
  assert.equal(await db.lessonParticipant.count({ where: { enrollmentId: success.value.id } }), 1);
  assert.equal(await db.notificationOutbox.count({ where: { dedupeKey: "enrollment:tutor:" + success.value.id } }), 1);
});

test("HTTP PATCH with a synthetic tutor returns scoped lesson details and rolls back the profile", async () => {
  const { handleUpdateStudent } = await import("../../controllers/roster-controller.js");
  const f = await fixture();
  await f.price();
  const e = await f.enroll(-2);
  const lesson = await f.lesson(-1);
  await db.lessonParticipant.create({ data: {
    enrollmentId: e.id, lessonSessionId: lesson.id, unitRateSnapshot: 100000n,
  } });
  const app = express();
  app.use(express.json());
  let tutor = f.tutorId;
  app.patch("/api/students/:id", (_req, res, next) => {
    res.locals.profile = { id: tutor, fullName: "Test Tutor", role: "TUTOR" };
    next();
  }, handleUpdateStudent);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const send = () => fetch("http://127.0.0.1:" + address.port + "/api/students/" + f.studentId, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: "Changed", status: "ARCHIVED" }),
    });
    const response = await send();
    assert.equal(response.status, 409);
    const { error } = await response.json();
    assert.equal(error.code, "ATTENDANCE_PENDING");
    assert.deepEqual(error.lessons, [{ lessonId: lesson.id, className: "Test class",
      startsAt: lesson.startsAt.toISOString(), endsAt: lesson.endsAt.toISOString(), ongoing: false }]);
    tutor = randomUUID();
    const denied = await send();
    assert.equal(denied.status, 404);
    assert.equal((await denied.json()).error.lessons, undefined);
    assert.equal((await db.student.findUniqueOrThrow({ where: { id: f.studentId } })).fullName, "An");
  } finally {
    server.close();
  }
});

test("rescheduling plus enrollment date extension leaves one visible persisted participant", async () => {
  const f = await fixture();
  await f.price();
  const lesson = await f.lesson(5);
  const e = await f.enroll(1, 2);
  await Promise.all([
    updateEnrollment(f.tutorId, e.id, { startsOn: iso(1), endsOn: iso(4) }),
    schedulingService.reschedule(f.tutorId, lesson.id, {
      requestId: randomUUID(), startsAt: iso(3) + "T08:00:00+07:00", endsAt: iso(3) + "T09:00:00+07:00",
    }),
  ]);
  assert.equal(await db.lessonParticipant.count({ where: { lessonSessionId: lesson.id, enrollmentId: e.id } }), 1);
  assert.equal((await attendance.detail(f.tutorId, lesson.id)).progress.total, 1);
});

test("a retained preparation note does not restore an ineligible pending row when the lesson starts", async () => {
  const f = await fixture();
  await f.price();
  const e = await f.enroll(-5, -3);
  const lesson = await f.lesson(-2);
  const p = await db.lessonParticipant.create({ data: {
    lessonSessionId: lesson.id, enrollmentId: e.id, unitRateSnapshot: 100000n, note: "Preparation",
    createdAt: date(-5), updatedAt: date(-4),
  } });
  const calendar = await schedulingService.list(f.tutorId, iso(-3), iso(-1));
  const view = await attendance.detail(f.tutorId, lesson.id);
  const portal = await studentPortalService.lessons(f.userId, {});
  assert.deepEqual([calendar.items[0].participants.length, view.progress.total, portal.items.length], [0, 0, 0]);
  const bill = await createBillingService(db).preview(f.tutorId, {
    classId: f.classId, startsOn: iso(-5), endsOn: iso(0),
  });
  assert.equal(bill.attendancePending, false);
  assert.equal(bill.rows[0].subtotal, 0n);
  assert.deepEqual(await db.lessonParticipant.findUnique({ where: { id: p.id } }), p);
});

for (const [kind, policy] of [["COURSE", "FIXED_COURSE_FEE"], ["WORKSHOP", "ONE_TIME_WORKSHOP_FEE"]] as const) {
  test(kind + " preserves the established uninvoiced fixed obligation after archive", async () => {
    const f = await fixture(kind, policy);
    await f.price();
    const e = await f.enroll(-3, 5);
    const billing = createBillingService(db);
    const input = { classId: f.classId, enrollmentId: e.id };
    const current = await billing.preview(f.tutorId, input);
    assert.equal(current.rows[0].subtotal, 100000n);
    await f.archive();
    const archived = await billing.preview(f.tutorId, input);
    assert.deepEqual(archived.rows[0].items, current.rows[0].items);
    assert.equal(archived.rows[0].subtotal, 100000n);
  });
}

async function reservedBooking() {
  const f = await fixture("FLEXIBLE_PRIVATE", "HOURLY");
  await f.price();
  const member = await f.enroll();
  const interval = { tutorId: f.tutorId, startsAt: date(2), endsAt: new Date(+date(2) + hour) };
  const slot = await db.tutorAvailabilitySlot.create({ data: interval });
  const reserve = (slotId: string, enrollmentId = member.id) => db.$transaction(async tx => {
    const lesson = await tx.lessonSession.create({ data: {
      ...interval, classId: f.classId, availabilitySlotId: slotId, rosterMode: "SELECTED_PARTICIPANTS",
      participants: { create: { enrollmentId, unitRateSnapshot: 100000n, note: "Keep history" } },
    }, include: { participants: true } });
    await tx.tutorAvailabilitySlot.update({ where: { id: slotId }, data: { isOpen: false } });
    return lesson;
  });
  const lesson = await reserve(slot.id);
  const cancel = (requestId = randomUUID(), owner = f.tutorId) =>
    schedulingService.cancel(owner, lesson.id, { requestId, reason: "Tutor approved" });
  const slots = () => db.tutorAvailabilitySlot.findMany({ where: { tutorId: f.tutorId, isOpen: true } });
  return { f, slot, lesson, reserve, cancel, slots };
}

test("booking cancellation preserves history, reopens the interval once and permits archive", async () => {
  const { f, lesson, slot, cancel, slots } = await reservedBooking();
  await assert.rejects(cancel(randomUUID(), await actor("TUTOR")), { code: "NOT_FOUND" });
  assert.deepEqual(await slots(), []);
  const key = randomUUID();
  const result = await cancel(key);
  assert.deepEqual(await cancel(key), result);
  await assert.rejects(cancel(), { code: "INVALID_STATE" });
  const open = await slots();
  assert.equal(open.length, 1);
  assert.notEqual(open[0].id, slot.id);
  assert.deepEqual(open[0].startsAt, slot.startsAt);
  assert.deepEqual(open[0].endsAt, slot.endsAt);
  const list = await schedulingService.list(f.tutorId, iso(1), iso(4));
  assert.equal(list.availability[0].classId, f.classId);
  const event = await db.notificationOutbox.findUniqueOrThrow({ where: { dedupeKey: "schedule:" + f.tutorId + ":" + key } });
  assert.equal(await db.notification.count({ where: { outboxId: event.id } }), 1);
  await f.archive();
  const old = await db.lessonSession.findUniqueOrThrow({ where: { id: lesson.id }, include: { participants: true } });
  assert.equal(old.status, "CANCELLED");
  assert.equal(old.availabilitySlotId, slot.id);
  assert.deepEqual(old.participants, lesson.participants);
  assert.equal((await db.student.findUniqueOrThrow({ where: { id: f.studentId } })).status, "ARCHIVED");
});

test("competing cancellations and rebookings cannot release a reused interval twice", async () => {
  const { slot, cancel, reserve, slots, f } = await reservedBooking();
  const keys = [randomUUID(), randomUUID()];
  const attempts = await Promise.allSettled([cancel(keys[0]), cancel(keys[1]), reserve(slot.id)]);
  assert.equal(attempts[2].status, "rejected");
  assert.equal(attempts.filter(a => a.status === "fulfilled").length, 1);
  const open = await slots();
  assert.equal(open.length, 1);
  const winningKey = keys[attempts.findIndex(a => a.status === "fulfilled")];
  const results = await Promise.allSettled([reserve(open[0].id), reserve(open[0].id), cancel(winningKey)]);
  assert.equal(results[2].status, "fulfilled");
  assert.equal(results.slice(0, 2).filter(r => r.status === "fulfilled").length, 1);
  assert.deepEqual(await slots(), []);
  assert.equal(await db.lessonSession.count({ where: { tutorId: f.tutorId, status: "SCHEDULED" } }), 1);
  assert.equal(await db.notificationOutbox.count({ where: { eventType: "LESSONS_CANCELLED",
    dedupeKey: { startsWith: "schedule:" + f.tutorId + ":" } } }), 1);
});

test("mismatched slot and recorded attendance cannot be cancelled or released", async () => {
  const { slot, cancel, lesson, slots } = await reservedBooking();
  await db.tutorAvailabilitySlot.update({ where: { id: slot.id }, data: { endsAt: new Date(+slot.endsAt + hour) } });
  await assert.rejects(cancel(), { code: "SCHEDULE_CONFLICT" });
  await db.lessonParticipant.update({ where: { id: lesson.participants[0].id }, data: { attendanceStatus: "PRESENT" } });
  await assert.rejects(cancel(), { code: "INVALID_STATE" });
  assert.deepEqual(await slots(), []);
  assert.equal((await db.lessonSession.findUniqueOrThrow({ where: { id: lesson.id } })).status, "SCHEDULED");
});

test("paid private booking keeps payment, original slot and attendance on rejected cancellation", async () => {
  const f = await fixture("FLEXIBLE_PRIVATE", "HOURLY");
  await f.price();
  const member = await f.enroll(-4);
  const interval = { tutorId: f.tutorId, startsAt: date(-2), endsAt: new Date(+date(-2) + hour) };
  const slot = await db.tutorAvailabilitySlot.create({ data: interval });
  const lesson = await db.lessonSession.create({ data: {
    ...interval, classId: f.classId, availabilitySlotId: slot.id, rosterMode: "SELECTED_PARTICIPANTS", status: "COMPLETED",
    participants: { create: { enrollmentId: member.id, unitRateSnapshot: 100000n, attendanceStatus: "PRESENT" } },
  }, include: { participants: true } });
  await db.tutorAvailabilitySlot.update({ where: { id: slot.id }, data: { isOpen: false } });
  const billing = createBillingService(db);
  const scope = { classId: f.classId, startsOn: iso(-3), endsOn: iso(-1) };
  const { revision } = await billing.preview(f.tutorId, scope);
  const { bills } = await billing.issue(f.tutorId, { ...scope, revision });
  await billing.recordPayment(f.tutorId, bills[0].id, { amount: 100000, method: "CASH", paidAt: iso(0) });
  const read = () => db.bill.findUniqueOrThrow({ where: { id: bills[0].id }, include: { payment: true, items: true } });
  const paid = await read();
  assert.equal(paid.payment?.amount, 100000n);
  await assert.rejects(schedulingService.cancel(f.tutorId, lesson.id, {
    reason: "Blocked", requestId: randomUUID(),
  }), { code: "INVALID_STATE" });
  assert.deepEqual(await read(), paid);
  assert.deepEqual(await db.lessonSession.findUniqueOrThrow({ where: { id: lesson.id }, include: { participants: true } }), lesson);
  assert.equal(await db.tutorAvailabilitySlot.count({ where: { tutorId: f.tutorId, isOpen: true } }), 0);
});

async function missedLesson(end = -2) {
  const f = await fixture("FLEXIBLE_PRIVATE", "HOURLY");
  await f.price();
  const e = await f.enroll(-10, end);
  const original = await f.lesson(-5, "COMPLETED", true);
  const absence = await db.lessonParticipant.create({ data: {
    lessonSessionId: original.id, enrollmentId: e.id, attendanceStatus: "ABSENT", unitRateSnapshot: 100000n,
  } });
  const book = (owner = f.tutorId) => schedulingService.makeup(owner, original.id, {
    requestId: randomUUID(), participantId: absence.id, startsAt: date(2).toISOString(),
    endsAt: new Date(+date(2) + hour).toISOString(), fee: "included",
  });
  return { f, e, original, absence, book };
}

for (const end of [-2, 4]) test("private make-up visibility and cancellation with enrollment ending at " + end, async () => {
  const { f, e, absence, original, book } = await missedLesson(end);
  const other = await fixture();
  await assert.rejects(book(other.tutorId), { code: "NOT_FOUND" });
  const { id } = await book() as { id: string };
  await assert.rejects(book(), { code: "INVALID_STATE" });
  assert.equal((await attendance.detail(f.tutorId, original.id)).participants[0].markLockReason, "MAKEUP_CONFLICT");
  assert.equal((await attendance.detail(f.tutorId, id)).participants[0].makeUpForParticipantId, absence.id);
  assert.equal((await schedulingService.list(f.tutorId, iso(1), iso(4))).items[0].participants.length, 1);
  assert.ok((await studentPortalService.lessons(f.userId, {})).items.some(l => l.id === id));
  assert.equal((await studentPortalService.lessons(other.userId, {})).items.length, 0);
  assert.deepEqual((await db.enrollment.findUniqueOrThrow({ where: { id: e.id } })).endsOn, date(end));
  await f.archive();
  await f.restore();
  assert.equal((await db.lessonSession.findUniqueOrThrow({ where: { id } })).status, "CANCELLED");
  await assert.rejects(book(), { code: "VALIDATION_ERROR" });
  assert.equal(await db.enrollment.count({ where: { studentId: f.studentId } }), 1);
});

test("invalid, cancelled and out-of-window sources cannot create an entitlement", async () => {
  const { f, absence, original, book } = await missedLesson();
  await db.lessonParticipant.update({ where: { id: absence.id }, data: { attendanceStatus: "NO_SHOW" } });
  await assert.rejects(book(), { code: "VALIDATION_ERROR" });
  await db.lessonParticipant.update({ where: { id: absence.id }, data: { attendanceStatus: "ABSENT" } });
  await db.lessonSession.update({ where: { id: original.id }, data: { status: "CANCELLED", cancellationReason: "Cancelled" } });
  await assert.rejects(book(), { code: "VALIDATION_ERROR" });
  const invalid = await missedLesson(-6);
  await assert.rejects(invalid.book(), { code: "VALIDATION_ERROR" });
  assert.equal(await db.lessonSession.count({ where: { tutorId: f.tutorId, status: "SCHEDULED" } }), 0);
});

for (const ongoing of [true, false]) test("expired make-up blocks archive while " + (ongoing ? "ongoing" : "pending"), async () => {
  const { f, e, absence } = await missedLesson();
  const start = ongoing ? new Date(Date.now() - 30000) : date(-1);
  const lesson = await f.lesson(-1, "SCHEDULED", true, f.classId, start);
  await db.lessonParticipant.create({ data: {
    lessonSessionId: lesson.id, enrollmentId: e.id, makeUpForParticipantId: absence.id,
    billabilityOverride: false, unitRateSnapshot: 0n,
  } });
  await assert.rejects(f.archive(), (error: { code: string; lessons: { lessonId: string }[] }) =>
    error.code === (ongoing ? "LESSON_IN_PROGRESS" : "ATTENDANCE_PENDING") && error.lessons[0].lessonId === lesson.id);
});

for (const kind of ["included", "additional", "monthly"] as const) test(kind + " make-up across a year boundary", async () => {
  const monthly = kind === "monthly";
  const extra = kind === "additional";
  const f = await fixture(monthly ? "FIXED_PRIVATE" : "FLEXIBLE_PRIVATE", monthly ? "FIXED_MONTHLY" : "HOURLY");
  const end = new Date("2025-12-31");
  const member = await db.enrollment.create({ data: { studentId: f.studentId, classId: f.classId,
    startsOn: new Date("2025-12-01"), endsOn: end } });
  const original = await f.lesson(0, "COMPLETED", true, f.classId, new Date("2025-12-28"));
  const absence = await db.lessonParticipant.create({ data: {
    lessonSessionId: original.id, enrollmentId: member.id, attendanceStatus: "ABSENT", unitRateSnapshot: monthly ? null : 100000n,
  } });
  const lesson = await f.lesson(0, "SCHEDULED", true, f.classId, new Date("2026-01-03"));
  const p = await db.lessonParticipant.create({ data: {
    lessonSessionId: lesson.id, enrollmentId: member.id, makeUpForParticipantId: absence.id,
    billabilityOverride: extra, unitRateSnapshot: monthly ? null : extra ? 75000n : 0n,
  } });
  if (kind === "included") await db.prepaidSessionLedger.create({ data: {
    enrollmentId: member.id, deltaSessions: 1, reason: "OPENING_BALANCE", createdByUserId: f.tutorId,
  } });
  const detail = () => attendance.detail(f.tutorId, lesson.id);
  const mark = async (attendanceStatus: string) => attendance.save(f.tutorId, lesson.id, {
    revision: (await detail()).revision, delivered: true, participants: [{ participantId: p.id, attendanceStatus }],
  });
  await mark("PRESENT");
  await mark("ABSENT");
  await mark("PRESENT");
  assert.equal((await detail()).participants[0].attendanceStatus, "PRESENT");
  assert.equal(await db.prepaidSessionLedger.count({ where: { lessonParticipantId: p.id } }), 0);
  const billing = createBillingService(db);
  const scope = monthly ? { classId: f.classId, month: "2026-01" } :
    { classId: f.classId, startsOn: "2026-01-01", endsOn: "2026-01-31" };
  const preview = await billing.preview(f.tutorId, scope);
  if (monthly) assert.deepEqual(preview.rows, []);
  else {
    assert.equal(preview.rows[0].lessons.length, 1);
    assert.equal(preview.rows[0].subtotal, extra ? 75000n : 0n);
  }
  if (extra) {
    const issued = await billing.issue(f.tutorId, { ...scope, revision: preview.revision });
    assert.equal(issued.bills.length, 1);
    await assert.rejects(mark("ABSENT"), { code: "FINANCIAL_CONFLICT" });
    assert.equal((await billing.preview(f.tutorId, scope)).rows[0].subtotal, 0n);
  }
  await f.archive();
  await f.restore();
  assert.equal((await detail()).participants[0].attendanceStatus, "PRESENT");
  assert.equal(await db.attendanceAuditEvent.count({ where: { lessonParticipantId: p.id } }), 3);
  assert.equal(await db.billItem.count({ where: { lessonParticipantId: p.id } }), Number(extra));
  assert.deepEqual((await db.enrollment.findUniqueOrThrow({ where: { id: member.id } })).endsOn, end);
});

test("rebooking twice retains one slot, with safe fallback for missing metadata", async () => {
  const { f, reserve, slots, cancel } = await reservedBooking();
  await cancel();
  const [first] = await slots();
  const next = await reserve(first.id);
  const requestId = randomUUID();
  await schedulingService.cancel(f.tutorId, next.id, { requestId, reason: "Second cancellation" });
  const current = await slots();
  assert.equal(current.length, 1);
  assert.notEqual(current[0].id, first.id);
  const list = async () => (await schedulingService.list(f.tutorId, iso(1), iso(4))).availability;
  assert.equal((await list())[0].classId, f.classId);
  const other = await actor("TUTOR");
  assert.deepEqual((await schedulingService.list(other, iso(1), iso(4))).availability, []);
  // Omit metadata on a read only. No outbox record is modified.
  const { createSchedulingService } = await import("../../services/scheduling-service.js");
  const filtered = db.$extends({ query: { notificationOutbox: {
    async findMany({ args, query }) {
      if (args.where?.eventType === "LESSONS_CANCELLED") return [];
      return query(args);
    },
  } } });
  const fallback = await createSchedulingService(filtered as unknown as typeof db).list(f.tutorId, iso(1), iso(4));
  assert.equal(fallback.availability[0].classId, null);
  assert.equal(fallback.availability[0].id, current[0].id);
  assert.equal((await list())[0].classId, f.classId);
});

test("ordinary selections outside dates do not acquire a make-up exception", async () => {
  const { f, e } = await missedLesson();
  const regular = await f.lesson(2, "SCHEDULED", true);
  await db.lessonParticipant.create({ data: { lessonSessionId: regular.id, enrollmentId: e.id, unitRateSnapshot: 100000n } });
  assert.equal((await attendance.detail(f.tutorId, regular.id)).progress.total, 0);
  assert.equal((await schedulingService.list(f.tutorId, iso(1), iso(4))).items[0].participants.length, 0);
  assert.ok(!(await studentPortalService.lessons(f.userId, {})).items.some(l => l.id === regular.id));
  const preview = await createBillingService(db).preview(f.tutorId, { classId: f.classId, startsOn: iso(1), endsOn: iso(4) });
  assert.deepEqual(preview.rows, []);
});

test("a second enrollment cannot borrow an absence from the same student's old enrollment", async () => {
  const { f, absence } = await missedLesson();
  const next = await f.enroll(0);
  const lesson = await f.lesson(1, "SCHEDULED", true);
  await db.lessonParticipant.create({ data: {
    lessonSessionId: lesson.id, enrollmentId: next.id, makeUpForParticipantId: absence.id,
    unitRateSnapshot: 100000n, billabilityOverride: true,
  } });
  await assert.rejects(editor(f, lesson.id), { status: 404 });
  await assert.rejects(feedback.studentFeedback(f.userId, lesson.id), { status: 404 });
  assert.equal((await attendance.detail(f.tutorId, lesson.id)).progress.total, 0);
  assert.ok(!(await studentPortalService.lessons(f.userId, {})).items.some(l => l.id === lesson.id));
  const preview = await createBillingService(db).preview(f.tutorId, { classId: f.classId, startsOn: iso(1), endsOn: iso(4) });
  assert.deepEqual(preview.rows[0].lessons, []);
});

test("unchanged preparation note is not redated by a mark and a correction", async () => {
  const { f, e } = await missedLesson();
  const lesson = await f.lesson(-4, "SCHEDULED", true);
  const prepared = date(-6);
  const row = await db.lessonParticipant.create({ data: {
    enrollmentId: e.id, lessonSessionId: lesson.id, unitRateSnapshot: 100000n, note: "Before class", noteUpdatedAt: prepared, updatedAt: prepared,
  } });
  for (const mark of ["PRESENT", "PENDING"]) {
    const view = await attendance.detail(f.tutorId, lesson.id);
    await attendance.save(f.tutorId, lesson.id, { revision: view.revision, delivered: false,
      participants: [{ participantId: row.id, attendanceStatus: mark }] });
  }
  const saved = await db.lessonParticipant.findUniqueOrThrow({ where: { id: row.id } });
  assert.deepEqual(saved.noteUpdatedAt, prepared);
  assert.ok(saved.updatedAt > prepared);
  assert.equal(saved.note, "Before class");
  assert.equal(await db.attendanceAuditEvent.count({ where: { lessonParticipantId: row.id } }), 2);
});

test("archive and manual cancellation fail closed on an upcoming make-up with ledger history", async () => {
  const { f, e, absence } = await missedLesson();
  const lesson = await f.lesson(-1, "COMPLETED", true);
  const p = await db.lessonParticipant.create({ data: {
    enrollmentId: e.id, lessonSessionId: lesson.id, makeUpForParticipantId: absence.id,
    unitRateSnapshot: 50000n, attendanceStatus: "PRESENT", billabilityOverride: true,
  } });
  const owner = { enrollmentId: e.id, createdByUserId: f.tutorId };
  await db.prepaidSessionLedger.create({ data: { ...owner, reason: "OPENING_BALANCE", deltaSessions: 1 } });
  const debit = await db.prepaidSessionLedger.create({ data: {
    ...owner, lessonParticipantId: p.id, reason: "LESSON_CONSUMPTION", deltaSessions: -1,
  } });
  await db.prepaidSessionLedger.create({ data: {
    ...owner, lessonParticipantId: p.id, reason: "REVERSAL", reversalOfId: debit.id, deltaSessions: 1,
  } });
  // Synthetic legacy reschedule. The normal UI cannot create this state.
  await db.lessonParticipant.update({ where: { id: p.id }, data: { attendanceStatus: "PENDING" } });
  await db.lessonSession.update({ where: { id: lesson.id }, data: {
    startsAt: date(1), endsAt: new Date(+date(1) + hour), status: "SCHEDULED",
  } });
  await assert.rejects(f.archive(), { code: "PRIVATE_LESSON_CONFLICT" });
  await assert.rejects(schedulingService.cancel(f.tutorId, lesson.id, {
    reason: "Blocked", requestId: randomUUID(),
  }), { code: "INVALID_STATE" });
  assert.equal((await db.student.findUniqueOrThrow({ where: { id: f.studentId } })).status, "ACTIVE");
  assert.equal((await db.lessonSession.findUniqueOrThrow({ where: { id: lesson.id } })).status, "SCHEDULED");
  assert.equal(await db.prepaidSessionLedger.count({ where: { lessonParticipantId: p.id } }), 2);
});

test("cancelled make-up remains in history without a charge or duplicate active entitlement", async () => {
  const { f, book, original } = await missedLesson();
  const { id } = await book() as { id: string };
  await schedulingService.cancel(f.tutorId, id, { reason: "Unavailable", requestId: randomUUID() });
  const old = (await studentPortalService.lessons(f.userId, {})).items.find(l => l.id === id);
  assert.equal(old?.lessonStatus, "CANCELLED");
  assert.equal((await attendance.detail(f.tutorId, original.id)).participants[0].activeMakeUp, null);
  const preview = await createBillingService(db).preview(f.tutorId, { classId: f.classId, startsOn: iso(1), endsOn: iso(3) });
  assert.deepEqual(preview.rows, []);
  const next = await book() as { id: string };
  assert.notEqual(next.id, id);
  await assert.rejects(book(), { code: "INVALID_STATE" });
  await schedulingService.reschedule(f.tutorId, next.id, {
    requestId: randomUUID(), startsAt: date(3).toISOString(), endsAt: new Date(+date(3) + hour).toISOString(),
  });
  assert.equal((await attendance.detail(f.tutorId, next.id)).participants.length, 1);
});

const { createLessonNoteService } = await import("../../services/lesson-note-service.js");
const feedback = createLessonNoteService(db);
type Owner = Awaited<ReturnType<typeof fixture>>;

async function editor(f: Owner, id: string) {
  const { revision, participantId, enrollmentId } = (await feedback.read(f.tutorId, id, f.studentId)).students[0];
  return (text: string) => feedback.save(f.tutorId, id, f.studentId, { text, revision, participantId, enrollmentId });
}

for (const fee of ["included", "additional"] as const) test("SELF feedback after natural expiry: " + fee, async () => {
  const { f, original, absence } = await missedLesson();
  const { id } = await schedulingService.makeup(f.tutorId, original.id, {
    requestId: randomUUID(), participantId: absence.id, startsAt: date(2).toISOString(),
    endsAt: new Date(+date(2) + hour).toISOString(), fee, ...(fee === "additional" && { amount: 70000 }),
  }) as { id: string };
  const before = await attendance.detail(f.tutorId, id);
  const other = await fixture();
  await (await editor(f, id))("Follow up");
  assert.equal((await feedback.studentFeedback(f.userId, id)).tutorNote, "Follow up");
  assert.equal((await studentPortalService.lessons(f.userId, {})).items.find(l => l.id === id)?.tutorNote, "Follow up");
  await assert.rejects(feedback.studentFeedback(other.userId, id), { status: 404 });
  await assert.rejects(feedback.read(other.tutorId, id), { status: 404 });
  const after = await attendance.detail(f.tutorId, id);
  assert.equal(before.attendanceGuard, after.attendanceGuard);
  assert.deepEqual(after.participants[0], { ...before.participants[0], note: "Follow up", noteUpdatedAt: after.participants[0].noteUpdatedAt });
  await f.archive();
  await f.restore();
  await assert.rejects(feedback.studentFeedback(f.userId, id), { status: 404 });
  await assert.rejects(editor(f, id), { status: 404 });
});

test("two provisional writes and two edits each produce one winner without charges or audit", async () => {
  const f = await fixture();
  await f.price();
  const e = await f.enroll(-5);
  const { id } = await f.lesson(-1);
  await db.enrollment.update({ where: { id: e.id }, data: { createdAt: date(-4) } });
  const initial = await attendance.detail(f.tutorId, id);
  assert.equal(initial.participants[0].participantId, null);
  for (const prefix of ["create", "edit"]) {
    const save = await editor(f, id);
    const results = await Promise.allSettled([save(prefix + " A"), save(prefix + " B")]);
    const winners = results.filter(r => r.status === "fulfilled");
    assert.equal(winners.length, 1);
    assert.equal(results.find(r => r.status === "rejected")?.reason.code, "NOTE_CONFLICT");
    const winner = winners[0].value.students[0];
    assert.equal((await feedback.studentFeedback(f.userId, id)).tutorNote, winner.note?.text);
    await assert.rejects(save("stale"), { code: "NOTE_CONFLICT" });
    const rows = await db.lessonParticipant.findMany({ where: { lessonSessionId: id },
      include: { billItems: true, ledgerEntries: true } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].attendanceStatus, "PENDING");
    assert.equal(rows[0].unitRateSnapshot, 100000n);
    assert.deepEqual(rows[0].billItems, []);
    assert.deepEqual(rows[0].ledgerEntries, []);
    assert.equal(await db.attendanceAuditEvent.count({ where: { lessonSessionId: id } }), 0);
    assert.equal((await attendance.detail(f.tutorId, id)).attendanceGuard, initial.attendanceGuard);
  }
});

test("feedback races delivery, survives a correction and stays independent of audit", async () => {
  const { f, original, absence } = await missedLesson();
  const id = original.id;
  const save = await editor(f, id);
  const mark = (revision: string) => attendance.save(f.tutorId, id, {
    revision, delivered: true, participants: [{ participantId: absence.id, attendanceStatus: "PRESENT" }],
  });
  const initial = await attendance.detail(f.tutorId, id);
  const results = await Promise.allSettled([save("Attempt"), mark(initial.revision)]);
  assert.ok(results.some(r => r.status === "fulfilled"));
  for (const result of results) if (result.status === "rejected") assert.equal(result.reason.status, 409);
  if (results[0].status === "rejected") await (await editor(f, id))("Attempt");
  const before = await feedback.studentFeedback(f.userId, id);
  assert.equal(before.tutorNote, "Attempt");
  await assert.rejects(mark(initial.revision), { code: "STALE_REVISION" });
  await mark((await attendance.detail(f.tutorId, id)).revision);
  assert.deepEqual(await feedback.studentFeedback(f.userId, id), before);
  await (await editor(f, id))("Corrected");
  assert.equal((await feedback.studentFeedback(f.userId, id)).tutorNote, "Corrected");
  assert.equal(await db.attendanceAuditEvent.count({ where: { lessonSessionId: id } }), 1);
  await f.archive();
  assert.equal((await feedback.studentFeedback(f.userId, id)).tutorNote, "Corrected");
});

test("archive racing late enrollment feedback closes future access even after restore", async () => {
  const f = await fixture();
  await f.price();
  const { id } = await f.lesson(2);
  await f.enroll(-1);
  const save = await editor(f, id);
  const [archived, write] = await Promise.allSettled([f.archive(), save("Preparation")]);
  if (archived.status === "rejected") throw archived.reason;
  if (write.status === "rejected") assert.ok([404, 409].includes(write.reason.status));
  await f.restore();
  await assert.rejects(editor(f, id), { status: 404 });
  await assert.rejects(feedback.studentFeedback(f.userId, id), { status: 404 });
  assert.ok(!(await studentPortalService.lessons(f.userId, {})).items.some(row => row.id === id));
});

test("feedback transaction rollback preserves the previous note and timestamp", async () => {
  const { f, original } = await missedLesson();
  const { id } = original;
  await (await editor(f, id))("Original");
  const before = await feedback.studentFeedback(f.userId, id);
  const { revision, participantId, enrollmentId } = (await feedback.read(f.tutorId, id)).students[0];
  let observed = false;
  const failing = createLessonNoteService({
    $transaction: (run: (tx: unknown) => Promise<unknown>) => db.$transaction(async tx => {
      await run(tx);
      observed = (await tx.lessonParticipant.findUniqueOrThrow({ where: { id: participantId! } })).note === "Rollback";
      throw new Error("Rollback probe");
    }, { isolationLevel: "Serializable" }),
  } as unknown as typeof db);
  await assert.rejects(failing.save(f.tutorId, id, f.studentId,
    { revision, participantId, enrollmentId, text: "Rollback" }), { status: 503 });
  assert.ok(observed);
  assert.deepEqual(await feedback.studentFeedback(f.userId, id), before);
});

test("legacy notes and historical attendance alone cannot publish via Student Portal", async () => {
  const { f, original, absence, e } = await missedLesson();
  const portal = async () => (await studentPortalService.lessons(f.userId, {})).items.find(l => l.id === original.id);
  await db.lessonParticipant.update({ where: { id: absence.id }, data: { note: "Undated" } });
  assert.equal((await portal())?.tutorNote, null);
  assert.equal((await feedback.studentFeedback(f.userId, original.id)).tutorNote, null);
  await (await editor(f, original.id))("Published");
  assert.equal((await portal())?.tutorNote, "Published");
  await db.enrollment.update({ where: { id: e.id }, data: { endsOn: date(-6) } });
  assert.equal((await portal())?.tutorNote, null);
  await assert.rejects(feedback.studentFeedback(f.userId, original.id), { status: 404 });
});

test("UC18 competing students reserve one slot and only the winner can release it", async () => {
  const { studentBookingService: booking } = await import("../../services/student-booking-service.js");
  const f = await fixture("FLEXIBLE_PRIVATE", "PER_BOOKED_SESSION");
  await f.price();
  await f.enroll();
  const second = await actor("STUDENT");
  const student = await db.student.create({ data: { tutorId: f.tutorId, fullName: "Mai",
    access: { create: { userId: second, accessType: "SELF" } } } });
  await createEnrollment(f.tutorId, student.id, { classId: f.classId, startsOn: iso(0) });
  await schedulingService.create(f.tutorId, f.classId, {
    date: iso(3), start: "10:00", end: "11:00", requestId: randomUUID(),
  });
  const users = [f.userId, second];
  const requests = await Promise.all(users.map(async user => {
    const [course] = await booking.list(user);
    const [slot] = course.slots;
    return { classId: course.classId, slotId: slot.id, revision: slot.revision };
  }));
  const results = await Promise.allSettled(users.map((user, i) => booking.book(user, requests[i])));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  const winner = results.findIndex(r => r.status === "fulfilled");
  const loser = 1 - winner;
  const failure = results[loser];
  assert.ok(failure.status === "rejected" && failure.reason.status === 409);
  const { id } = await booking.book(users[winner], requests[winner]);
  const lessons = await db.lessonSession.findMany({ where: { classId: f.classId }, include: { participants: true } });
  assert.equal(lessons.length, 1);
  assert.equal(lessons[0].participants.length, 1);
  assert.equal(lessons[0].participants[0].unitRateSnapshot, 100000n);
  const where = { lessonParticipantId: lessons[0].participants[0].id };
  assert.equal(await db.prepaidSessionLedger.count({ where }), 0);
  assert.equal(await db.billItem.count({ where }), 0);
  await assert.rejects(booking.cancel(users[loser], id), { status: 404 });
  await booking.cancel(users[winner], id);
  const [course] = await booking.list(users[loser]);
  assert.equal(course.slots.length, 1);
  assert.notEqual(course.slots[0].id, requests[0].slotId);
  assert.equal(course.slots[0].time, "10:00");
});
