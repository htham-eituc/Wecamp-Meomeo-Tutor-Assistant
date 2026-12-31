import { test } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "../generated/prisma/client.js";

process.env.PORT ??= "4000";
process.env.CLIENT_ORIGIN ??= "http://localhost:5173";
process.env.DATABASE_URL ??= "postgresql://localhost/unused";
process.env.SUPABASE_URL ??= "https://example.invalid";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "test-key";
const { createDashboardService } = await import("../services/dashboard-service.js");

type Row = Record<string, unknown>;
const OPERATORS = ["gte", "gt", "lt", "lte", "not", "in", "is", "isNot", "equals"];
const num = (value: unknown) => (value instanceof Date ? +value : (value as number | bigint));

/** Enough of Prisma's `where` to run the dashboard's queries against in-memory rows. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, condition]) => {
    const value = row[key];
    if (condition === null || typeof condition !== "object" || condition instanceof Date) return num(value) === num(condition);
    const spec = condition as Row;
    if (!Object.keys(spec).some((name) => OPERATORS.includes(name))) {
      return value != null && matches(value as Row, spec);
    }
    return Object.entries(spec).every(([operator, operand]) => {
      switch (operator) {
        case "is": return operand === null ? value == null : value != null && matches(value as Row, operand as Row);
        case "isNot": return operand === null ? value != null : value == null || !matches(value as Row, operand as Row);
        case "not": return num(value) !== num(operand);
        case "gte": return num(value) >= num(operand);
        case "gt": return num(value) > num(operand);
        case "lt": return num(value) < num(operand);
        case "lte": return num(value) <= num(operand);
        case "in": return (operand as unknown[]).includes(value);
        default: return num(value) === num(operand);
      }
    });
  });
}

const T = "tutor-1";
const OTHER = "tutor-2";
const d = (value: string) => new Date(value);

const student = (id: string, tutorId: string, status: string, fullName = id) => ({ id, tutorId, status, fullName });
const students = [
  student("s1", T, "ACTIVE"), student("s2", T, "ACTIVE"), student("s3", T, "ACTIVE"), student("s4", T, "ARCHIVED"),
  ...["o1", "o2", "o3", "o4", "o5"].map((id) => student(id, OTHER, "ACTIVE")),
];

const mark = (tutorId: string, status: string, startsAt: string, attendanceStatus: string) =>
  ({ attendanceStatus, lessonSession: { tutorId, status, startsAt: d(startsAt) } });
const participantRows = [
  ...Array.from({ length: 3 }, () => mark(T, "COMPLETED", "2026-12-10T02:00:00Z", "PRESENT")),
  mark(T, "COMPLETED", "2026-12-11T02:00:00Z", "ABSENT"),
  mark(T, "COMPLETED", "2026-12-11T02:00:00Z", "PENDING"), // not marked yet: ignored
  mark(T, "SCHEDULED", "2026-12-20T02:00:00Z", "PRESENT"), // not confirmed: ignored
  mark(T, "COMPLETED", "2026-11-20T02:00:00Z", "ABSENT"), // last month: ignored
  ...Array.from({ length: 10 }, () => mark(OTHER, "COMPLETED", "2026-12-10T02:00:00Z", "PRESENT")), // someone else's
];

type BillInput = { id: string; tutorId: string; status: string; issuedAt: string; start: string; end: string; total: bigint; paid: boolean; student?: string };
const bill = (b: BillInput) => ({
  id: b.id, status: b.status, issuedAt: d(b.issuedAt), periodStartsOn: d(b.start), periodEndsOn: d(b.end), totalAmount: b.total,
  payment: b.paid ? { id: "p-" + b.id } : null,
  enrollment: { class: { tutorId: b.tutorId, name: "Class " + b.id }, student: { fullName: b.student ?? "Student " + b.id } },
});
const bills = [
  bill({ id: "b1", tutorId: T, status: "ISSUED", issuedAt: "2026-12-05T03:00:00Z", start: "2026-11-01", end: "2026-11-30", total: 500000n, paid: false }), // overdue
  bill({ id: "b2", tutorId: T, status: "ISSUED", issuedAt: "2026-12-10T03:00:00Z", start: "2026-11-01", end: "2026-11-30", total: 300000n, paid: true }),
  bill({ id: "b3", tutorId: T, status: "ISSUED", issuedAt: "2026-12-20T03:00:00Z", start: "2026-12-01", end: "2027-01-15", total: 200000n, paid: false }), // not due yet
  bill({ id: "b4", tutorId: T, status: "VOID", issuedAt: "2026-12-12T03:00:00Z", start: "2026-11-01", end: "2026-11-30", total: 400000n, paid: false }),
  bill({ id: "b5", tutorId: T, status: "ISSUED", issuedAt: "2026-11-15T03:00:00Z", start: "2026-10-01", end: "2026-10-31", total: 700000n, paid: true }),
  bill({ id: "b6", tutorId: T, status: "ISSUED", issuedAt: "2026-06-15T03:00:00Z", start: "2026-05-01", end: "2026-05-31", total: 999000n, paid: true }), // older than 6 months
  bill({ id: "b7", tutorId: OTHER, status: "ISSUED", issuedAt: "2026-12-06T03:00:00Z", start: "2026-11-01", end: "2026-11-30", total: 123456n, paid: false }),
  // 00:30 on 1 Jan in Vietnam: January's bill, even though UTC still says December.
  bill({ id: "b8", tutorId: T, status: "ISSUED", issuedAt: "2026-12-31T17:30:00Z", start: "2026-12-01", end: "2026-12-31", total: 50000n, paid: false }),
];

const member = (id: string, tutorId: string, status: string) => ({
  id: "e-" + id, classId: "c1", startsOn: d("2026-11-01"), endsOn: null, participationEndsAt: null, cancelledAt: null,
  createdAt: d("2026-11-01T00:00:00Z"), student: { id, fullName: id, status, tutorId },
});
const participant = (lessonId: string, who: ReturnType<typeof member>, attendanceStatus: string) => ({
  id: `${lessonId}-${who.id}`, lessonSessionId: lessonId, enrollmentId: who.id, attendanceStatus, makeUpForParticipantId: null,
  note: null, noteUpdatedAt: null, billabilityOverride: null, enrollment: who,
  _count: { makeUps: 0, ledgerEntries: 0, billItems: 0 }, makeUpFor: null, makeUps: [], ledgerEntries: [], billItems: [],
});
const [a, b, c, archived] = [member("s1", T, "ACTIVE"), member("s2", T, "ACTIVE"), member("s3", T, "ACTIVE"), member("s4", T, "ARCHIVED")];
const lesson = (id: string, tutorId: string, status: string, startsAt: string, endsAt: string, participants: ReturnType<typeof participant>[]) => ({
  id, classId: "c1", tutorId, status, startsAt: d(startsAt), endsAt: d(endsAt), rosterMode: "CLASS_ROSTER", availabilitySlotId: null,
  class: { tutorId, name: "English", classType: "FIXED_GROUP", tuitionPolicy: "PER_SESSION", status: "PUBLISHED",
    enrollments: [a, b, c, archived], pricingTerms: [] },
  participants,
});
const lessons = [
  lesson("yesterday", T, "COMPLETED", "2026-12-28T02:00:00Z", "2026-12-28T03:00:00Z", [participant("yesterday", a, "PRESENT")]),
  // Wednesday 08:00-09:00 in Vietnam, already marked by the tutor.
  lesson("l1", T, "COMPLETED", "2026-12-30T01:00:00Z", "2026-12-30T02:00:00Z", [participant("l1", a, "PRESENT"), participant("l1", b, "PENDING")]),
  // Cancelled lessons are still listed.
  lesson("l2", T, "CANCELLED", "2026-12-30T15:00:00Z", "2026-12-30T16:00:00Z", [participant("l2", a, "PENDING"), participant("l2", b, "PENDING")]),
  lesson("someone-else", OTHER, "SCHEDULED", "2026-12-30T08:00:00Z", "2026-12-30T09:00:00Z", []),
  // Saturday 19:30, nobody is on the lesson yet: the class roster fills in (the archived student does not count).
  lesson("l3", T, "SCHEDULED", "2027-01-02T12:30:00Z", "2027-01-02T13:30:00Z", []),
  lesson("next-week", T, "SCHEDULED", "2027-01-04T02:00:00Z", "2027-01-04T03:00:00Z", []),
];

function fakeDb() {
  const queries: { table: string; where: Row }[] = [];
  const run = <R extends Row>(table: string, rows: R[], where: Row) => {
    queries.push({ table, where });
    return rows.filter((row) => matches(row, where));
  };
  const sum = (rows: Row[]) => (rows.length ? rows.reduce((total, row) => total + (row.totalAmount as bigint), 0n) : null);
  const db = {
    $transaction: (operations: Promise<unknown>[]) => Promise.all(operations),
    student: { count: async ({ where }: { where: Row }) => run("student", students, where).length },
    lessonParticipant: {
      groupBy: async ({ where }: { where: Row }) => {
        const counts = new Map<string, number>();
        for (const row of run("lessonParticipant", participantRows, where)) {
          counts.set(row.attendanceStatus as string, (counts.get(row.attendanceStatus as string) ?? 0) + 1);
        }
        return [...counts].map(([attendanceStatus, count]) => ({ attendanceStatus, _count: { _all: count } }));
      },
      findMany: async () => [],
    },
    bill: {
      aggregate: async ({ where }: { where: Row }) => {
        const rows = run("bill", bills, where);
        return { _count: { _all: rows.length }, _sum: { totalAmount: sum(rows) } };
      },
      findMany: async ({ where }: { where: Row }) => run("bill", bills, where),
    },
    lessonSession: {
      findMany: async ({ where }: { where: Row }) =>
        run("lessonSession", lessons, where).sort((x, y) => +x.startsAt - +y.startsAt),
    },
  };
  return { db: db as unknown as PrismaClient, queries };
}

const clock = () => new Date("2026-12-30T05:00:00Z"); // Wednesday 12:00 in Vietnam

test("stats count only this tutor's data, this Vietnam month, and skip void bills", async () => {
  const { db } = fakeDb();
  const stats = await createDashboardService(db, clock).stats(T);
  assert.deepEqual(stats, {
    activeStudents: 3,
    attendanceRate: 0.75, // 3 present of 4 marked; pending, unconfirmed, last month and the other tutor are left out
    billedRevenue: 1_000_000, // b1 + b2 + b3; not the void b4, not November's b5, not January's b8
    unpaidCount: 3, // b1, b3 and b8, all time
    unpaidAmount: 750_000,
  });
  assert.doesNotThrow(() => JSON.stringify(stats), "no BigInt is left in the response");
  assert.deepEqual(Object.keys(stats), ["activeStudents", "attendanceRate", "billedRevenue", "unpaidCount", "unpaidAmount"]);
});

test("another tutor sees only their own numbers", async () => {
  const { db } = fakeDb();
  const service = createDashboardService(db, clock);
  const stats = await service.stats(OTHER);
  assert.equal(stats.activeStudents, 5);
  assert.equal(stats.unpaidCount, 1);
  assert.equal(stats.unpaidAmount, 123_456);
  assert.equal(stats.attendanceRate, 1);
  assert.deepEqual((await service.unpaidBills(OTHER)).map((row) => row.id), ["b7"]);
  assert.deepEqual((await service.lessons(OTHER)).map((row) => row.id), ["someone-else"]);
  assert.equal((await service.stats("nobody")).activeStudents, 0);
});

test("every query is limited to the tutor", async () => {
  const { db, queries } = fakeDb();
  const service = createDashboardService(db, clock);
  await Promise.all([service.stats(T), service.lessons(T), service.unpaidBills(T), service.trends(T)]);
  assert.ok(queries.length >= 10);
  for (const { table, where } of queries) {
    assert.match(JSON.stringify(where), new RegExp(`"tutorId":"${T}"`), `${table} query has no tutor filter`);
  }
});

test("lessons run from today to the end of the week, with cancelled ones, in time order", async () => {
  const { db } = fakeDb();
  const result = await createDashboardService(db, clock).lessons(T);
  assert.deepEqual(result, [
    { id: "l1", classId: "c1", date: "2026-12-30", startTime: "08:00", endTime: "09:00", className: "English", studentCount: 2, status: "completed", attendanceStarted: true },
    { id: "l2", classId: "c1", date: "2026-12-30", startTime: "22:00", endTime: "23:00", className: "English", studentCount: 2, status: "cancelled", attendanceStarted: false },
    { id: "l3", classId: "c1", date: "2027-01-02", startTime: "19:30", endTime: "20:30", className: "English", studentCount: 3, status: "scheduled", attendanceStarted: false },
  ]);
});

test("unpaid bills list every issued unpaid bill with the billing month and the end of the period as due date", async () => {
  const { db } = fakeDb();
  const result = (await createDashboardService(db, clock).unpaidBills(T)).sort((x, y) => x.id.localeCompare(y.id));
  assert.deepEqual(result, [
    { id: "b1", studentName: "Student b1", className: "Class b1", period: "2026-11", amount: 500000, dueDate: "2026-11-30" },
    { id: "b3", studentName: "Student b3", className: "Class b3", period: "2026-12", amount: 200000, dueDate: "2027-01-15" },
    { id: "b8", studentName: "Student b8", className: "Class b8", period: "2026-12", amount: 50000, dueDate: "2026-12-31" },
  ]);
  assert.ok(result.every((row) => typeof row.amount === "number"));
});

test("trends list 6 months, oldest first, and the payment split adds up to what stats call billed", async () => {
  const { db } = fakeDb();
  const service = createDashboardService(db, clock);
  const trends = await service.trends(T);
  assert.deepEqual(trends.revenueByMonth, [
    { month: "2026-07", label: "Jul", amount: 0 },
    { month: "2026-08", label: "Aug", amount: 0 },
    { month: "2026-09", label: "Sep", amount: 0 },
    { month: "2026-10", label: "Oct", amount: 0 },
    { month: "2026-11", label: "Nov", amount: 700000 },
    { month: "2026-12", label: "Dec", amount: 1_000_000 },
  ]);
  assert.deepEqual(trends.paymentStatusThisMonth, { paid: 300000, unpaid: 200000, overdue: 500000 });
  const { paid, unpaid, overdue } = trends.paymentStatusThisMonth;
  const { billedRevenue } = await service.stats(T);
  assert.equal(paid + unpaid + overdue, billedRevenue);
  assert.equal(trends.revenueByMonth.at(-1)?.amount, billedRevenue);
  assert.doesNotThrow(() => JSON.stringify(trends));
});

test("shortly after Vietnam midnight on 1 January the new month starts", async () => {
  const { db } = fakeDb();
  const newYear = () => new Date("2026-12-31T18:00:00Z");
  const service = createDashboardService(db, newYear);
  const stats = await service.stats(T);
  assert.equal(stats.billedRevenue, 50000); // only b8
  const trends = await service.trends(T);
  assert.equal(trends.revenueByMonth.at(-1)?.month, "2027-01");
  assert.equal(trends.revenueByMonth.at(-2)?.amount, 1_000_000);
  assert.deepEqual(trends.paymentStatusThisMonth, { paid: 0, unpaid: 0, overdue: 50000 }); // due 31 Dec, now 1 Jan
});
