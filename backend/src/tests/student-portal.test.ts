import { test } from "node:test";
import assert from "node:assert/strict";
import express, { type RequestHandler } from "express";
import { createStudentPortalRouter } from "../routes/student-portal-routes.js";
import {
  createStudentPortalService,
  isStudentLesson,
  localParts,
  parseRange,
  summarizeBills,
  toBillView,
  toLessonView,
  type Db,
} from "../services/student-portal-service.js";

const ME = "22222222-2222-4222-8222-222222222222";
const CLASS_ID = "aaaaaaaa-0000-4000-8000-000000000001";

test("lesson times are shown in Vietnam time", () => {
  assert.deepEqual(localParts(new Date("2026-12-22T12:30:00Z")), { date: "2026-12-22", time: "19:30" });
  // 23:00 UTC is already the next morning in Vietnam.
  assert.deepEqual(localParts(new Date("2026-12-22T23:00:00Z")), { date: "2026-12-23", time: "06:00" });
});

test("date ranges are validated and read as Vietnam days", () => {
  assert.deepEqual(parseRange(undefined, ""), {});
  assert.deepEqual(parseRange("2026-12-01", "2026-12-08"), {
    gte: new Date("2026-11-30T17:00:00Z"),
    lt: new Date("2026-12-07T17:00:00Z"),
  });
  assert.throws(() => parseRange("01/12/2026", undefined), { status: 400 });
  assert.throws(() => parseRange("2026-12-08", "2026-12-01"), { status: 400 });
  assert.throws(() => parseRange("2026-01-01", "2028-01-01"), { status: 400 });
});

test("lessons carry attendance, make-up and cancellation details", () => {
  const view = toLessonView({
    id: "p1", lessonSessionId: "l1", enrollmentId: "e1", attendanceStatus: "ABSENT", billabilityOverride: null,
    unitRateSnapshot: null, makeUpForParticipantId: "p0", note: "Sick", noteUpdatedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
    lessonSession: {
      id: "l1", classId: CLASS_ID, startsAt: new Date("2026-12-22T12:30:00Z"), endsAt: new Date("2026-12-22T14:00:00Z"),
      status: "CANCELLED", topic: "Fractions", cancellationReason: "Tutor ill",
      class: { name: "Toán 9", tutor: { fullName: "Cô Lan" } },
    },
    makeUpFor: { lessonSession: { startsAt: new Date("2026-12-15T12:30:00Z") } },
    enrollment: { participationEndsAt: null, cancelledAt: null, startsOn: new Date("2026-12-01"), endsOn: null }, billItems: [], ledgerEntries: [],
  });
  assert.equal(view.date, "2026-12-22");
  assert.equal(view.start, "19:30");
  assert.equal(view.end, "21:00");
  assert.equal(view.attendance, "ABSENT");
  assert.equal(view.makeUpFor, "2026-12-15");
  assert.equal(view.cancellationReason, "Tutor ill");
  assert.equal(view.tutorNote, "Sick");
});

type LessonRow = Parameters<typeof toLessonView>[0];

function lessonRow(startsAt: string, enrollment: { startsOn: string; endsOn: string | null }, overrides: Partial<LessonRow> = {}): LessonRow {
  const start = new Date(startsAt);
  return {
    id: `p-${startsAt}`, lessonSessionId: `l-${startsAt}`, enrollmentId: "e1", attendanceStatus: "PENDING", billabilityOverride: null,
    unitRateSnapshot: null, makeUpForParticipantId: null, note: null, noteUpdatedAt: null, createdAt: start, updatedAt: start,
    lessonSession: {
      id: `l-${startsAt}`, classId: CLASS_ID, startsAt: start, endsAt: new Date(start.getTime() + 3_600_000),
      status: "SCHEDULED", topic: null, cancellationReason: null, class: { name: "Toán 9", tutor: { fullName: "Cô Lan" } },
    },
    makeUpFor: null, billItems: [], ledgerEntries: [],
    enrollment: { participationEndsAt: null, cancelledAt: null, startsOn: new Date(enrollment.startsOn), endsOn: enrollment.endsOn ? new Date(enrollment.endsOn) : null },
    ...overrides,
  };
}

test("only lessons within the enrollment dates are shown, both days included", () => {
  const dates = { startsOn: "2026-12-10", endsOn: "2026-12-20" };
  const shown = (startsAt: string, enrollment: { startsOn: string; endsOn: string | null } = dates) => isStudentLesson(lessonRow(startsAt, enrollment));
  // Vietnam midnight is 17:00 UTC the day before.
  assert.equal(shown("2026-12-09T16:59:00Z"), false);
  assert.equal(shown("2026-12-09T17:00:00Z"), true);
  assert.equal(shown("2026-12-20T16:59:00Z"), true);
  assert.equal(shown("2026-12-20T17:00:00Z"), false);
  assert.equal(shown("2027-06-01T03:00:00Z", { startsOn: "2026-12-10", endsOn: null }), true);
});

test("lessons outside the enrollment dates stay when the tutor recorded something", () => {
  const shown = (overrides: Partial<LessonRow>) =>
    isStudentLesson(lessonRow("2026-12-25T03:00:00Z", { startsOn: "2026-12-10", endsOn: "2026-12-20" }, overrides));
  assert.equal(shown({}), false);
  for (const attendanceStatus of ["PRESENT", "ABSENT", "NO_SHOW"] as const) assert.equal(shown({ attendanceStatus }), true);
  assert.equal(shown({ note: "Bring workbook", noteUpdatedAt: new Date("2026-12-25T04:00Z") }), true);
  assert.equal(shown({ billabilityOverride: false }), true);
  assert.equal(shown({ makeUpForParticipantId: "p0" }), true);
  assert.equal(shown({ billItems: [{ id: "i1" }] }), true);
  assert.equal(shown({ ledgerEntries: [{ id: "g1" }] }), true);
});

test("the lessons route leaves out future lessons after the enrollment ended and keeps no-show as is", async () => {
  const dates = { startsOn: "2026-12-10", endsOn: "2026-12-20" };
  const { db } = recordingDb([CLASS_ID], [
    lessonRow("2026-12-15T03:00:00Z", dates, { attendanceStatus: "NO_SHOW" }),
    lessonRow("2026-12-20T03:00:00Z", dates),
    lessonRow("2026-12-22T03:00:00Z", dates),
  ]);
  const { items } = await createStudentPortalService(db).lessons(ME, {});
  assert.deepEqual(items.map((item) => [item.date, item.attendance]), [["2026-12-15", "NO_SHOW"], ["2026-12-20", "PENDING"]]);
});

test("bill total already includes adjustments, and a payment settles it", () => {
  const row: Parameters<typeof toBillView>[0] = {
    id: "b1", enrollmentId: "e1", status: "ISSUED", periodStartsOn: new Date("2026-12-01"), periodEndsOn: new Date("2026-12-31"),
    totalAmount: 1_000_000n, issuedAt: new Date("2026-12-01T01:00:00Z"), note: null, voidedAt: null, voidReason: null,
    createdAt: new Date(), updatedAt: new Date(),
    enrollment: { classId: CLASS_ID, class: { name: "Toán 9" } },
    items: [{
      id: "i1", billId: "b1", enrollmentId: "e1", itemType: "MONTHLY", packageSessions: null, lessonParticipantId: null,
      billingMonth: new Date("2026-12-01"), description: "Tuition 12/2026", quantity: 1 as never,
      unitAmount: 1_200_000n, amount: 1_200_000n, voidedAt: null, createdAt: new Date(), lessonParticipant: null,
    }],
    adjustments: [{ id: "a1", billId: "b1", amountDelta: -200_000n, description: "Sibling discount", createdByUserId: "t", createdAt: new Date() }],
    payment: { id: "pay1", billId: "b1", amount: 1_000_000n, paidAt: new Date("2026-12-05T03:00:00Z"), method: "CASH", note: null, createdAt: new Date() },
  };
  const paid = toBillView(row);
  const unpaid = toBillView({ ...row, payment: null });
  assert.deepEqual([paid.total, paid.paid, paid.remaining, paid.status], [1_000_000, 1_000_000, 0, "PAID"]);
  assert.deepEqual([unpaid.total, unpaid.paid, unpaid.remaining, unpaid.status], [1_000_000, 0, 1_000_000, "UNPAID"]);
  assert.equal(paid.items[0].date, "2026-12-01");
  assert.deepEqual(summarizeBills([paid, unpaid]), { total: 2_000_000, paid: 1_000_000, remaining: 1_000_000 });
});

test("bill lines follow the lesson dates even when they were created together", () => {
  const createdAt = new Date("2026-12-31T03:00:00Z");
  const line = (id: string, startsAt: string) => ({
    id, billId: "b1", enrollmentId: "e1", itemType: "SESSION" as const, packageSessions: null, lessonParticipantId: `p-${id}`, billingMonth: null,
    description: "Lesson tuition", quantity: 1 as never, unitAmount: 200_000n, amount: 200_000n, voidedAt: null, createdAt,
    lessonParticipant: { lessonSession: { startsAt: new Date(startsAt) } },
  });
  const view = toBillView({
    id: "b1", enrollmentId: "e1", status: "ISSUED", periodStartsOn: new Date("2026-12-01"), periodEndsOn: new Date("2026-12-31"),
    totalAmount: 600_000n, issuedAt: createdAt, note: null, voidedAt: null, voidReason: null, createdAt, updatedAt: createdAt,
    enrollment: { classId: CLASS_ID, class: { name: "Toán 9" } }, adjustments: [], payment: null,
    items: [line("c", "2026-12-22T12:30:00Z"), line("a", "2026-12-08T12:30:00Z"), line("b", "2026-12-15T12:30:00Z")],
  });
  assert.deepEqual(view.items.map((item) => item.date), ["2026-12-08", "2026-12-15", "2026-12-22"]);
});

/** Records every query so tests can check it is limited to the caller's own enrollments. */
function recordingDb(enrolledClasses: string[] = [CLASS_ID], lessons: LessonRow[] = []) {
  const calls: { model: string; args: { where?: Record<string, unknown> } }[] = [];
  const record = (model: string, result: (args: { where?: Record<string, unknown> }) => unknown) =>
    async (args: { where?: Record<string, unknown> }) => {
      calls.push({ model, args });
      return result(args);
    };
  const db = {
    studentAccess: { count: record("studentAccess", () => 1) },
    enrollment: {
      count: record("enrollment", (args) => (args.where?.classId === undefined || enrolledClasses.includes(args.where.classId as string) ? 1 : 0)),
      findMany: record("enrollment", () => []),
    },
    lessonParticipant: { findMany: record("lessonParticipant", () => lessons) },
    bill: { findMany: record("bill", () => []) },
    prepaidSessionLedger: { groupBy: record("prepaidSessionLedger", () => []) },
  } as unknown as Db;
  return { db, calls };
}

const scopedTo = (userId: string) => ({ student: { access: { some: { userId } } } });

test("every query is limited to the caller's own enrollments", async () => {
  const { db, calls } = recordingDb();
  const service = createStudentPortalService(db);
  await service.linkStatus(ME);
  await service.lessons(ME, { classId: CLASS_ID, from: "2026-12-01", to: "2026-12-31" });
  await service.bills(ME, {});

  for (const { model, args } of calls) {
    const where = args.where!;
    if (model === "studentAccess") assert.equal(where.userId, ME);
    else if (model === "enrollment") assert.deepEqual(where.student, scopedTo(ME).student);
    else assert.deepEqual((where.enrollment as Record<string, unknown>).student, scopedTo(ME).student, model);
  }
});

test("a class the student is not enrolled in is reported as not found", async () => {
  const { db, calls } = recordingDb([]);
  const service = createStudentPortalService(db);
  await assert.rejects(service.lessons(ME, { classId: CLASS_ID }), { status: 404 });
  await assert.rejects(service.bills(ME, { classId: CLASS_ID }), { status: 404 });
  assert.ok(!calls.some((c) => c.model === "lessonParticipant" || c.model === "bill"));
  await assert.rejects(service.lessons(ME, { classId: "not-a-uuid" }), { status: 400 });
});

test("routes require a student session and use its account id", async () => {
  const seen: string[] = [];
  const fakeService = {
    linkStatus: async (userId: string) => { seen.push(userId); return { linked: true, enrollmentCount: 1 }; },
    lessons: async (userId: string) => { seen.push(userId); return { items: [] }; },
    bills: async (userId: string) => { seen.push(userId); return { items: [], summary: { total: 0, paid: 0, remaining: 0 }, prepaid: [] }; },
  };
  // The token names the role; the profile id is fixed per role.
  const fakeAuth: RequestHandler = (req, res, next) => {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token) { res.status(401).json({ error: "A Bearer access token is required." }); return; }
    res.locals.profile = { id: token === "tutor" ? "tutor-id" : ME, fullName: "x", role: token === "tutor" ? "TUTOR" : "STUDENT" } as never;
    next();
  };
  const app = express().use(createStudentPortalRouter(fakeService as never, fakeAuth));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const get = (path: string, token?: string) =>
      fetch(`http://127.0.0.1:${address.port}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

    assert.equal((await get("/api/student/lessons")).status, 401);
    assert.equal((await get("/api/student/bills", "tutor")).status, 403);
    for (const path of ["/api/student/link-status", "/api/student/lessons?userId=someone-else", "/api/student/bills"]) {
      assert.equal((await get(path, "student")).status, 200, path);
    }
    assert.deepEqual(seen, [ME, ME, ME]);
  } finally {
    server.close();
  }
});
