import { test } from "node:test";
import assert from "node:assert/strict";
import { ALLOWED_POLICIES, CLASS_TYPES, TUITION_POLICIES } from "../constants/class-rules.js";
import { ClassStatus, ClassType, TuitionPolicy } from "../generated/prisma/client.js";
import { ClassError, createClass, resolveCapacity, serializeClass, updateClass, validateCoverImagePath } from "../services/class-service.js";
import type { prisma } from "../config/prisma.js";
import { nextPriceDay, pricingDay, resolvePrice } from "../services/pricing-service.js";

test("creating a class seeds its first default price in the class write", async t => {
  const create = t.mock.fn(async ({ data }: { data: { tuitionAmount?: bigint; pricingTerms: { create: unknown } } }) => data);
  const db = { class: { create } } as unknown as Pick<typeof prisma, "class">;
  await createClass("tutor", {
    name: "Math", classType: ClassType.FIXED_GROUP, tuitionPolicy: TuitionPolicy.FIXED_MONTHLY, tuitionAmount: 200000,
  }, db);
  const [args] = create.mock.calls[0].arguments;
  assert.ok(args);
  const { data } = args;
  assert.equal(data.tuitionAmount, undefined);
  assert.deepEqual(data.pricingTerms.create, {
    amount: 200000n, effectiveFrom: pricingDay(), createdByUserId: "tutor",
  });
});

test("class edits preserve the current price and require confirmation to replace a pending price", async () => {
  const day = pricingDay();
  const effectiveFrom = nextPriceDay(TuitionPolicy.FIXED_MONTHLY, day);
  const current = { id: "current", enrollmentId: null, amount: 200000n, effectiveFrom: day, effectiveTo: null };
  const pending = { id: "pending", enrollmentId: null, amount: 250000n, effectiveFrom, effectiveTo: null };
  const saved = {
    status: ClassStatus.DRAFT, tuitionPolicy: TuitionPolicy.FIXED_MONTHLY, pricingTerms: [current],
    _count: { enrollments: 0, lessonSessions: 1 },
  };
  const writes: unknown[] = [];
  const tx = {
    $executeRaw: async () => {},
    class: { findFirst: async () => saved, update: async () => saved },
    pricingTerm: {
      create: async (args: unknown) => { writes.push(args); },
      update: async (args: unknown) => { writes.push(args); },
      delete: async (args: unknown) => { writes.push(args); },
    },
  };
  const db = { $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx) } as unknown as Pick<typeof prisma, "$transaction">;
  await updateClass("tutor", "class", { name: "New name", tuitionAmount: 200000 }, db);
  assert.deepEqual(writes, []);

  await updateClass("tutor", "class", { tuitionAmount: 250000 }, db);
  const previousDay = new Date(effectiveFrom);
  previousDay.setUTCDate(previousDay.getUTCDate() - 1);
  assert.deepEqual(writes, [
    { where: { id: "current" }, data: { effectiveTo: previousDay } },
    { data: { classId: "class", amount: 250000n, effectiveFrom, effectiveTo: null, createdByUserId: "tutor" } },
  ]);

  writes.length = 0;
  saved.pricingTerms.push(pending);
  await assert.rejects(updateClass("tutor", "class", { tuitionAmount: 230000 }, db), { code: "PRICE_ALREADY_SCHEDULED" });
  assert.deepEqual(writes, []);
  await updateClass("tutor", "class", { tuitionAmount: 230000, replacePendingPriceId: "pending" }, db);
  assert.deepEqual(writes, [
    { where: { id: "pending" } },
    { data: { classId: "class", amount: 230000n, effectiveFrom, effectiveTo: null, createdByUserId: "tutor" } },
  ]);

  writes.length = 0;
  saved._count.lessonSessions = 0;
  await updateClass("tutor", "class", { tuitionAmount: 240000, replacePendingPriceId: "pending" }, db);
  assert.deepEqual(writes, [
    { where: { id: "pending" } },
    { where: { id: "current" } },
    { data: { classId: "class", amount: 240000n, effectiveFrom: day, effectiveTo: null, createdByUserId: "tutor" } },
  ]);
});

test("price selection uses Vietnam dates, inclusive boundaries and only the matching enrollment override", () => {
  const day = pricingDay(new Date("2090-12-31T17:00:00Z"));
  assert.equal(day.toISOString(), "2091-01-01T00:00:00.000Z");
  assert.equal(nextPriceDay(TuitionPolicy.FIXED_MONTHLY, day).toISOString().slice(0, 10), "2091-02-01");
  assert.equal(nextPriceDay(TuitionPolicy.HOURLY, day).toISOString().slice(0, 10), "2091-01-02");
  const terms = [
    { enrollmentId: null, amount: 200000n, effectiveFrom: day, effectiveTo: null },
    { enrollmentId: "an", amount: 0n, effectiveFrom: day, effectiveTo: day },
  ];
  assert.equal(resolvePrice(terms, day, "an"), 0n);
  assert.equal(resolvePrice(terms, day, "binh"), 200000n);
  assert.equal(resolvePrice(terms, nextPriceDay(TuitionPolicy.HOURLY, day), "an"), 200000n);
  assert.equal(resolvePrice(terms, new Date("2090-12-31"), "an"), null);
});

test("every class type has an entry in ALLOWED_POLICIES", () => {
  for (const ct of CLASS_TYPES) {
    assert.ok(Array.isArray(ALLOWED_POLICIES[ct]), `Missing entry for ${ct}`);
    assert.ok(ALLOWED_POLICIES[ct].length > 0, `Empty policies for ${ct}`);
  }
});

test("every policy in ALLOWED_POLICIES is a valid TuitionPolicy enum value", () => {
  for (const [ct, policies] of Object.entries(ALLOWED_POLICIES)) {
    for (const p of policies) {
      assert.ok(TUITION_POLICIES.includes(p), `Invalid policy ${p} in ${ct}`);
    }
  }
});

test("fixed group has the three tuition policies defined in the use case", () => {
  assert.deepEqual(ALLOWED_POLICIES[ClassType.FIXED_GROUP], [
    TuitionPolicy.FIXED_MONTHLY,
    TuitionPolicy.PER_SCHEDULED_SESSION,
    TuitionPolicy.PER_ATTENDED_SESSION,
  ]);
});

test("prepaid package is available only for private class types", () => {
  assert.deepEqual(CLASS_TYPES.filter(type => ALLOWED_POLICIES[type].includes(TuitionPolicy.PREPAID_PACKAGE)), [
    ClassType.FIXED_PRIVATE,
    ClassType.FLEXIBLE_PRIVATE,
  ]);
  assert.deepEqual(ALLOWED_POLICIES[ClassType.COURSE], [
    TuitionPolicy.FIXED_COURSE_FEE,
    TuitionPolicy.PER_SCHEDULED_SESSION,
  ]);
});

test("workshop allows only ONE_TIME_WORKSHOP_FEE", () => {
  assert.deepEqual(ALLOWED_POLICIES[ClassType.WORKSHOP], [TuitionPolicy.ONE_TIME_WORKSHOP_FEE]);
});

test("PER_SESSION is allowed for FIXED_PRIVATE and FLEXIBLE_PRIVATE only", () => {
  for (const ct of CLASS_TYPES) {
    const allowed = ALLOWED_POLICIES[ct].includes(TuitionPolicy.PER_SESSION);
    if (ct === ClassType.FIXED_PRIVATE || ct === ClassType.FLEXIBLE_PRIVATE) {
      assert.ok(allowed, `PER_SESSION should be allowed for ${ct}`);
    } else {
      assert.ok(!allowed, `PER_SESSION should NOT be allowed for ${ct}`);
    }
  }
});

test("PER_BOOKED_SESSION is allowed only for FLEXIBLE_PRIVATE", () => {
  for (const ct of CLASS_TYPES) {
    const allowed = ALLOWED_POLICIES[ct].includes(TuitionPolicy.PER_BOOKED_SESSION);
    if (ct === ClassType.FLEXIBLE_PRIVATE) {
      assert.ok(allowed, `PER_BOOKED_SESSION should be allowed for ${ct}`);
    } else {
      assert.ok(!allowed, `PER_BOOKED_SESSION should NOT be allowed for ${ct}`);
    }
  }
});

test("FIXED_MONTHLY is allowed for FIXED_GROUP and FIXED_PRIVATE only", () => {
  for (const ct of CLASS_TYPES) {
    const allowed = ALLOWED_POLICIES[ct].includes(TuitionPolicy.FIXED_MONTHLY);
    if (ct === ClassType.FIXED_GROUP || ct === ClassType.FIXED_PRIVATE) {
      assert.ok(allowed, `FIXED_MONTHLY should be allowed for ${ct}`);
    } else {
      assert.ok(!allowed, `FIXED_MONTHLY should NOT be allowed for ${ct}`);
    }
  }
});

test("FIXED_COURSE_FEE is allowed only for COURSE", () => {
  for (const ct of CLASS_TYPES) {
    const allowed = ALLOWED_POLICIES[ct].includes(TuitionPolicy.FIXED_COURSE_FEE);
    if (ct === ClassType.COURSE) {
      assert.ok(allowed, `FIXED_COURSE_FEE should be allowed for ${ct}`);
    } else {
      assert.ok(!allowed, `FIXED_COURSE_FEE should NOT be allowed for ${ct}`);
    }
  }
});

test("no duplicate policies per class type", () => {
  for (const [ct, policies] of Object.entries(ALLOWED_POLICIES)) {
    const unique = new Set(policies);
    assert.equal(unique.size, policies.length, `Duplicate policies in ${ct}`);
  }
});

test("validateCoverImagePath accepts valid storage paths and null/empty values", () => {
  assert.equal(validateCoverImagePath(null), null);
  assert.equal(validateCoverImagePath(undefined), null);
  assert.equal(validateCoverImagePath("   "), null);
  assert.equal(
    validateCoverImagePath("  user-123/1710000000-abc123.webp  "),
    "user-123/1710000000-abc123.webp",
  );
});

test("validateCoverImagePath rejects traversal, leading slash, and non-string values", () => {
  assert.throws(() => validateCoverImagePath("../secret.png"), ClassError);
  assert.throws(() => validateCoverImagePath("/leading/slash.png"), ClassError);
  assert.throws(() => validateCoverImagePath(123), ClassError);
  assert.throws(() => validateCoverImagePath("a".repeat(501)), ClassError);
});

test("serializeClass includes coverImagePath", () => {
  const now = new Date("2026-01-01T00:00:00.000Z");
  const serialized = serializeClass({
    id: "cls-1",
    tutorId: "tutor-1",
    name: "IELTS Speaking",
    subject: "IELTS",
    description: "Small group",
    coverImagePath: "tutor-1/1710000000-xyz.webp",
    classType: ClassType.FIXED_GROUP,
    tuitionPolicy: TuitionPolicy.FIXED_MONTHLY,
    pricingTerms: [{ id: "default-price", enrollmentId: null, amount: 1500000n, effectiveFrom: new Date("2020-01-01"), effectiveTo: null }],
    capacity: 8,
    plannedSessionCount: null,
    selfEnrollmentEnabled: true,
    publicCode: "ABC123",
    status: ClassStatus.PUBLISHED,
    publishedAt: now,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    _count: { enrollments: 3 },
  });

  assert.equal(serialized.coverImagePath, "tutor-1/1710000000-xyz.webp");
  assert.equal(serialized.tuitionAmount, 1500000);
  assert.equal(serialized.enrollmentCount, 3);
});

test("resolveCapacity limits Fixed Private to one and leaves Flexible Private without a class-wide limit", () => {
  assert.equal(resolveCapacity(ClassType.FIXED_PRIVATE, null), 1);
  assert.equal(resolveCapacity(ClassType.FIXED_PRIVATE, undefined), 1);
  assert.equal(resolveCapacity(ClassType.FLEXIBLE_PRIVATE, null), null);
  assert.equal(resolveCapacity(ClassType.FLEXIBLE_PRIVATE, undefined), null);
  assert.equal(resolveCapacity(ClassType.FLEXIBLE_PRIVATE, 1), null);
  assert.equal(resolveCapacity(ClassType.FIXED_GROUP, null), null);
  assert.equal(resolveCapacity(ClassType.FIXED_GROUP, 12), 12);
});

test("creating a Flexible Private class persists a null capacity for legacy capacity input", async t => {
  const create = t.mock.fn(async ({ data }: { data: { capacity: number | null } }) => data);
  const db = { class: { create } } as unknown as Pick<typeof prisma, "class">;

  await createClass("tutor", {
    name: "Speaking", classType: ClassType.FLEXIBLE_PRIVATE, tuitionPolicy: TuitionPolicy.HOURLY,
    tuitionAmount: 200000, capacity: 1,
  }, db);

  assert.equal(create.mock.calls[0].arguments[0].data.capacity, null);
});

function archivedClassDb() {
  const updates: Record<string, unknown>[] = [];
  const saved = {
    id: "class", status: ClassStatus.ARCHIVED, classType: ClassType.FIXED_GROUP,
    tuitionPolicy: TuitionPolicy.FIXED_MONTHLY, capacity: 8, archivedAt: new Date("2026-01-01"),
    pricingTerms: [{ id: "p", enrollmentId: null, amount: 200000n, effectiveFrom: pricingDay(), effectiveTo: null }],
  };
  const tx = {
    $executeRaw: async () => {},
    enrollment: { count: async () => 0 },
    class: {
      findFirst: async () => saved,
      update: async ({ data }: { data: Record<string, unknown> }) => { updates.push(data); return { ...saved, ...data }; },
    },
    pricingTerm: { create: async () => {}, update: async () => {}, delete: async () => {} },
  };
  const db = { $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx) } as unknown as Pick<typeof prisma, "$transaction">;
  return { db, updates, saved };
}

test("an archived class can be restored as a draft, which clears the archive stamp", async () => {
  const { db, updates } = archivedClassDb();
  await updateClass("tutor", "class", { status: ClassStatus.DRAFT }, db);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].status, ClassStatus.DRAFT);
  assert.equal(updates[0].archivedAt, null);
  assert.equal(updates[0].publishedAt, undefined);
});

test("an archived class can be restored straight back to published", async () => {
  const { db, updates } = archivedClassDb();
  await updateClass("tutor", "class", { status: ClassStatus.PUBLISHED }, db);
  assert.equal(updates[0].status, ClassStatus.PUBLISHED);
  assert.equal(updates[0].archivedAt, null);
  assert.ok(updates[0].publishedAt instanceof Date);
});

test("an archived class accepts no other edit until it is restored", async () => {
  for (const input of [
    { name: "New name" },
    { status: ClassStatus.DRAFT, name: "New name" },
    { tuitionAmount: 300000 },
  ]) {
    const { db, updates } = archivedClassDb();
    await assert.rejects(updateClass("tutor", "class", input, db), (error: ClassError) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, "INVALID_STATE");
      assert.match(error.message, /Restore this class/);
      return true;
    }, JSON.stringify(input));
    assert.deepEqual(updates, [], JSON.stringify(input));
  }
});

test("restoring never lands back on archived", async () => {
  const { db, updates } = archivedClassDb();
  await assert.rejects(updateClass("tutor", "class", { status: ClassStatus.ARCHIVED }, db), { code: "INVALID_STATE" });
  assert.deepEqual(updates, []);
});
