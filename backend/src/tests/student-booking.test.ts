import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { prisma } from "../config/prisma.js";

process.env.SUPABASE_URL ??= "https://test.supabase.co";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "test-key";
process.env.PORT ??= "3000";
process.env.CLIENT_ORIGIN ??= "http://localhost:5173";
process.env.DATABASE_URL = "postgresql://localhost/unused";
const { createStudentBookingService, canCancel } = await import("../services/student-booking-service.js");

function fixture() {
  const tutorId = randomUUID(), userId = randomUUID(), classId = randomUUID(), slotId = randomUUID();
  const startsAt = new Date("2090-01-01T17:30Z");
  const endsAt = new Date(+startsAt + 3600000);
  const slot = { id: slotId, tutorId, startsAt, endsAt, isOpen: true };
  const term = { enrollmentId: null, amount: 100000n, effectiveFrom: new Date(0), effectiveTo: null };
  const member = { id: randomUUID(), classId, startsOn: new Date(0), endsOn: null as Date | null,
    student: { tutorId }, class: { name: "Piano", tutor: { fullName: "An" }, tutorId,
      classType: "FLEXIBLE_PRIVATE", tuitionPolicy: "PER_SESSION", pricingTerms: [term] } };
  const lesson = { id: randomUUID(), tutorId, classId, startsAt, endsAt, availabilitySlotId: slotId,
    class: member.class, status: "SCHEDULED", participants: [{ attendanceStatus: "PENDING" }] };
  const state = { booked: false, conflict: false, owned: true, replacement: false, source: classId };
  const events: unknown[] = [];
  const tx = {
    enrollment: { findMany: async () => [member] },
    tutorAvailabilitySlot: {
      findMany: async () => slot.isOpen ? [slot] : [],
      update: async () => { slot.isOpen = false; },
      create: async () => { state.replacement = true; return { id: "replacement" }; },
    },
    lessonSession: {
      findFirst: async ({ where }: { where: { OR?: unknown; participants?: unknown } }) => {
        if (where.OR) return state.conflict ? { id: "overlap" } : null;
        assert.deepEqual(where.participants, { some: { enrollment: { student: { access: { some: { userId } } } } } });
        return state.booked && state.owned ? lesson : null;
      },
      create: async ({ data }: { data: { participants: unknown } }) => {
        assert.deepEqual(data.participants, { create: { enrollmentId: member.id, unitRateSnapshot: member.class.tuitionPolicy === "PREPAID_PACKAGE" ? null : term.amount } });
        state.booked = true;
        return { id: lesson.id };
      },
      findMany: async () => [],
      updateMany: async () => { lesson.status = "CANCELLED"; return { count: 1 }; },
    },
    lessonParticipant: { findFirst: async () => null },
    notificationOutbox: {
      findMany: async () => [{ payload: { classId: state.source, result: { kind: "availability", items: [slot] } } }],
      create: async ({ data }: { data: unknown }) => events.push(data),
    },
    $queryRaw: async () => [slot],
  };
  const db = { ...tx, $transaction: async (run: (client: typeof tx) => unknown) => run(tx) };
  const service = createStudentBookingService(db as unknown as typeof prisma);
  return { service, userId, state, member, slot, term, events, lesson, input: { classId, slotId } };
}

test("UC18 confirms once, preserves the agreed rate and reopens the time once on cancellation", async () => {
  const { service, userId, state, input, events, slot, lesson } = fixture();
  const [choice] = await service.list(userId);
  const [item] = choice.slots;
  assert.equal(item.date, "2090-01-02");
  const request = { ...input, revision: item.revision };
  const saved = await service.book(userId, request);
  assert.equal(saved.id, lesson.id);
  assert.equal(slot.isOpen, false);
  assert.equal((await service.book(userId, request)).id, lesson.id);
  assert.equal(events.length, 1);
  state.owned = false;
  await assert.rejects(service.book(userId, request), { status: 409 });
  await assert.rejects(service.cancel(userId, lesson.id), { status: 404 });
  state.owned = true;
  await service.cancel(userId, lesson.id);
  await service.cancel(userId, lesson.id);
  assert.equal(state.replacement, true);
  assert.equal(events.length, 2);
  assert.equal(lesson.status, "CANCELLED");
});

test("UC18 rejects conflicting, repriced, unrelated and out-of-enrollment slots", async () => {
  const { service, userId, state, input, member, term, events } = fixture();
  const request = { ...input, revision: (await service.list(userId))[0].slots[0].revision };
  state.conflict = true;
  await assert.rejects(service.book(userId, request), { status: 409 });
  state.conflict = false;
  term.amount++;
  await assert.rejects(service.book(userId, request), { status: 409 });
  state.source = randomUUID();
  assert.deepEqual((await service.list(userId))[0].slots, []);
  state.source = input.classId;
  member.endsOn = new Date("2090-01-01");
  assert.deepEqual((await service.list(userId))[0].slots, []);
  assert.equal(events.length, 0);
});

test("UC18 accepts exactly two hours and blocks late cancellation without marking attendance", async () => {
  const { service, userId, state, lesson, events } = fixture();
  assert.equal(canCancel(new Date(7200000), new Date(0)), true);
  assert.equal(canCancel(new Date(7200000), new Date(1)), false);
  state.booked = true;
  lesson.startsAt = new Date(Date.now() + 3600000);
  await assert.rejects(service.cancel(userId, lesson.id), { code: "CANCELLATION_CLOSED" });
  assert.equal(lesson.status, "SCHEDULED");
  assert.equal(lesson.participants[0].attendanceStatus, "PENDING");
  assert.equal(events.length, 0);
});

test("UC18 confirms prepaid package bookings without a per-lesson price", async () => {
  const { service, userId, member, input, lesson } = fixture();
  member.class.tuitionPolicy = "PREPAID_PACKAGE";
  const [choice] = await service.list(userId);
  const saved = await service.book(userId, { ...input, revision: choice.slots[0].revision });
  assert.equal(saved.id, lesson.id);
});
