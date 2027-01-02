import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { billingListPeriod, billingMonth, sessionCharge } from "../services/billing-rules.js";
import type { AttendanceStatus, Prisma, TuitionPolicy } from "../generated/prisma/client.js";

process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test";
process.env.SUPABASE_URL = "http://127.0.0.1:1";
process.env.SUPABASE_PUBLISHABLE_KEY = "test-key";
process.env.CLIENT_ORIGIN = "http://localhost:5173";
process.env.PORT = "4000";
const { createBillingService } = await import("../services/billing-service.js");
const { createBillingRouter } = await import("../routes/billing-routes.js");
const { listPaymentHistory } = await import("../services/payment-history.js");

const now = new Date("2026-12-25T08:00:00Z");
const lesson = {
  status: "COMPLETED" as const, attendance: "PRESENT" as AttendanceStatus,
  startsAt: new Date("2026-12-05T01:00:00Z"), endsAt: new Date("2026-12-05T02:15:00Z"),
  now, billabilityOverride: null, prepaid: false, claimed: false, rate: 175000n,
};
const tutorId = "11111111-1111-4111-8111-111111111111";
const classId = "22222222-2222-4222-8222-222222222222";
const enrollmentId = "33333333-3333-4333-8333-333333333333";
const studentId = "44444444-4444-4444-8444-444444444444";
const billId = "55555555-5555-4555-8555-555555555555";

test("bill search matches the displayed reference and keeps the other filters", async () => {
  const whereClauses: Prisma.BillWhereInput[] = [];
  const referenceQueries: { sql: string; values: unknown[] }[] = [];
  const bill = { id: billId, status: "ISSUED", totalAmount: 200000n, payment: null };
  const db = {
    bill: {
      findMany: async ({ where }: { where: Prisma.BillWhereInput }) => { whereClauses.push(where); return [bill]; },
      count: async () => 1,
      aggregate: async () => ({ _sum: { totalAmount: 200000n } }),
    },
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      referenceQueries.push({ sql: strings.join("?"), values });
      return [{ id: billId }];
    },
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
  };
  const service = createBillingService(db as unknown as Parameters<typeof createBillingService>[0]);
  await service.list(tutorId, { search: "bill", classId, status: "UNPAID", startsOn: "2026-11-01", endsOn: "2027-01-31" });
  assert.equal(referenceQueries.length, 0);
  assert.deepEqual(whereClauses[0].enrollment, { studentId: undefined, classId, class: { tutorId } });
  assert.deepEqual(whereClauses[0].payment, { is: null });
  assert.deepEqual(whereClauses[0].periodStartsOn, { lte: new Date("2027-01-31Z") });
  assert.deepEqual(whereClauses[0].periodEndsOn, { gte: new Date("2026-11-01Z") });
  assert.equal(whereClauses[0].OR, undefined);

  await service.list(tutorId, { search: "LL-555", classId });
  assert.match(referenceQueries[0].sql, /'BILL-' \|\| upper\(left\(b\.id::text, 8\)\)/);
  assert.deepEqual(referenceQueries[0].values, [tutorId, "%LL-555%", null]);
  assert.deepEqual(whereClauses[1].OR?.[1], { id: { in: [billId] } });
});

test("payment history filters through the end of the last Vietnam day", async () => {
  let sqlParts: unknown[] = [];
  const db = { $queryRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => { sqlParts = values; return []; } };
  await listPaymentHistory(tutorId, { startsOn: "2026-12-31", endsOn: "2027-01-01" },
    db as unknown as Parameters<typeof listPaymentHistory>[2]);
  const dateFilter = sqlParts.find((part): part is Prisma.Sql =>
    typeof part === "object" && part !== null && "sql" in part && String(part.sql).includes('"paidAt"'));
  assert.match(dateFilter?.sql ?? "", /"paidAt" >= .* AND "paidAt" < /);
  assert.deepEqual(dateFilter?.values, [new Date("2026-12-30T17:00:00Z"), new Date("2027-01-01T17:00:00Z")]);
});

test("five session policies apply the attendance matrix and exclude Pending from the preview", () => {
  const matrix: [TuitionPolicy, bigint[]][] = [
    ["PER_SCHEDULED_SESSION", [175000n, 175000n, 175000n]],
    ["PER_ATTENDED_SESSION", [175000n, 0n, 0n]],
    ["PER_SESSION", [175000n, 0n, 175000n]],
    ["PER_BOOKED_SESSION", [175000n, 175000n, 175000n]],
    ["HOURLY", [219000n, 219000n, 219000n]],
  ];
  const statuses: AttendanceStatus[] = ["PRESENT", "ABSENT", "NO_SHOW"];
  for (const [policy, amounts] of matrix) {
    assert.deepEqual(statuses.map((attendance) => sessionCharge(policy, { ...lesson, attendance }).amount), amounts);
    const pending = sessionCharge(policy, { ...lesson, attendance: "PENDING" });
    assert.equal(pending.amount, 0n);
    assert.equal(pending.pending, true);
  }
  assert.equal(sessionCharge("HOURLY", { ...lesson, rate: 97200n }).amount, 122000n);
  assert.equal(sessionCharge("PER_SESSION", { ...lesson, attendance: "ABSENT", billabilityOverride: true }).amount, 175000n);
  for (const excluded of [{ claimed: true }, { prepaid: true }, { billabilityOverride: false }, { status: "CANCELLED" as const }]) {
    assert.equal(sessionCharge("PER_SCHEDULED_SESSION", { ...lesson, ...excluded }).amount, 0n);
  }
});

test("monthly boundaries include leap day", () => {
  const { start, end } = billingMonth("2024-02");
  assert.equal(start.toISOString().slice(0, 10), "2024-02-01");
  assert.equal(end.toISOString().slice(0, 10), "2024-02-29");
});

test("billing list ranges require both dates and still accept month-only filters", () => {
  assert.throws(() => billingListPeriod({ startsOn: "2027-01-01" }), /valid date/);
  assert.throws(() => billingListPeriod({ startsOn: "2027-02-01", endsOn: "2027-01-31" }), /before the start/);
  assert.throws(() => billingListPeriod({ month: "2027-01", startsOn: "2027-01-01", endsOn: "2027-01-31" }), /month or a date range/);
  assert.deepEqual(billingListPeriod({ month: "2024-02" }), billingMonth("2024-02"));
});

const otherEnrollmentId = "66666666-6666-4666-8666-666666666666";
const otherStudentId = "77777777-7777-4777-8777-777777777777";

function billingFixture(policy: TuitionPolicy, { includeClassmate = false } = {}) {
  const enrolled = {
    id: enrollmentId, startsOn: new Date("2026-12-20Z"), endsOn: null, fixedFeeSnapshot: 350000n,
    student: { id: studentId, fullName: "An" }, billItems: [] as { itemType: string; billingMonth: Date | null }[], participants: [],
  };
  const bill = {
    id: billId, enrollmentId, status: "ISSUED", totalAmount: 750000n,
    enrollment: { studentId, classId }, payment: null as null | Record<string, unknown>,
  };
  const locks: string[] = [];
  const pendingEnrollments = new Set<string>();
  const enrollments = includeClassmate
    ? [enrolled, { ...enrolled, id: otherEnrollmentId, student: { id: otherStudentId, fullName: "Binh" } }]
    : [enrolled];
  let writes = 0;
  let packageClaim: { id: string } | null = null;
  const db = {
    class: { findFirst: async ({ where }: { where: { tutorId: string } }) => where.tutorId === tutorId ? { id: classId, name: "Math", tuitionPolicy: policy } : null },
    enrollment: { findFirst: async () => enrolled, findMany: async ({ where }: { where: { studentId?: string; id?: string } }) => enrollments.filter((row) =>
      (!where.studentId || row.student.id === where.studentId) && (!where.id || row.id === where.id)) },
    lessonParticipant: { findMany: async ({ where }: { where: { enrollmentId: { in: string[] } } }) =>
      where.enrollmentId.in.filter((id) => pendingEnrollments.has(id)).map((id) => ({
        enrollmentId: id, lessonSession: { id: "pending-lesson", startsAt: new Date("2026-12-22T08:00:00Z") },
      })) },
    pricingTerm: { findMany: async () => [
      { enrollmentId: null, amount: 800000n, effectiveFrom: new Date("2026-12-01Z"), effectiveTo: null },
      { enrollmentId, amount: 850000n, effectiveFrom: new Date("2026-12-20Z"), effectiveTo: null },
    ] },
    bill: {
      findFirst: async ({ where }: { where: { enrollment: { class: { tutorId: string } } } }) => where.enrollment.class.tutorId === tutorId ? bill : null,
      create: async ({ data }: { data: { totalAmount: bigint; items: { create: typeof enrolled.billItems } } }) => {
        writes += 1;
        if (data.items.create.some(item => item.itemType === "PREPAID_PACKAGE")) {
          packageClaim = { id: "package-item" };
          bill.totalAmount = data.totalAmount;
        }
        enrolled.billItems.push(...data.items.create);
        return { ...bill, totalAmount: data.totalAmount };
      },
      update: async ({ data }: { data: { status: string } }) => Object.assign(bill, data),
    },
    billItem: {
      findFirst: async ({ where }: { where: { bill?: object } }) => where.bill && bill.payment ? null : packageClaim,
      findMany: async () => enrolled.billItems.map((item) => ({ ...item, enrollmentId, billId })),
      updateMany: async () => { enrolled.billItems.length = 0; },
    },
    payment: { create: async ({ data }: { data: Record<string, unknown> }) => {
      writes += 1;
      bill.payment = data;
      return data;
    } },
    studentAccess: { findMany: async () => [] },
    $queryRaw: async (strings: TemplateStringsArray) => { locks.push(strings.join("")); },
    $transaction: async (run: (tx: unknown) => unknown) => run(db),
  };
  return { service: createBillingService(db as unknown as Parameters<typeof createBillingService>[0], () => now),
    locks, pendingEnrollments, writes: () => writes };
}

test("monthly anchor, enrollment override, adjustment and stale retry", async () => {
  const { service, writes } = billingFixture("FIXED_MONTHLY");
  const selection = { classId, month: "2026-12" };
  const draft = await service.preview(tutorId, selection);
  assert.equal(draft.rows[0].subtotal, 850000n);
  assert.equal(draft.attendancePending, false);
  assert.equal(draft.rows[0].periodStartsOn.toISOString().slice(0, 10), "2026-12-01");
  const input = { ...selection, revision: draft.revision, adjustments: [{ enrollmentId, amountDelta: -100000, description: "Discount" }] };
  assert.equal((await service.issue(tutorId, input)).bills[0].totalAmount, 750000n);
  const alreadyBilled = await service.preview(tutorId, selection);
  assert.equal(alreadyBilled.rows[0].existingMonthlyBillId, billId);
  assert.equal(alreadyBilled.rows[0].items.length, 0);
  await assert.rejects(service.issue(tutorId, input), /Preview them again/);
  assert.equal(writes(), 1);
});

test("enrollment options report dates outside the billing period without changing the historical list", async () => {
  const { service } = billingFixture("FIXED_MONTHLY", { includeClassmate: true });
  const november = await service.enrollments(tutorId, classId, false, { month: "2026-11" });
  const december = await service.enrollments(tutorId, classId, false, { month: "2026-12" });
  const history = await service.enrollments(tutorId, classId);
  assert.deepEqual(november.items.map(row => "outsidePeriod" in row && row.outsidePeriod), ["BEFORE_ENROLLMENT", "BEFORE_ENROLLMENT"]);
  assert.deepEqual(december.items.map(row => "outsidePeriod" in row && row.outsidePeriod), [null, null]);
  assert.equal(history.items.length, 2);
  await assert.rejects(service.enrollments(studentId, classId, false, { month: "2026-12" }), /not found/);
});

test("session options and preview both keep an ended enrollment with a valid make-up", async () => {
  const student = { id: studentId, fullName: "An", tutorId, status: "ACTIVE" };
  const enrolled = { id: enrollmentId, startsOn: new Date("2026-12-01Z"), endsOn: new Date("2026-12-06Z"), classId, student };
  const makeUp = {
    id: "make-up", enrollmentId, makeUpForParticipantId: "original", attendanceStatus: "PRESENT",
    unitRateSnapshot: 200000n, billabilityOverride: false,
    lessonSession: { id: "lesson", classId, tutorId, startsAt: new Date("2026-12-07T01:00Z"),
      endsAt: new Date("2026-12-07T02:00Z"), status: "COMPLETED", rosterMode: "SELECTED_PARTICIPANTS",
      class: { classType: "FIXED_PRIVATE", tutorId }, availabilitySlotId: null, topic: null },
    enrollment: enrolled,
    makeUpFor: { enrollmentId, attendanceStatus: "ABSENT", makeUpForParticipantId: null,
      lessonSession: { ...lesson, classId, tutorId }, makeUps: [{ id: "make-up" }] },
  };
  const db = {
    class: { findFirst: async () => ({ tuitionPolicy: "PER_SESSION" }) },
    enrollment: { findMany: async () => [enrolled] },
    lessonParticipant: { findMany: async () => [makeUp] },
    billItem: { findMany: async () => [] },
    prepaidSessionLedger: { findMany: async () => [] },
  };
  const service = createBillingService(db as unknown as Parameters<typeof createBillingService>[0], () => now);
  const scope = { startsOn: "2026-12-07", endsOn: "2026-12-07" };
  const expectEligible = async (eligible: boolean) => {
    const options = await service.enrollments(tutorId, classId, false, scope);
    assert.equal("outsidePeriod" in options.items[0] && options.items[0].outsidePeriod, eligible ? null : "AFTER_ENROLLMENT");
    const reviewed = await service.preview(tutorId, { classId, ...scope });
    assert.equal(reviewed.rows.length, eligible ? 1 : 0);
  };
  await expectEligible(true);
  makeUp.makeUpFor.attendanceStatus = "PRESENT";
  await expectEligible(false);
});

test("classmate pending blocks a class-wide bill but does not block billing the selected student", async () => {
  const { service, pendingEnrollments, writes } = billingFixture("FIXED_MONTHLY", { includeClassmate: true });
  const selection = { classId, month: "2026-12" };
  const previousClassPreview = await service.preview(tutorId, selection);
  pendingEnrollments.add(otherEnrollmentId);

  const blocked = await service.preview(tutorId, selection);
  assert.equal(blocked.attendancePending, true);
  assert.deepEqual(blocked.rows.map((row) => row.pendingLessons?.map(({ id }) => id)), [[], ["pending-lesson"]]);
  await assert.rejects(service.issue(tutorId, { ...selection, revision: previousClassPreview.revision }),
    { status: 409, code: "ATTENDANCE_PENDING" });
  assert.equal(writes(), 0);

  const onlyAn = { ...selection, studentId };
  const individual = await service.preview(tutorId, onlyAn);
  assert.equal(individual.attendancePending, false);
  assert.equal((await service.issue(tutorId, { ...onlyAn, revision: individual.revision })).bills.length, 1);
});

for (const policy of ["FIXED_COURSE_FEE", "ONE_TIME_WORKSHOP_FEE"] as const) {
  test(`${policy} previews the frozen fee while pending attendance blocks issuance`, async () => {
    const { service, pendingEnrollments, writes } = billingFixture(policy);
    pendingEnrollments.add(enrollmentId);
    const draft = await service.preview(tutorId, { classId, enrollmentId });
    assert.equal(draft.rows[0].subtotal, 350000n);
    assert.equal(draft.rows[0].items[0].quantity, 1);
    await assert.rejects(service.issue(tutorId, { classId, enrollmentId, revision: draft.revision }),
      { status: 409, code: "ATTENDANCE_PENDING" });
    assert.equal(writes(), 0);
  });
  test(`${policy} identifies the active bill when the fee was already issued`, async () => {
    const { service } = billingFixture(policy);
    const selection = { classId, enrollmentId };
    const draft = await service.preview(tutorId, selection);
    await service.issue(tutorId, { ...selection, revision: draft.revision });
    const reviewed = await service.preview(tutorId, selection);
    assert.equal(reviewed.rows[0].existingFixedFeeBillId, billId);
    assert.equal(reviewed.rows[0].items.length, 0);
  });
}

test("payment requires tutor ownership, full amount and a nonfuture date; paid bills cannot change", async () => {
  const { service, locks, writes } = billingFixture("FIXED_MONTHLY");
  const input = { method: "BANK_TRANSFER", paidAt: "2026-12-25", amount: "750000" };
  await assert.rejects(service.recordPayment(studentId, billId, input), /not found/);
  await assert.rejects(service.recordPayment(tutorId, billId, { ...input, paidAt: "2026-12-26" }), /not in the future/);
  await assert.rejects(service.recordPayment(tutorId, billId, { ...input, amount: "1" }), /full outstanding/);
  const result = await service.recordPayment(tutorId, billId, input);
  assert.equal(result.paymentStatus, "PAID");
  assert.equal(result.balanceDue, 0n);
  await assert.rejects(service.recordPayment(tutorId, billId, input), /unpaid/);
  await assert.rejects(service.void(tutorId, billId, { reason: "Correction" }), /unpaid/);
  assert(locks.some((query) => query.includes("public.bills") && query.includes("FOR UPDATE")));
  assert.equal(writes(), 1);
});

test("HTTP billing uses the verified tutor and returns whole VND strings", async () => {
  const { service } = billingFixture("FIXED_MONTHLY");
  const app = express();
  app.use(express.json());
  app.use(createBillingRouter(service, (req, res, next) => {
    res.locals.profile = { id: tutorId, fullName: "Test tutor", role: req.get("x-test-role") === "STUDENT" ? "STUDENT" : "TUTOR" };
    next();
  }));
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve) => { server.once("listening", resolve); });
    const address = server.address();
    assert(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/api/billing/preview`;
    const request = (role: string) => fetch(url, {
      method: "POST", headers: { "content-type": "application/json", "x-test-role": role },
      body: JSON.stringify({ classId, month: "2026-12", tutorId: studentId }),
    });
    assert.equal((await request("STUDENT")).status, 403);
    const response = await request("TUTOR");
    assert.equal(response.status, 200);
    const payload = await response.json() as { rows: { subtotal: string }[] };
    assert.equal(payload.rows[0].subtotal, "850000");
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("package billing skips attendance, applies the enrollment price or an override, and rejects replay", async () => {
  const { service, pendingEnrollments, writes } = billingFixture("PREPAID_PACKAGE");
  pendingEnrollments.add(enrollmentId);
  const selection = { classId, enrollmentId, packageSessions: 12 };
  const draft = await service.preview(tutorId, selection);
  assert.equal(draft.attendancePending, false);
  assert.deepEqual(draft.rows[0].lessons, []);
  assert.equal(draft.rows[0].subtotal, 850000n);
  assert.equal(draft.rows[0].items[0].packageSessions, 12);
  await assert.rejects(service.preview(tutorId, { ...selection, packageSessions: 1.5 }), /positive whole/);
  await assert.rejects(service.preview(tutorId, { ...selection, packageAmount: "0" }), /positive package amount/);

  const override = { ...selection, packageAmount: "2500000" };
  const revised = await service.preview(tutorId, override);
  const input = { ...override, revision: revised.revision };
  const issued = await service.issue(tutorId, input);
  assert.equal(issued.bills[0].totalAmount, 2500000n);
  assert.equal(issued.bills[0].paymentStatus, "UNPAID");
  await assert.rejects(service.issue(tutorId, input), /already has an unpaid package/);
  await service.recordPayment(tutorId, billId, { method: "CASH", paidAt: "2026-12-25", amount: "2500000" });
  await assert.rejects(service.issue(tutorId, input), /Preview them again/);
  assert.equal(writes(), 2);
});
