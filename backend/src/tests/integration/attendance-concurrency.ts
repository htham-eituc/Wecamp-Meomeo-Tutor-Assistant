// Explicitly opt in on disposable, already provisioned local fixtures. Successful saves commit.
// No default DATABASE_URL, schema setup, fixture creation or automatic inclusion in npm test.
import assert from "node:assert/strict";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../../generated/prisma/client.js";
import { createAttendanceService } from "../../services/attendance-service.js";
import { uuid } from "../../services/attendance-rules.js";

assert.equal(process.env.ATTENDANCE_TEST_MODE, "disposable-local");
const url = new URL(process.env.ATTENDANCE_TEST_URL ?? "");
assert.equal(url.protocol, "postgresql:");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/attendance_test");
assert.equal(url.search, "");
const tutor = uuid(process.env.ATTENDANCE_TEST_TUTOR);
const ids = [uuid(process.env.ATTENDANCE_TEST_FIRST), uuid(process.env.ATTENDANCE_TEST_SECOND)];
assert.notEqual(ids[0], ids[1]);
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
const service = createAttendanceService(db);
try {
  const lessons = await Promise.all(ids.map(id => service.detail(tutor, id)));
  for (const lesson of lessons) {
    assert.equal(lesson.status, "SCHEDULED");
    assert.equal(lesson.classType, "FLEXIBLE_PRIVATE");
    assert.ok(["PER_BOOKED_SESSION", "HOURLY"].includes(lesson.tuitionPolicy));
    assert.ok(lesson.endsAt < new Date());
    assert.equal(lesson.participants.length, 1);
    const [row] = lesson.participants;
    assert.equal(row.enrollmentId, lessons[0].participants[0].enrollmentId);
    assert.equal(row.prepaidRemaining, 1);
    assert.equal(row.attendanceStatus, "PENDING");
    assert.equal(row.makeUpForParticipantId, null);
    assert.equal(row.billabilityOverride, null);
  }
  const save = (lesson: typeof lessons[number], note?: string) => service.save(tutor, lesson.id, {
    revision: lesson.revision, delivered: true, participants: [
      { participantId: lesson.participants[0].participantId, attendanceStatus: "PRESENT", note },
    ],
  });
  // Use the real interactive transaction, but fail after the writes and before commit.
  const enrollmentId = lessons[0].participants[0].enrollmentId;
  async function snapshot(tx: Prisma.TransactionClient) {
    const lesson = await tx.lessonSession.findUniqueOrThrow({
      where: { id: ids[0], tutorId: tutor }, include: { participants: { orderBy: { id: "asc" } } },
    });
    const ledger = await tx.prepaidSessionLedger.findMany({ where: { enrollmentId }, orderBy: { id: "asc" } });
    const events = await tx.attendanceAuditEvent.findMany({ where: { lessonSessionId: ids[0] }, orderBy: { id: "asc" } });
    return { lesson, ledger, events, balance: ledger.reduce((sum, row) => sum + row.deltaSessions, 0) };
  }
  const before = await snapshot(db);
  const failure = new Error("Intentional failure before attendance commit");
  const failingDb = new Proxy(db, {
    get(target, key) {
      if (key !== "$transaction") return Reflect.get(target, key);
      return (run: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options: { isolationLevel: Prisma.TransactionIsolationLevel }) => target.$transaction(async tx => {
        await run(tx);
        const during = await snapshot(tx);
        assert.equal(during.lesson.status, "COMPLETED");
        assert.equal(during.events.length, before.events.length + 1);
        assert.equal(during.lesson.participants[0].attendanceStatus, "PRESENT");
        assert.equal(during.lesson.participants[0].note, "rollback probe");
        assert.equal(during.balance, before.balance - 1);
        assert.equal(during.ledger.length, before.ledger.length + 1);
        throw failure;
      }, options);
    },
  });
  await assert.rejects(createAttendanceService(failingDb).save(tutor, ids[0], {
    revision: lessons[0].revision, delivered: true, participants: [{
      participantId: lessons[0].participants[0].participantId, attendanceStatus: "PRESENT", note: "rollback probe",
    }],
  }), error => error === failure);
  assert.deepEqual(await snapshot(db), before);

  const results = await Promise.all(lessons.map(l => save(l)));
  assert.equal(results.filter(l => l.participants[0].prepaidCovered).length, 1);
  assert.equal(results.filter(l => l.participants[0].billable).length, 1);
  const fresh = await service.detail(tutor, ids[0]);
  assert.equal(fresh.participants[0].prepaidRemaining, 0);
  const race = await Promise.allSettled([save(fresh, "first"), save(fresh, "second")]);
  assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
  const rejected = race.find(r => r.status === "rejected");
  assert.equal(rejected?.reason.code, "STALE_REVISION");
} finally {
  await db.$disconnect();
}
