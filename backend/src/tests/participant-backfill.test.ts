import { test } from "node:test";
import assert from "node:assert/strict";
process.env.SUPABASE_URL ??= "https://test.supabase.co";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "test-key";
process.env.PORT ??= "3000";
process.env.CLIENT_ORIGIN ??= "http://localhost:5173";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
const { attachEnrollmentToFutureLessons } = await import("../services/participant-backfill.js");
import type { Prisma } from "../generated/prisma/client.js";

const classId = "20000000-0000-0000-0000-000000000001";
const enrollmentId = "20000000-0000-0000-0000-000000000002";
const toDay = (value: string) => new Date(`${value}T00:00:00.000Z`);

type Created = { data: { lessonSessionId: string; enrollmentId: string; unitRateSnapshot: bigint | null }[] };
function fixture(lessons: { id: string; startsAt: Date }[], prices: unknown[] = []) {
  const findManyArgs: Record<string, unknown>[] = [];
  const created: Created[] = [];
  let priceReads = 0;
  const tx = {
    lessonSession: {
      findMany: async (args: Record<string, unknown>) => { findManyArgs.push(args); return lessons; },
    },
    pricingTerm: { findMany: async () => { priceReads++; return prices; } },
    lessonParticipant: {
      createMany: async (args: Created) => { created.push(args); return { count: args.data.length }; },
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, findManyArgs, created, priceReads: () => priceReads };
}

test("backfill attaches a fixed-monthly enrollee to future lessons with a null rate snapshot", async () => {
  const f = fixture([
    { id: "lesson-a", startsAt: new Date("2090-01-04T02:00:00Z") },
    { id: "lesson-b", startsAt: new Date("2090-01-11T02:00:00Z") },
  ]);
  await attachEnrollmentToFutureLessons(
    f.tx,
    { id: classId, classType: "FIXED_GROUP", tuitionPolicy: "FIXED_MONTHLY" },
    enrollmentId,
    toDay("2090-01-01"),
    null,
  );
  // The lesson query targets only this class's future, scheduled, class-roster lessons.
  const where = f.findManyArgs[0].where as Record<string, unknown>;
  assert.equal(where.classId, classId);
  assert.equal(where.status, "SCHEDULED");
  assert.equal(where.rosterMode, "CLASS_ROSTER");
  assert.ok((where.startsAt as { gt: Date }).gt instanceof Date);
  // No price lookup for a non-rate policy; both lessons get a participant with null snapshot.
  assert.equal(f.priceReads(), 0);
  assert.deepEqual(f.created[0].data.map((row) => row.lessonSessionId), ["lesson-a", "lesson-b"]);
  assert.deepEqual(f.created[0].data.map((row) => row.unitRateSnapshot), [null, null]);
});

test("backfill snapshots the rate price for an hourly enrollee", async () => {
  const f = fixture(
    [{ id: "lesson-a", startsAt: new Date("2090-01-04T02:00:00Z") }],
    [{ enrollmentId: null, amount: 120000n, effectiveFrom: toDay("2089-01-01"), effectiveTo: null }],
  );
  await attachEnrollmentToFutureLessons(
    f.tx,
    { id: classId, classType: "FIXED_PRIVATE", tuitionPolicy: "HOURLY" },
    enrollmentId,
    toDay("2090-01-01"),
    null,
  );
  assert.equal(f.priceReads(), 1);
  assert.deepEqual(f.created[0].data.map((row) => row.unitRateSnapshot), [120000n]);
});

test("backfill skips lessons outside the enrollment window", async () => {
  const f = fixture([
    { id: "before", startsAt: new Date("2090-01-04T02:00:00Z") },
    { id: "inside", startsAt: new Date("2090-02-04T02:00:00Z") },
    { id: "after", startsAt: new Date("2090-03-04T02:00:00Z") },
  ]);
  await attachEnrollmentToFutureLessons(
    f.tx,
    { id: classId, classType: "FIXED_GROUP", tuitionPolicy: "FIXED_MONTHLY" },
    enrollmentId,
    toDay("2090-02-01"),
    toDay("2090-02-28"),
  );
  assert.deepEqual(f.created[0].data.map((row) => row.lessonSessionId), ["inside"]);
});

test("backfill does nothing for a flexible-private class", async () => {
  const f = fixture([{ id: "lesson-a", startsAt: new Date("2090-01-04T02:00:00Z") }]);
  await attachEnrollmentToFutureLessons(
    f.tx,
    { id: classId, classType: "FLEXIBLE_PRIVATE", tuitionPolicy: "HOURLY" },
    enrollmentId,
    toDay("2090-01-01"),
    null,
  );
  assert.equal(f.findManyArgs.length, 0);
  assert.equal(f.created.length, 0);
});

test("backfill writes nothing when there are no future lessons", async () => {
  const f = fixture([]);
  await attachEnrollmentToFutureLessons(
    f.tx,
    { id: classId, classType: "FIXED_GROUP", tuitionPolicy: "FIXED_MONTHLY" },
    enrollmentId,
    toDay("2090-01-01"),
    null,
  );
  assert.equal(f.created.length, 0);
});

test("backfill fails when a rate lesson has no configured price", async () => {
  const f = fixture([{ id: "lesson-a", startsAt: new Date("2090-01-04T02:00:00Z") }], []);
  await assert.rejects(
    attachEnrollmentToFutureLessons(
      f.tx,
      { id: classId, classType: "FIXED_PRIVATE", tuitionPolicy: "HOURLY" },
      enrollmentId,
      toDay("2090-01-01"),
      null,
    ),
    { code: "NO_PRICING" },
  );
  assert.equal(f.created.length, 0);
});
