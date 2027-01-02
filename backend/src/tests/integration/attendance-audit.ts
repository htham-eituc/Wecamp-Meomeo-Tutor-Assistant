// Run explicitly with tsx on a fresh migrated WM-54 test cluster. Fixtures commit locally.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { after, test } from "node:test";
import type { AttendanceStatus, PrismaClient } from "../../generated/prisma/client.js";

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

const { createAttendanceService } = await import("../../services/attendance-service.js");
const service = createAttendanceService(db);
const start = new Date("2025-01-15T01:00Z");
const day = new Date("2025-01-01");

async function setup(size = 1, virtual = false, privateLesson = false) {
  const tutorId = randomUUID();
  await db.$executeRaw`INSERT INTO auth.users(id) VALUES (${tutorId}::uuid)`;
  await db.appUser.create({ data: { id: tutorId, fullName: "Test Tutor", role: "TUTOR" } });
  const { id: classId } = await db.class.create({ data: {
    tutorId, name: "Audit", status: "PUBLISHED", classType: privateLesson ? "FIXED_PRIVATE" : "FIXED_GROUP",
    capacity: privateLesson ? 1 : null, tuitionPolicy: privateLesson ? "HOURLY" : "PER_ATTENDED_SESSION",
  } });
  await db.pricingTerm.create({ data: { classId, createdByUserId: tutorId, amount: 50000n, effectiveFrom: day } });
  const { id } = await db.lessonSession.create({ data: {
    tutorId, classId, startsAt: start, endsAt: new Date(+start + 3600000), rosterMode: "CLASS_ROSTER",
  } });
  for (let n = 0; n < size; n++) {
    const student = await db.student.create({ data: { tutorId, fullName: "Student " + n } });
    const member = await db.enrollment.create({ data: { classId, studentId: student.id, startsOn: day, createdAt: day } });
    if (!virtual) await db.lessonParticipant.create({ data: {
      enrollmentId: member.id, lessonSessionId: id, unitRateSnapshot: 50000n,
    } });
    if (privateLesson) await db.prepaidSessionLedger.create({ data: {
      enrollmentId: member.id, createdByUserId: tutorId, reason: "OPENING_BALANCE", deltaSessions: 1,
    } });
  }
  const history = () => db.attendanceAuditEvent.findMany({ where: { lessonSessionId: id }, orderBy: { changedAt: "asc" } });
  const detail = () => service.detail(tutorId, id);
  const input = (view: Awaited<ReturnType<typeof detail>>, marks: AttendanceStatus[], delivered = false, note?: string) => ({
    revision: view.revision, delivered, participants: view.participants.map((row, i) => ({
      ...(row.participantId ? { participantId: row.participantId } : { enrollmentId: row.enrollmentId }),
      attendanceStatus: marks[i], note,
    })),
  });
  const save = async (marks: AttendanceStatus[], delivered = false, note?: string) =>
    service.save(tutorId, id, input(await detail(), marks, delivered, note));
  return { tutorId, id, history, detail, input, save };
}

test("virtual roster records only changed marks, using the created participant and database time", async () => {
  const f = await setup(3, true);
  assert.ok((await f.detail()).participants.every(p => p.participantId === null));
  const databaseTime = async () => (await db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`)[0].now;
  const before = await databaseTime();
  const saved = await f.save(["PRESENT", "PENDING", "ABSENT"]);
  const events = await f.history();
  const after = await databaseTime();
  assert.equal(events.length, 2);
  for (const event of events) {
    const row = saved.participants.find(p => p.participantId === event.lessonParticipantId);
    assert.equal(row?.attendanceStatus, event.newAttendanceStatus);
    assert.equal(event.previousAttendanceStatus, "PENDING");
    assert.equal(event.changedByUserId, f.tutorId);
    assert.ok(event.changedAt >= before && event.changedAt <= after, [before, event.changedAt, after].map(t => t.toISOString()).join(" "));
  }
  const marks = saved.participants.map(p => p.attendanceStatus);
  await f.save(marks, false, "Not part of audit history");
  await f.save(marks, true);
  await f.save(marks, true);
  assert.deepEqual(await f.history(), events);
  await f.save(marks.map(m => m === "PENDING" ? "NO_SHOW" : m), true);
  assert.equal((await f.history()).length, 3);
});

test("valid repeated transitions include a return to pending and survive archival", async () => {
  const f = await setup();
  for (const mark of ["PRESENT", "ABSENT", "PENDING", "PRESENT"] as const) await f.save([mark], true);
  const history = await f.history();
  assert.deepEqual(history.map(e => [e.previousAttendanceStatus, e.newAttendanceStatus]),
    [["PENDING", "PRESENT"], ["PRESENT", "ABSENT"], ["ABSENT", "PENDING"], ["PENDING", "PRESENT"]]);
  const { updateStudent } = await import("../../services/student-service.js");
  const studentId = (await f.detail()).participants[0].studentId;
  await updateStudent(f.tutorId, studentId, { status: "ARCHIVED" });
  await assert.rejects(f.save(["PENDING"], true), { code: "ARCHIVED_STUDENT" });
  assert.deepEqual(await f.history(), history);
});

test("invalid actors, forged fields, stale revisions and concurrent losers produce no events", async () => {
  const f = await setup();
  const view = await f.detail();
  const input = f.input(view, ["ABSENT"]);
  await assert.rejects(service.save(randomUUID(), f.id, input), { code: "NOT_FOUND" });
  await assert.rejects(service.save(f.tutorId, f.id, { ...input, changedByUserId: randomUUID() }), { status: 400 });
  assert.equal((await f.history()).length, 0);
  const results = await Promise.allSettled([input, f.input(view, ["PRESENT"])].map(body =>
    service.save(f.tutorId, f.id, body)));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.find(r => r.status === "rejected")?.reason.code, "STALE_REVISION");
  await assert.rejects(service.save(f.tutorId, f.id, input), { code: "STALE_REVISION" });
  const events = await f.history();
  assert.equal(events.length, 1);
  assert.equal(events[0].newAttendanceStatus, (await f.detail()).participants[0].attendanceStatus);
});

test("actual audit constraint failure rolls back delivery, revision, mark and prepaid consumption", async () => {
  const f = await setup(1, false, true);
  const before = await f.detail();
  const client = db.$extends({ query: { attendanceAuditEvent: {
    async createMany({ args, query }) {
      const data = Array.isArray(args.data) ? args.data : [args.data];
      return query({ ...args, data: data.map(e => ({ ...e, lessonSessionId: randomUUID() })) });
    },
  } } });
  await assert.rejects(createAttendanceService(client as unknown as PrismaClient)
    .save(f.tutorId, f.id, f.input(before, ["PRESENT"], true)), /Invalid attendance audit context/);
  assert.deepEqual(await f.detail(), before);
  assert.equal((await f.history()).length, 0);
  assert.equal(await db.prepaidSessionLedger.count({ where: { enrollmentId: before.participants[0].enrollmentId } }), 1);
});

test("serialization retry after audit insert commits one event and one consumption", async () => {
  const f = await setup(1, false, true);
  const view = await f.detail();
  let attempts = 0;
  const client = db.$extends({ query: { attendanceAuditEvent: {
    async createMany({ args, query }) {
      const written = await query(args);
      if (++attempts === 1) throw Object.assign(new Error("Injected serialization conflict"), { code: "P2034" });
      return written;
    },
  } } });
  await createAttendanceService(client as unknown as PrismaClient).save(f.tutorId, f.id, f.input(view, ["PRESENT"], true));
  assert.equal(attempts, 2);
  assert.equal((await f.history()).length, 1);
  assert.equal(await db.prepaidSessionLedger.count({ where: { lessonParticipantId: view.participants[0].participantId! } }), 1);
});

test("database rejects mismatched lessons, wrong owners, no-ops and mutations", async () => {
  const f = await setup(), other = await setup();
  await f.save(["PRESENT"]);
  const [event] = await f.history();
  const data = { lessonParticipantId: event.lessonParticipantId, lessonSessionId: f.id,
    changedByUserId: f.tutorId, previousAttendanceStatus: "PENDING", newAttendanceStatus: "PRESENT" } as const;
  await assert.rejects(db.attendanceAuditEvent.create({ data: { ...data, lessonSessionId: other.id,
    changedByUserId: other.tutorId } }), /Invalid attendance audit context/);
  await assert.rejects(db.attendanceAuditEvent.create({ data: { ...data, changedByUserId: other.tutorId } }), /Invalid attendance audit context/);
  await assert.rejects(db.attendanceAuditEvent.create({ data: { ...data, previousAttendanceStatus: "PRESENT" } }), /attendance_audit_status_changed|23514/);
  const key = { id_changedAt: { id: event.id, changedAt: event.changedAt } };
  await assert.rejects(db.attendanceAuditEvent.update({ where: key, data: { changedAt: day } }), /immutable/);
  await assert.rejects(db.attendanceAuditEvent.delete({ where: key }), /immutable/);
  assert.deepEqual(await f.history(), [event]);
  for (const role of ["anon", "authenticated"]) {
    const [access] = await db.$queryRaw<{ secured: boolean }[]>`
      SELECT relrowsecurity AND NOT has_table_privilege(${role}::name, oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      AS secured FROM pg_class WHERE oid = 'public.attendance_audit_events'::regclass`;
    assert.equal(access.secured, true);
  }
});

test("correcting a prepaid mark reverses consumption exactly once", async () => {
  const f = await setup(1, false, true);
  const marked = await f.save(["PRESENT"], true);
  assert.equal(marked.participants[0].prepaidRemaining, 0);
  await f.save(["ABSENT"], true);
  await f.save(["ABSENT"], true);
  const row = (await f.detail()).participants[0];
  assert.equal(row.prepaidRemaining, 1);
  const entries = await db.prepaidSessionLedger.findMany({ where: { lessonParticipantId: row.participantId! } });
  assert.deepEqual(entries.map(e => e.reason).sort(), ["LESSON_CONSUMPTION", "REVERSAL"]);
  assert.deepEqual((await f.history()).map(e => e.newAttendanceStatus), ["PRESENT", "ABSENT"]);
});
