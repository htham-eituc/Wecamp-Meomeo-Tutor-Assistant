// Opt-in only. Use a fresh, private /tmp/wm54-pg-XXXXXX cluster (data/,
// Unix socket in its parent, port 55454) with committed migrations and
// synthetic auth.users. Destroy the disposable cluster after running.
// ATTENDANCE_TEST_MODE=disposable-local WM54_PG_DIR=<root> npx tsx <this file>
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../../generated/prisma/client.js";
import { createAttendanceService } from "../../services/attendance-service.js";
import { ServiceError } from "../../services/service-error.js";

assert.equal(process.env.ATTENDANCE_TEST_MODE, "disposable-local");
const host = process.env.WM54_PG_DIR ?? "";
assert.match(host, /^\/tmp\/wm54-pg-[a-zA-Z0-9]{6}$/);
assert.equal(realpathSync(host), host);
assert.equal(statSync(host).mode & 0o077, 0);
assert.equal(statSync(host).uid, process.getuid?.());
assert.ok(statSync(host + "/.s.PGSQL.55454").isSocket());
// Billing imports the app singleton. Disable its default target before loading it.
// Only explicitly injected local clients below are used. No StudentAccess recipients.
Object.assign(process.env, {
  DATABASE_URL: "postgresql://127.0.0.1:1/unused", SUPABASE_URL: "http://127.0.0.1:1",
  SUPABASE_PUBLISHABLE_KEY: "fixture", PORT: "4000", CLIENT_ORIGIN: "http://127.0.0.1:1",
});
const { createBillingService } = await import("../../services/billing-service.js");

function client() {
  return new PrismaClient({ adapter: new PrismaPg({
    host, port: 55454, database: "attendance_test", user: "wm54_test", max: 1,
    connectionTimeoutMillis: 3000, statement_timeout: 8000, lock_timeout: 6000,
  }) });
}

async function verify(db: PrismaClient) {
  const [row] = await db.$queryRaw<{ pid: number; safe: boolean }[]>`
    SELECT pg_backend_pid() AS pid, (inet_server_addr() IS NULL
      AND current_database() = 'attendance_test' AND current_user = 'wm54_test'
      AND current_setting('data_directory') = ${host + "/data"}) AS safe`;
  assert.equal(row.safe, true);
  return row.pid;
}

const price = 100000n;
const day = new Date("2026-01-05T00:00:00Z");
const clock = () => new Date("2026-02-01T00:00:00Z");

async function fixture(db: PrismaClient) {
  return db.$transaction(async tx => {
    const tutorId = randomUUID();
    await tx.$executeRaw`INSERT INTO auth.users (id) VALUES (${tutorId}::uuid)`;
    await tx.appUser.create({ data: { id: tutorId, role: "TUTOR", fullName: "Race Tutor" } });
    const student = await tx.student.create({ data: { tutorId, fullName: "Race Student" } });
    const { id: classId } = await tx.class.create({ data: {
      tutorId, name: "Race Class", classType: "FIXED_GROUP", tuitionPolicy: "PER_ATTENDED_SESSION",
    } });
    const { id: enrollmentId } = await tx.enrollment.create({ data: { studentId: student.id, classId, startsOn: day } });
    await tx.pricingTerm.create({ data: { classId, createdByUserId: tutorId, amount: price, effectiveFrom: day } });
    const { id: lessonSessionId } = await tx.lessonSession.create({ data: {
      classId, tutorId, rosterMode: "CLASS_ROSTER", status: "COMPLETED",
      startsAt: day, endsAt: new Date(+day + 3600000),
    } });
    const participant = await tx.lessonParticipant.create({ data: {
      lessonSessionId, enrollmentId, unitRateSnapshot: price, attendanceStatus: "PRESENT",
    } });
    return { tutorId, classId, enrollmentId, lessonSessionId, participant };
  });
}

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function bounded<T>(promise: Promise<T>, ms = 3000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Transaction barrier timed out")), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// Only intercept a real interactive transaction. Keep all production transaction
// options, statements, validation and retry behavior, including Prisma rollbacks.
function instrument(db: PrismaClient, beforeCreate?: () => Promise<void>, beforeCommit?: (tx: Prisma.TransactionClient) => Promise<void>) {
  return new Proxy(db, {
    get(target, key) {
      if (key !== "$transaction") return Reflect.get(target, key);
      return (run: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) =>
        Array.isArray(run) ? target.$transaction(run) : target.$transaction(async tx => {
          const wrapped = beforeCreate ? new Proxy(tx, {
            get(inner, prop) {
              if (prop !== "bill") return Reflect.get(inner, prop);
              return new Proxy(inner.bill, {
                get(bill, method) {
                  if (method !== "create") return Reflect.get(bill, method);
                  return async (args: Prisma.BillCreateArgs) => {
                    await beforeCreate();
                    return bill.create(args);
                  };
                },
              });
            },
          }) : tx;
          const result = await run(wrapped);
          await beforeCommit?.(tx);
          return result;
        }, options);
    },
  });
}

async function settle<T>(work: Promise<T>) {
  const [result] = await Promise.allSettled([work]);
  return result;
}

// Wait for a real commit/rejection OR a confirmed PostgreSQL lock wait.
// Never require a transaction blocked by the paused owner to finish first.
async function overlap<T, U>(observer: PrismaClient, owner: number, waiter: number,
  start: (pause: () => Promise<void>) => Promise<T>, other: () => Promise<U>) {
  const ready = signal(), release = signal();
  const first = settle(start(async () => { ready.resolve(); await bounded(release.promise, 4000); }));
  let second: ReturnType<typeof settle<U>> | undefined;
  try {
    await bounded(Promise.race([ready.promise, first.then(result => {
      throw new Error("Transaction exited before barrier", { cause: result });
    })]));
    second = settle(other());
    let done = false;
    void second.then(() => { done = true; });
    const limit = Date.now() + 2500;
    while (!done) {
      const [row] = await observer.$queryRaw<{ blocked: boolean }[]>`
        SELECT ${owner}::int = ANY(pg_blocking_pids(${waiter}::int)) AS blocked`;
      if (row.blocked) break;
      assert.ok(Date.now() < limit, "No competing commit or lock wait observed");
    }
  } finally {
    release.resolve();
    await bounded(Promise.all([first, second]), 12000);
  }
  return [await first, await second] as const;
}

function conflict(result: PromiseSettledResult<unknown>, codes: string[]) {
  assert.equal(result.status, "rejected");
  assert.ok(result.reason instanceof ServiceError, String(result.reason));
  assert.equal(result.reason.status, 409);
  assert.ok(codes.includes(result.reason.code), result.reason.code);
}

for (const order of ["billing paused", "correction committed", "billing committed", "correction paused", "rollback"] as const) {
  test(order, { timeout: 25000 }, async () => {
    const observer = client(), a = client(), b = client();
    try {
      const [observerPid, aPid, bPid] = await Promise.all([observer, a, b].map(verify));
      assert.equal(new Set([observerPid, aPid, bPid]).size, 3);
      const { tutorId, classId, enrollmentId, lessonSessionId, participant } = await fixture(observer);
      const scope = { classId, startsOn: "2026-01-01", endsOn: "2026-01-31" };
      const preview = await createBillingService(b, clock).preview(tutorId, scope);
      const lesson = await createAttendanceService(a, clock).detail(tutorId, lessonSessionId);
      assert.equal(preview.rows.length, 1);
      assert.equal(preview.rows[0].subtotal, price);
      assert.equal(preview.rows[0].items.length, 1);
      assert.equal(preview.rows[0].items[0].lessonParticipantId, participant.id);
      assert.equal(preview.attendancePending, false);
      const [row] = lesson.participants;
      assert.equal(row.markLockReason, null);
      assert.equal(row.prepaidCovered, false);
      assert.equal(row.billabilityOverride, null);
      assert.equal(row.activeMakeUp, null);
      assert.equal(row.billable, true);
      const issue = (pause?: () => Promise<void>) =>
        createBillingService(instrument(b, pause), clock).issue(tutorId, { ...scope, revision: preview.revision });
      const correct = (pause?: () => Promise<void>) =>
        createAttendanceService(instrument(a, undefined, pause), clock).save(tutorId, lessonSessionId, {
          revision: lesson.revision, delivered: true,
          participants: [{ participantId: participant.id, attendanceStatus: "ABSENT" }],
        });

      const history = () => observer.attendanceAuditEvent.findMany({
        where: { lessonParticipantId: participant.id },
        select: { lessonSessionId: true, changedByUserId: true, previousAttendanceStatus: true, newAttendanceStatus: true },
      });
      if (order === "rollback") {
        const failure = new Error("Abort after real writes");
        const abort = async () => { throw failure; };
        await assert.rejects(correct(abort), error => error === failure);
        await assert.rejects(createBillingService(instrument(b, undefined, abort), clock)
          .issue(tutorId, { ...scope, revision: preview.revision }), error => error === failure);
        assert.deepEqual(await history(), []);
        assert.deepEqual(await createAttendanceService(observer, clock).detail(tutorId, lessonSessionId), lesson);
        assert.deepEqual(await observer.lessonParticipant.findUnique({ where: { id: participant.id } }), participant);
        assert.equal(await observer.bill.count({ where: { enrollmentId } }), 0);
        assert.equal(await observer.billItem.count({ where: { enrollmentId } }), 0);
        assert.equal(await observer.prepaidSessionLedger.count({ where: { enrollmentId } }), 0);
        return;
      }

      let billing: PromiseSettledResult<Awaited<ReturnType<typeof issue>>>;
      let attendance: PromiseSettledResult<Awaited<ReturnType<typeof correct>>>;
      if (order === "billing paused") {
        [billing, attendance] = await overlap(observer, bPid, aPid, issue, correct);
      } else if (order === "correction paused") {
        [attendance, billing] = await overlap(observer, aPid, bPid, correct, issue);
      } else if (order === "billing committed") {
        billing = await settle(issue());
        attendance = await settle(correct());
        assert.equal(billing.status, "fulfilled");
      } else {
        attendance = await settle(correct());
        billing = await settle(issue());
      }

      const current = await observer.lessonParticipant.findUniqueOrThrow({ where: { id: participant.id } });
      const bills = await observer.bill.findMany({ where: { enrollmentId }, include: { items: true, payment: true, adjustments: true } });
      const active = await observer.billItem.findMany({ where: { lessonParticipantId: participant.id, voidedAt: null } });
      const fresh = await createAttendanceService(observer, clock).detail(tutorId, lessonSessionId);
      console.log(order, "final", current.attendanceStatus, "active:", active.length,
        "bills:", bills.map(bill => [bill.status, bill.totalAmount]), "issue:", billing.status === "rejected" ? billing.reason?.code : "success",
        "correct:", attendance.status === "rejected" ? attendance.reason?.code : "success");
      assert.equal(await observer.prepaidSessionLedger.count({ where: { enrollmentId } }), 0);
      assert.deepEqual(await history(), attendance.status === "fulfilled" ? [{
        lessonSessionId, changedByUserId: tutorId, previousAttendanceStatus: "PRESENT", newAttendanceStatus: "ABSENT",
      }] : []);
      assert.equal(fresh.status, "COMPLETED");
      assert.equal(fresh.participants.length, 1);
      assert.equal(fresh.participants[0].attendanceStatus, current.attendanceStatus);
      assert.notEqual(fresh.revision, lesson.revision);
      assert.equal(current.unitRateSnapshot, price);
      assert.equal(current.note, null);
      assert.equal(current.billabilityOverride, null);
      assert.equal(await observer.billItem.count({ where: { enrollmentId } }), active.length);
      assert.equal(bills.length, active.length);
      assert.ok(active.length <= 1);
      assert.equal(billing.status, active.length ? "fulfilled" : "rejected");
      assert.equal(attendance.status, current.attendanceStatus === "ABSENT" ? "fulfilled" : "rejected");
      if (order === "correction committed") assert.equal(attendance.status, "fulfilled");
      if (attendance.status === "fulfilled") {
        assert.equal(current.attendanceStatus, "ABSENT");
        assert.equal(active.length, 0, "Corrected ABSENT lesson was charged");
        conflict(billing, ["BILLING_CONFLICT"]);
      } else {
        conflict(attendance, ["FINANCIAL_CONFLICT", "STALE_REVISION"]);
        assert.deepEqual(current, participant);
        assert.equal(active.length, 1);
        assert.equal(bills[0].status, "ISSUED");
        assert.equal(bills[0].totalAmount, price);
        assert.equal(bills[0].items.length, 1);
        assert.equal(bills[0].payment, null);
        assert.equal(bills[0].adjustments.length, 0);
        assert.equal(active[0].billId, bills[0].id);
        assert.equal(active[0].itemType, "SESSION");
        assert.equal(active[0].amount, price);
        assert.equal(active[0].unitAmount, price);
      }
    } finally {
      await Promise.all([observer, a, b].map(db => db.$disconnect()));
    }
  });
}

async function charge(db: PrismaClient) {
  const f = await fixture(db);
  const scope = { classId: f.classId, startsOn: "2026-01-01", endsOn: "2026-01-31" };
  const { revision } = await createBillingService(db, clock).preview(f.tutorId, scope);
  const input = { ...scope, revision, adjustments: [
    { enrollmentId: f.enrollmentId, amountDelta: -10000, description: "Discount" },
  ] };
  const issue = (connection: PrismaClient) => createBillingService(connection, clock).issue(f.tutorId, input);
  return { ...f, issue, input };
}

test("duplicate issuance preserves one adjusted bill, payment and notification", async () => {
  const a = client(), b = client(), observer = client();
  try {
    const [aPid, bPid] = await Promise.all([verify(a), verify(b), verify(observer)]);
    const f = await charge(observer);
    const userId = randomUUID();
    await observer.$executeRaw`INSERT INTO auth.users (id) VALUES (${userId}::uuid)`;
    await observer.appUser.create({ data: { id: userId, role: "STUDENT", fullName: "Local recipient" } });
    const { studentId } = await observer.enrollment.findUniqueOrThrow({ where: { id: f.enrollmentId } });
    await observer.studentAccess.create({ data: { userId, studentId, accessType: "SELF" } });
    const [winner, loser] = await overlap(observer, aPid, bPid,
      pause => f.issue(instrument(a, pause)), () => f.issue(b));
    assert.equal(winner.status, "fulfilled");
    conflict(loser, ["BILLING_CONFLICT"]);
    const read = () => observer.bill.findMany({ where: { enrollmentId: f.enrollmentId },
      include: { items: true, payment: true, adjustments: true } });
    const bills = await read();
    assert.equal(bills.length, 1);
    const [bill] = bills;
    assert.equal(bill.totalAmount, 90000n);
    assert.equal(bill.items.length, 1);
    assert.equal(bill.adjustments.length, 1);
    assert.equal(await observer.notification.count({ where: { recipientUserId: userId, resourcePath: "/student/balance" } }), 1);
    await createBillingService(a, clock).recordPayment(f.tutorId, bill.id, {
      amount: 90000, method: "CASH", paidAt: "2026-01-31",
    });
    const paid = await read();
    assert.equal(paid[0].payment?.amount, 90000n);
    await assert.rejects(f.issue(b), { code: "BILLING_CONFLICT" });
    assert.deepEqual(await read(), paid);
    assert.equal(await observer.notification.count({ where: { recipientUserId: userId, resourcePath: "/student/balance" } }), 2);
  } finally {
    await Promise.all([a, b, observer].map(db => db.$disconnect()));
  }
});

test("confirmed aborts retry twice at most, unknown outcomes never retry", async () => {
  const db = client();
  try {
    await verify(db);
    const f = await charge(db);
    for (const code of ["P2034", "40001", "40P01", "P2028", "ECONNRESET"]) {
      let attempts = 0;
      const failure = Object.assign(new Error("Injected after bill writes"), { code });
      const result = await settle(f.issue(instrument(db, undefined, async () => {
        attempts++;
        throw failure;
      })));
      if (code === "P2028" || code === "ECONNRESET") {
        assert.equal(attempts, 1);
        assert.equal(result.status, "rejected");
        assert.equal(result.reason, failure);
      } else {
        assert.equal(attempts, 3);
        conflict(result, ["BILLING_CONFLICT"]);
      }
      assert.equal(await db.bill.count({ where: { enrollmentId: f.enrollmentId } }), 0);
      assert.equal(await db.billItem.count({ where: { enrollmentId: f.enrollmentId } }), 0);
    }
    let count = 0;
    await f.issue(instrument(db, undefined, async () => {
      if (++count < 3) throw new Error("Adapter abort", { cause: { originalCode: count === 1 ? "40001" : "40P01" } });
    }));
    assert.equal(count, 3);
    assert.equal(await db.bill.count({ where: { enrollmentId: f.enrollmentId } }), 1);
    assert.equal(await db.billItem.count({ where: { enrollmentId: f.enrollmentId } }), 1);
  } finally { await db.$disconnect(); }
});

test("independent charges survive a real PostgreSQL deadlock with one full retry", async () => {
  const clients = [client(), client()];
  try {
    const keys = await Promise.all(clients.map(verify));
    const charges = await Promise.all(clients.map(charge));
    const ready = [signal(), signal()];
    const attempts = [0, 0];
    const results = await Promise.all(clients.map((db, i) =>
      charges[i].issue(instrument(db, undefined, async tx => {
        if (++attempts[i] !== 1) return;
        // Test-only transaction locks force a 40P01 after both real bill writes.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${keys[i]}::bigint)`;
        ready[i].resolve();
        await bounded(ready[1 - i].promise);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${keys[1 - i]}::bigint)`;
      }))));
    assert.deepEqual(attempts.sort(), [1, 2]);
    for (const [i, result] of results.entries()) {
      assert.equal(result.bills.length, 1);
      assert.equal(await clients[i].bill.count({ where: { enrollmentId: charges[i].enrollmentId } }), 1);
    }
  } finally { await Promise.all(clients.map(db => db.$disconnect())); }
});
