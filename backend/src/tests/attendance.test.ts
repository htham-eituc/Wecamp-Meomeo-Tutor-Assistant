import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PrismaClient, AttendanceStatus } from "../generated/prisma/client.js";
import { billable, filters, submission, supportsPrepaid } from "../services/attendance-rules.js";
import { createAttendanceService } from "../services/attendance-service.js";

const tutorId = randomUUID(), classId = randomUUID(), id = randomUUID();
const day = new Date("2026-01-02"), now = new Date("2026-01-03");
function member(startsOn = day, endsOn: Date | null = null) {
  return { id: randomUUID(), classId, startsOn, endsOn, createdAt: new Date("2026-01-01"),
    student: { id: randomUUID(), status: "ACTIVE", fullName: "Student", tutorId } };
}
function participant(enrollment = member()) {
  return { id: randomUUID(), updatedAt: now, enrollment, enrollmentId: enrollment.id, lessonSessionId: id,
    _count: { ledgerEntries: 0, billItems: 0, makeUps: 0 },
    unitRateSnapshot: 9007199254740993n as bigint | null, billabilityOverride: null as boolean | null,
    makeUpForParticipantId: null as string | null, attendanceStatus: "PENDING", note: null as string | null, noteUpdatedAt: null as Date | null,
    makeUps: [] as { id: string; lessonSessionId: string; lessonSession: { tutorId: string } }[],
    billItems: [] as { id: string }[], ledgerEntries: [] as { id: string; enrollmentId: string }[] };
}
type Entry = { reason: string; enrollmentId: string; lessonParticipantId: string;
  deltaSessions: number; reversalOfId: string | null; createdByUserId: string };

function fixture(clock = now) {
  const p = participant();
  const lesson = { id, tutorId, classId, availabilitySlotId: null as string | null, startsAt: new Date("2026-01-01T17:00Z"), endsAt: new Date("2026-01-01T18:00Z"),
    updatedAt: day, rosterMode: "SELECTED_PARTICIPANTS", status: "SCHEDULED", participants: [p],
    class: { tutorId, name: "Piano", classType: "FLEXIBLE_PRIVATE", tuitionPolicy: "HOURLY", status: "PUBLISHED",
      enrollments: [p.enrollment], pricingTerms: [{ amount: 500n, effectiveFrom: day, effectiveTo: null as Date | null,
        enrollmentId: null as string | null }] } };
  const entries: Entry[] = [];
  const events: unknown[] = [];
  const state = { occurrences: [lesson], snapshotFailure: null as Error | null, balance: 1, attempts: 0, fail: false, conflicts: 0, writes: 0, queries: [] as unknown[] };
  const tx = {
    attendanceAuditEvent: { createMany({ data }: { data: unknown[] }) { events.push(...data); } },
    lessonSession: {
      findMany(args: { where: { tutorId: string; id?: string; class: { tutorId: string }; classId?: string } }) {
        state.queries.push(args);
        const w = args.where;
        return w.tutorId === tutorId && w.class.tutorId === lesson.class.tutorId && (!w.id || w.id === id) &&
          (!w.classId || w.classId === classId) ? state.occurrences.filter(l => !w.id || l.id === w.id) : [];
      },
      update({ data }: { data: object }) { state.writes++; Object.assign(lesson, data); },
    },
    lessonParticipant: {
      findMany() {
        return [{ ...p, lessonSession: lesson, makeUpFor: {
          enrollmentId: p.enrollmentId, attendanceStatus: "ABSENT", makeUpForParticipantId: null,
          lessonSession: { tutorId, classId, status: "COMPLETED", startsAt: new Date("2026-01-01T01:00Z"), endsAt: new Date("2026-01-01T02:00Z") },
          makeUps: [{ id: p.id }],
        } }];
      },
      delete() { assert.fail("Attendance must not delete a participant"); },
      deleteMany() { assert.fail("Attendance must not delete participants"); },
      update({ where, data }: { where: { id: string }; data: object }) {
        if (state.snapshotFailure) {
          assert.equal((data as { unitRateSnapshot: bigint }).unitRateSnapshot, 500n);
          throw state.snapshotFailure;
        }
        Object.assign(lesson.participants.find(row => row.id === where.id)!, data);
      },
      create({ data }: { data: { enrollmentId: string } }) {
        const row = Object.assign(participant(lesson.class.enrollments.find(e => e.id === data.enrollmentId)), data);
        lesson.participants.push(row);
        return row;
      },
    },
    prepaidSessionLedger: {
      groupBy: () => [{ enrollmentId: p.enrollmentId, _sum: { deltaSessions: state.balance } }],
      create({ data }: { data: Entry }) {
        if (state.fail) throw Error("ledger failure");
        entries.push(data);
        state.balance += data.deltaSessions;
        p.ledgerEntries = data.deltaSessions === 1 ? [] : [{ id: randomUUID(), enrollmentId: p.enrollmentId }];
      },
    },
  };
  const db = {
    async $transaction(run: (client: typeof tx) => Promise<unknown>, options: { isolationLevel: string }) {
      if (options.isolationLevel === "Serializable") {
        state.attempts++;
        if (state.conflicts-- > 0) {
          state.balance = 0; // another lesson won the final credit before retry
          throw { code: "P2034" };
        }
      }
      return run(tx);
    },
  };
  const service = createAttendanceService(db as unknown as PrismaClient, () => clock);
  const detail = () => service.detail(tutorId, id);
  const save = async (attendanceStatus: AttendanceStatus, delivered = true, note?: string | null) =>
    service.save(tutorId, id, { revision: (await detail()).revision, delivered,
      participants: [{ participantId: p.id, attendanceStatus, note }] });
  return { service, detail, save, lesson, p, entries, events, state };
}

test("list scopes tutor, date, class, status and stable sort; returns pending and cancelled", async () => {
  const { service, lesson, p, state } = fixture();
  const query = { from: "2026-01-02", to: "2026-01-03", classId, status: "CANCELLED", studentId: p.enrollment.student.id };
  lesson.status = "CANCELLED";
  const { items } = await service.list(tutorId, query);
  assert.equal(items[0].participants[0].attendanceStatus, "PENDING");
  assert.deepEqual(items[0].progress, { marked: 0, total: 1 });
  assert.partialDeepStrictEqual(state.queries[0], { where: { classId, tutorId, status: "CANCELLED",
    startsAt: { gte: lesson.startsAt, lt: new Date("2026-01-02T17:00Z") } }, orderBy: [{ startsAt: "asc" }, { id: "asc" }] });
  for (const change of [{ classId: randomUUID() }, { studentId: randomUUID() }])
    assert.deepEqual(await service.list(tutorId, { ...query, ...change }), { items: [] });
  for (const from of ["bad", "2026-02-30", "2026-01-03", "2020-01-01"]) assert.throws(() => filters({ ...query, from }));
});

test("tenant boundaries and full roster membership", async () => {
  const { service, p, detail, state } = fixture();
  await assert.rejects(service.detail(randomUUID(), id), { status: 404 });
  await assert.rejects(service.detail(tutorId, randomUUID()), { status: 404 });
  const revision = (await detail()).revision;
  for (const participants of [[], [{ participantId: randomUUID(), attendanceStatus: "PRESENT" }],
    [{ enrollmentId: p.enrollmentId, attendanceStatus: "ABSENT" }]])
    await assert.rejects(service.save(tutorId, id, { revision, delivered: true, participants }), { status: 400 });
  p.enrollment.student.tutorId = randomUUID();
  await assert.rejects(detail(), { status: 404 });
  assert.equal(state.writes, 0);
});

test("strict payload rejects mass assignment, duplicate IDs, invalid marks and notes", () => {
  const mark = { participantId: id, attendanceStatus: "ABSENT" };
  const input = { revision: "a".repeat(64), delivered: true, participants: [mark] };
  for (const invalid of [null, [], { ...input, tutorId }, { ...input, delivered: 1 }, { ...input, revision: 1 },
    { ...input, participants: [mark, mark] }]) assert.throws(() => submission(invalid));
  for (const bad of [{ participantId: "x" }, { note: 4 }, { note: "a".repeat(2001) }, { attendanceStatus: "present" },
    { unitRateSnapshot: 1 }, { billabilityOverride: true }, { makeUpForParticipantId: id }, { ledgerEntries: [] }])
    assert.throws(() => submission({ ...input, participants: [{ ...mark, ...bad }] }));
});

test("class roster uses inclusive local dates, creates late members once, freezes effective rates and completed roster", async () => {
  const { lesson, p, detail, service } = fixture();
  lesson.rosterMode = "CLASS_ROSTER";
  lesson.class.classType = "FIXED_GROUP";
  lesson.class.tuitionPolicy = "PER_SCHEDULED_SESSION";
  const before = new Date("2026-01-01"), after = new Date("2026-01-03");
  const late = member(before, day), other = member();
  lesson.class.enrollments.push(member(after), member(before, before), late, other);
  lesson.class.pricingTerms.push({ amount: 100n, enrollmentId: late.id, effectiveFrom: before, effectiveTo: day },
    { amount: 800n, enrollmentId: other.id, effectiveFrom: after, effectiveTo: null });
  const first = await detail();
  assert.equal(first.progress.total, 3);
  assert.equal(lesson.participants.length, 1);
  const saved = await service.save(tutorId, id, { revision: first.revision, delivered: true, participants: [
    { participantId: p.id, attendanceStatus: "ABSENT" }, { enrollmentId: late.id, attendanceStatus: "PRESENT" },
    { enrollmentId: other.id, attendanceStatus: "PENDING" },
  ] });
  assert.deepEqual(saved.progress, { marked: 2, total: 3 });
  assert.deepEqual(saved.participants.map(x => x.unitRateSnapshot), ["9007199254740993", "100", "500"]);
  lesson.class.enrollments.push(member());
  p.enrollment.student.status = "ARCHIVED";
  assert.equal((await detail()).participants.length, 3);
  const all = saved.participants.map(({ participantId }) => ({ participantId, attendanceStatus: "PRESENT" }));
  await assert.rejects(service.save(tutorId, id, { revision: saved.revision, delivered: false, participants: all }), { code: "STALE_REVISION" });
  const corrected = await service.save(tutorId, id, { revision: (await detail()).revision, delivered: false, participants: all });
  assert.equal(corrected.progress.marked, 3);
  assert.equal(corrected.status, "COMPLETED");
});

test("selected roster, stale revision, missing price, future, cancelled and empty lessons", async () => {
  const { lesson, p, detail, save, service, state } = fixture();
  const initial = await detail();
  lesson.class.enrollments.push(member());
  assert.equal((await detail()).progress.total, 1);
  p.note = "external edit";
  await assert.rejects(service.save(tutorId, id, { revision: initial.revision, participants: [], delivered: true }), { code: "STALE_REVISION" });
  p.unitRateSnapshot = null;
  lesson.class.pricingTerms = [];
  await assert.rejects(save("PRESENT"), { code: "NO_PRICING" });
  lesson.startsAt = new Date(+now + 1);
  await assert.rejects(save("ABSENT"), { status: 409 });
  lesson.startsAt = day;
  lesson.status = "CANCELLED";
  await assert.rejects(save("ABSENT"), { status: 409 });
  lesson.status = "SCHEDULED";
  lesson.participants = [];
  await assert.rejects(save("ABSENT"), { code: "EMPTY_ROSTER" });
  assert.equal(state.writes, 0);
});

for (const correction of ["ABSENT", "NO_SHOW", "PENDING"] as const) {
  test("delivery, idempotency and reversible prepaid history: " + correction, async () => {
    const { save, entries, p, state } = fixture();
    assert.equal((await save("PRESENT", false, "note")).status, "SCHEDULED");
    assert.equal(entries.length, 0);
    const saved = await save("PRESENT");
    assert.equal(saved.participants[0].billable, false);
    assert.equal(saved.participants[0].prepaidRemaining, 0);
    assert.equal(saved.participants[0].prepaidCovered, true);
    assert.equal(saved.participants[0].note, "note");
    assert.equal((await save("PRESENT")).revision, saved.revision);
    assert.equal(entries[0].createdByUserId, tutorId);
    assert.equal(entries[0].lessonParticipantId, p.id);
    const original = p.ledgerEntries[0].id;
    assert.equal((await save(correction, false)).delivered, true);
    await save(correction);
    assert.equal(entries[1].reversalOfId, original);
    await save("PRESENT");
    assert.deepEqual(entries.map(e => e.deltaSessions), [-1, 1, -1]);
    assert.equal(state.balance, 0);
  });
}

test("private package attendance consumes available credit without creating a session charge", async () => {
  for (const startingBalance of [0, 1]) {
    const { lesson, p, save, entries, state } = fixture();
    lesson.class.tuitionPolicy = "PREPAID_PACKAGE";
    lesson.class.pricingTerms = [];
    p.unitRateSnapshot = null;
    state.balance = startingBalance;

    const [saved] = (await save("PRESENT")).participants;
    assert.equal(entries.length, startingBalance);
    assert.equal(saved.attendanceStatus, "PRESENT");
    assert.equal(saved.prepaidCovered, startingBalance > 0);
    assert.equal(saved.billable, false);
  }
});

test("unpaid history remains unpaid after later credit, note edit and repeated save", async () => {
  const { state, save, entries } = fixture();
  state.balance = 0;
  assert.equal((await save("PRESENT")).participants[0].billable, true);
  state.balance = 1;
  const [updated] = (await save("PRESENT", true, "updated")).participants;
  assert.equal(updated.prepaidRemaining, 1);
  assert.equal(updated.prepaidCovered, false);
  assert.equal(updated.billable, true);
  await save("PRESENT", false, null);
  assert.equal(entries.length, 0);
});

test("active make-up and billed history prevent mark corrections; cancelled link releases absence", async () => {
  const { p, save, detail } = fixture();
  assert.equal((await save("ABSENT")).participants[0].makeUpEligible, true);
  p.makeUps.push({ id: randomUUID(), lessonSessionId: randomUUID(), lessonSession: { tutorId } });
  const [linked] = (await detail()).participants;
  assert.equal(linked.markLockReason, "MAKEUP_CONFLICT");
  assert.equal(linked.makeUpEligible, false);
  assert.equal(linked.activeMakeUp?.lessonId, p.makeUps[0].lessonSessionId);
  await assert.rejects(save("PRESENT"), { code: "MAKEUP_CONFLICT" });
  p.makeUps = []; // cancelled links are excluded by the Prisma relation filter
  await save("PRESENT");
  p.billItems.push({ id: randomUUID() });
  assert.equal((await detail()).participants[0].markLockReason, "FINANCIAL_CONFLICT");
  await assert.rejects(save("ABSENT"), { code: "FINANCIAL_CONFLICT" });
});

test("included vs additional make-up keeps snapshot and explicit override", async () => {
  for (const additional of [false, true]) {
    const { p, save, entries } = fixture();
    p.enrollment.startsOn = new Date("2026-01-01");
    p.makeUpForParticipantId = randomUUID();
    p.billabilityOverride = additional;
    p.unitRateSnapshot = additional ? 40n : 0n;
    const saved = await save("PRESENT");
    assert.equal(entries.length, Number(additional));
    assert.equal(saved.participants[0].includedMakeUp, !additional);
    assert.equal(saved.participants[0].confirmedBooking, false);
    assert.equal(saved.participants[0].unitRateSnapshot, additional ? "40" : "0");
    assert.equal(saved.participants[0].billable, false);
  }
});

test("serialization retry re-reads the last credit, retries are bounded, ledger errors propagate", async () => {
  const { state, save, entries } = fixture();
  state.conflicts = 1;
  assert.equal((await save("PRESENT")).participants[0].billable, true);
  assert.equal(state.attempts, 2);
  assert.equal(entries.length, 0);
  state.conflicts = 4;
  await assert.rejects(save("ABSENT"), { code: "STALE_REVISION" });
  assert.equal(state.attempts, 5);
  const failing = fixture();
  failing.state.fail = true;
  await assert.rejects(failing.save("PRESENT"), /ledger failure/);
});

test("all policies, marks, overrides, prepaid combinations", () => {
  for (const policy of ["FIXED_MONTHLY", "FIXED_COURSE_FEE", "ONE_TIME_WORKSHOP_FEE", "PER_SESSION",
    "PER_ATTENDED_SESSION", "HOURLY", "PER_BOOKED_SESSION", "PER_SCHEDULED_SESSION"] as const) {
    const fixed = ["FIXED_MONTHLY", "FIXED_COURSE_FEE", "ONE_TIME_WORKSHOP_FEE"].includes(policy);
    for (const mark of ["PRESENT", "ABSENT", "NO_SHOW", "PENDING"] as const) {
      const expected = !fixed && mark !== "PENDING" &&
        (policy === "PER_SESSION" ? mark !== "ABSENT" : policy !== "PER_ATTENDED_SESSION" || mark === "PRESENT");
      assert.equal(billable(policy, mark, true, null, false), expected);
      assert.equal(billable(policy, mark, false, null, false), false);
      assert.equal(billable(policy, mark, true, false, false), false);
    }
    assert.equal(supportsPrepaid("FIXED_PRIVATE", policy), ["PER_SESSION", "HOURLY", "PER_SCHEDULED_SESSION"].includes(policy));
    assert.equal(supportsPrepaid("FLEXIBLE_PRIVATE", policy), ["PER_SESSION", "HOURLY", "PER_BOOKED_SESSION"].includes(policy));
  }
});

test("new eligible enrollment invalidates a draft, even before participant creation", async () => {
  const { lesson, p, detail, service, state } = fixture();
  lesson.class.classType = "FIXED_GROUP";
  lesson.rosterMode = "CLASS_ROSTER";
  const { revision } = await detail();
  lesson.class.enrollments.push(member());
  await assert.rejects(service.save(tutorId, id, { revision, delivered: false,
    participants: [{ participantId: p.id, attendanceStatus: "PRESENT" }] }), { code: "STALE_REVISION" });
  assert.equal(state.writes, 0);
});

function perSession() {
  const f = fixture();
  f.lesson.class.tuitionPolicy = "PER_SESSION";
  f.p.unitRateSnapshot = null;
  f.state.balance = 0;
  return f;
}

test("PER_SESSION persists the effective price and keeps it after pricing changes", async () => {
  const { lesson, p, save } = perSession();
  await save("PRESENT");
  assert.equal(p.unitRateSnapshot, 500n);
  lesson.class.pricingTerms[0].amount = 900n;
  assert.equal((await save("NO_SHOW")).participants[0].unitRateSnapshot, "500");
});

test("PER_SESSION requires an applicable term unless a historical rate exists", async () => {
  const { lesson, p, save, state } = perSession();
  lesson.class.pricingTerms[0].effectiveFrom = now;
  await assert.rejects(save("PRESENT"), { code: "NO_PRICING" });
  assert.equal(state.writes, 0);
  p.unitRateSnapshot = 300n;
  assert.equal((await save("PRESENT")).participants[0].unitRateSnapshot, "300");
});

test("PER_SESSION maps legacy snapshot rejection at persistence and propagates other failures", async () => {
  const legacy = perSession();
  legacy.state.snapshotFailure = new Error("Session rate snapshot does not match policy");
  await assert.rejects(legacy.save("PRESENT"), { status: 409, code: "DATABASE_RULE_CONFLICT" });
  assert.equal(legacy.state.writes, 1);
  const other = perSession();
  other.state.snapshotFailure = new Error("connection lost");
  await assert.rejects(other.save("PRESENT"), error => error === other.state.snapshotFailure);
});

test("included PER_SESSION make-up preserves zero and consumes no credit", async () => {
  const { p, state, save, entries } = perSession();
  state.balance = 1;
  p.enrollment.startsOn = new Date("2026-01-01");
  p.makeUpForParticipantId = randomUUID();
  p.unitRateSnapshot = 0n;
  p.billabilityOverride = false;
  const [row] = (await save("PRESENT")).participants;
  assert.equal(row.unitRateSnapshot, "0");
  assert.equal(row.billable, false);
  assert.equal(entries.length, 0);
});

test("completion keeps the eligible roster at 1/1 when a generated enrollment ended early", async () => {
  const { lesson, detail, save } = fixture();
  lesson.rosterMode = "CLASS_ROSTER";
  lesson.class.classType = "FIXED_GROUP";
  lesson.class.tuitionPolicy = "PER_SCHEDULED_SESSION";
  const ended = member(new Date("2025-12-01"), new Date("2026-01-01"));
  lesson.class.enrollments.push(ended);
  const excluded = participant(ended);
  lesson.participants.push(excluded);
  const original = structuredClone(excluded);
  assert.deepEqual((await detail()).progress, { marked: 0, total: 1 });
  assert.equal(lesson.participants.length, 2);
  assert.deepEqual((await save("PRESENT")).progress, { marked: 1, total: 1 });
  assert.deepEqual((await detail()).progress, { marked: 1, total: 1 });
  assert.equal(lesson.participants.length, 2);
  assert.deepEqual(lesson.participants[1], original);
  const repeated = await save("PRESENT");
  assert.deepEqual(repeated.progress, { marked: 1, total: 1 });
  assert.deepEqual(lesson.participants[1], original);
});

test("completion retains pending history across archival and date edits", async () => {
  const { lesson, service, detail, p } = fixture();
  lesson.rosterMode = "CLASS_ROSTER";
  lesson.class.classType = "FIXED_GROUP";
  lesson.class.tuitionPolicy = "PER_SCHEDULED_SESSION";
  for (const key of ["ledgerEntries", "billItems", "makeUps"] as const) {
    const historical = participant(member(new Date("2025-12-01"), new Date("2026-01-01")));
    historical._count[key] = 1;
    lesson.participants.push(historical);
  }
  p.note = "Existing attendance note";
  p.noteUpdatedAt = now;
  const archived = participant();
  archived.enrollment.student.status = "ARCHIVED";
  lesson.participants.push(archived);
  const initial = await detail();
  assert.equal(initial.progress.total, 5);
  const saved = await service.save(tutorId, id, { revision: initial.revision, delivered: true,
    participants: initial.participants.map(({ participantId }) => ({ participantId, attendanceStatus: "PENDING" })) });
  p.enrollment.student.status = "ARCHIVED";
  p.enrollment.endsOn = new Date("2026-01-01");
  lesson.class.enrollments.push(member());
  assert.deepEqual(saved.progress, { marked: 0, total: 5 });
  assert.deepEqual((await detail()).participants.map(r => r.participantId), initial.participants.map(r => r.participantId));
});

test("explicit private selection survives completion without adding class enrollments", async () => {
  const { lesson, p, save } = fixture();
  lesson.class.classType = "FIXED_PRIVATE";
  lesson.class.enrollments.push(member());
  const saved = await save("PENDING");
  assert.deepEqual(saved.participants.map(r => r.participantId), [p.id]);
});

test("January 5 attendance on January 12 preserves a pending participant archived January 10", async () => {
  const { lesson, p, detail, service } = fixture(new Date("2026-01-12"));
  lesson.startsAt = new Date("2026-01-05T02:00Z");
  lesson.endsAt = new Date("2026-01-05T03:00Z");
  lesson.rosterMode = "CLASS_ROSTER";
  lesson.class.classType = "FIXED_GROUP";
  lesson.class.tuitionPolicy = "PER_ATTENDED_SESSION";
  p.enrollment.startsOn = new Date("2026-01-01");
  const b = participant(member(new Date("2026-01-01")));
  lesson.participants.push(b);
  lesson.class.enrollments.push(b.enrollment);
  const draft = await detail();
  b.enrollment.student.status = "ARCHIVED";
  const original = structuredClone(b);
  const current = await detail();
  assert.deepEqual(current.progress, { marked: 0, total: 2 });
  assert.equal(current.participants[1].markLockReason, "ARCHIVED_STUDENT");
  const submit = (revision: string, status: string) => service.save(tutorId, id, {
    revision, delivered: true, participants: [
      { participantId: p.id, attendanceStatus: "PRESENT" }, { participantId: b.id, attendanceStatus: status },
    ],
  });
  await assert.rejects(submit(draft.revision, "PENDING"), { code: "STALE_REVISION" });
  await assert.rejects(submit(current.revision, "PRESENT"), { code: "ARCHIVED_STUDENT" });
  const saved = await submit(current.revision, "PENDING");
  assert.deepEqual(saved.progress, { marked: 1, total: 2 });
  assert.equal((await detail()).participants[1].participantId, b.id);
  assert.deepEqual(lesson.participants[1], original);
});

function classRoster() {
  const f = fixture();
  f.lesson.rosterMode = "CLASS_ROSTER";
  f.lesson.class.classType = "FIXED_GROUP";
  f.lesson.class.tuitionPolicy = "PER_ATTENDED_SESSION";
  return f;
}

test("list, detail and PUT agree on inclusive dates and reject forged provisional marks", async () => {
  const { lesson, p, detail, service, state } = classRoster();
  p.enrollment.endsOn = day;
  const early = participant(member(new Date("2026-01-01"), new Date("2026-01-01")));
  const late = participant(member(new Date("2026-01-03")));
  lesson.participants.push(early, late);
  const original = structuredClone(lesson.participants);
  const query = { from: "2026-01-02", to: "2026-01-03" };
  const current = await detail();
  assert.deepEqual(current.participants.map(row => row.participantId), [p.id]);
  assert.deepEqual((await service.list(tutorId, query)).items, [current]);
  for (const excluded of [early, late]) {
    assert.deepEqual((await service.list(tutorId, { ...query, studentId: excluded.enrollment.student.id })).items, []);
    await assert.rejects(service.save(tutorId, id, { revision: current.revision, delivered: true,
      participants: [{ participantId: excluded.id, attendanceStatus: "PRESENT" }] }), { code: "INVALID_ROSTER" });
  }
  assert.equal(state.writes, 0);
  assert.deepEqual(lesson.participants, original);
});

test("enrollment edits invalidate drafts and only affect visibility of unprotected pending rows", async () => {
  const { lesson, p, detail, service } = classRoster();
  const b = participant();
  lesson.participants.push(b);
  const first = await detail();
  const participants = [p, b].map(row => ({ participantId: row.id, attendanceStatus: "PENDING" }));
  b.enrollment.endsOn = day;
  await assert.rejects(service.save(tutorId, id, { revision: first.revision, delivered: true, participants }),
    { code: "STALE_REVISION" });
  const completed = await service.save(tutorId, id, { revision: (await detail()).revision, delivered: true, participants });
  assert.equal(completed.progress.total, 2);
  b.enrollment.startsOn = new Date("2025-12-01");
  b.enrollment.endsOn = new Date("2026-01-01");
  const original = structuredClone(b);
  assert.equal((await detail()).progress.total, 1);
  await assert.rejects(service.save(tutorId, id, { revision: completed.revision, delivered: true, participants }),
    { code: "STALE_REVISION" });
  assert.deepEqual(lesson.participants[1], original);
  b.enrollment.endsOn = day;
  assert.equal((await detail()).participants[1].participantId, b.id);
});

test("archive without a participant never adds a learner, archived notes and marks survive date edits", async () => {
  const { lesson, p, detail, save } = classRoster();
  const missing = member();
  missing.student.status = "ARCHIVED";
  lesson.class.enrollments.push(missing);
  p.enrollment.student.status = "ARCHIVED";
  p.enrollment.startsOn = new Date("2026-01-03");
  p.note = "Previously saved";
  p.noteUpdatedAt = new Date();
  assert.equal((await detail()).participants[0].note, p.note);
  p.attendanceStatus = "ABSENT";
  p.note = null;
  const corrected = await save("PRESENT");
  assert.deepEqual(corrected.progress, { marked: 1, total: 1 });
  assert.equal(lesson.participants.length, 1);
});

test("inactive financial and make-up references retain visibility without blocking corrections", async () => {
  const { p, detail, save } = classRoster();
  p.enrollment.startsOn = new Date("2026-01-03");
  // Prisma counts all references but returns only active rows in the filtered arrays.
  p._count = { ledgerEntries: 2, billItems: 1, makeUps: 1 };
  const [pending] = (await detail()).participants;
  assert.equal(pending.activeMakeUp, null);
  assert.equal(pending.prepaidCovered, false);
  await save("ABSENT");
  const [corrected] = (await save("PRESENT")).participants;
  assert.equal(corrected.billable, true);
  assert.equal(corrected.prepaidCovered, false);
});

test("backfill respects lesson status, marks, financial history and workshop timing", async () => {
  const { lesson, p, detail } = classRoster();
  const late = member();
  lesson.class.enrollments.push(late);
  assert.equal((await detail()).progress.total, 2);
  for (const status of ["CANCELLED", "COMPLETED"]) {
    lesson.status = status;
    assert.equal((await detail()).progress.total, 1);
  }
  lesson.status = "SCHEDULED";
  p.attendanceStatus = "PRESENT";
  assert.equal((await detail()).progress.total, 1);
  p.attendanceStatus = "PENDING";
  for (const kind of ["billItems", "ledgerEntries"] as const) {
    p._count[kind] = 1;
    assert.equal((await detail()).progress.total, 1);
    p._count[kind] = 0;
  }
  lesson.class.classType = "WORKSHOP";
  assert.equal((await detail()).progress.total, 2);
  late.createdAt = now;
  assert.equal((await detail()).progress.total, 1);
  assert.equal(lesson.participants.length, 1);
});

test("WM-55 matrix distinguishes former students, N/A and Pending per occurrence", async () => {
  const { lesson, p, state, service } = classRoster();
  const former = participant(member(new Date("2025-12-01"), new Date("2026-01-01")));
  former.enrollment.student.status = "ARCHIVED";
  former.attendanceStatus = "PRESENT";
  lesson.participants.push(former);
  lesson.status = "COMPLETED";
  const later = structuredClone(lesson);
  later.id = randomUUID();
  later.status = "SCHEDULED";
  later.startsAt = new Date("2026-01-02T06:00Z");
  later.endsAt = new Date("2026-01-02T07:00Z");
  for (const row of later.participants) {
    row.id = randomUUID();
    row.lessonSessionId = later.id;
    row.attendanceStatus = "PENDING";
  }
  state.occurrences.push(later);
  const { items } = await service.list(tutorId, { classId, from: "2026-01-02", to: "2026-01-03" });
  assert.deepEqual(items.map(l => l.id), [lesson.id, later.id]);
  assert.deepEqual(items.map(l => l.progress), [{ marked: 1, total: 2 }, { marked: 0, total: 1 }]);
  assert.equal(items[0].participants[1].attendanceStatus, "PRESENT");
  assert.equal(items[0].participants[1].enrollmentEndsOn, "2026-01-01");
  assert.equal(items[1].participants.some(row => row.studentId === former.enrollment.student.id), false);
  assert.equal(items[1].participants[0].studentId, p.enrollment.student.id);
  assert.equal(items[1].participants[0].attendanceStatus, "PENDING");
  assert.equal(items[1].participants[0].enrollmentStartsOn, "2026-01-02");
  assert.equal(items[1].participants[0].enrollmentEndsOn, null);
});

test("WM-55 distinguishes confirmed slot bookings from empty or manually selected sessions", async () => {
  const { lesson, detail } = fixture();
  assert.equal((await detail()).participants[0].confirmedBooking, false);
  lesson.availabilitySlotId = randomUUID();
  assert.equal((await detail()).participants[0].confirmedBooking, true);
  lesson.availabilitySlotId = null;
  lesson.participants = [];
  assert.deepEqual((await detail()).participants, []);
});

test("WM-55 partial save, delivery with pending, reopen and mark remaining preserve other marks", async () => {
  const { lesson, detail, service } = classRoster();
  lesson.participants.push(participant(), participant());
  const start = await detail();
  const marks = start.participants.map(({ participantId }, i) => ({
    participantId, attendanceStatus: i === 0 ? "ABSENT" : "PENDING",
  }));
  const partial = await service.save(tutorId, id, { revision: start.revision, delivered: false, participants: marks });
  assert.equal(partial.status, "SCHEDULED");
  assert.deepEqual(partial.progress, { marked: 1, total: 3 });
  const complete = await service.save(tutorId, id, { revision: partial.revision, delivered: true, participants: marks });
  assert.equal(complete.status, "COMPLETED");
  assert.deepEqual(complete.progress, partial.progress);
  const reopened = await detail();
  const participants = reopened.participants.map(({ participantId, attendanceStatus }) => ({
    participantId, attendanceStatus: attendanceStatus === "PENDING" ? "PRESENT" : attendanceStatus,
  }));
  const saved = await service.save(tutorId, id, { revision: reopened.revision, delivered: false, participants });
  assert.equal(saved.status, "COMPLETED");
  assert.deepEqual(saved.progress, { marked: 3, total: 3 });
  assert.deepEqual(saved.participants.map(row => row.attendanceStatus), ["ABSENT", "PRESENT", "PRESENT"]);
});

test("participant history records real transitions only, including repeated corrections", async () => {
  const { save, events, p } = fixture();
  await save("PENDING", false, "Private note");
  await save("PRESENT", false);
  await save("PRESENT", true);
  await save("PRESENT", true, "Another note");
  await save("PRESENT");
  await save("ABSENT");
  await save("PENDING");
  await save("PRESENT");
  assert.deepEqual(events, [
    ["PENDING", "PRESENT"], ["PRESENT", "ABSENT"], ["ABSENT", "PENDING"], ["PENDING", "PRESENT"],
  ].map(([previousAttendanceStatus, newAttendanceStatus]) => ({
    lessonSessionId: id, lessonParticipantId: p.id, changedByUserId: tutorId,
    previousAttendanceStatus, newAttendanceStatus,
  })));
});

test("only a later Vietnam day can use the original absence beyond a natural end", async () => {
  const { allowsMakeUp, participates } = await import("../services/participation.js");
  const member = { startsOn: new Date("2026-01-01"), endsOn: new Date("2026-01-31") };
  const original = new Date("2026-01-28T16:30Z");
  const next = new Date("2026-02-03T02:00Z");
  assert.equal(participates(member, next), false);
  assert.equal(allowsMakeUp(member, original, next), true);
  assert.equal(allowsMakeUp(member, original, new Date("2026-01-28T16:59Z")), false);
  assert.equal(allowsMakeUp(member, new Date("2026-02-01"), next), false);
  assert.equal(allowsMakeUp({ ...member, participationEndsAt: next }, original, next), false);
  assert.equal(allowsMakeUp({ ...member, cancelledAt: original }, original, next), false);
});

test("partial, delivered and corrected attendance cannot clear or overwrite published feedback", async () => {
  const { p, save } = fixture();
  p.note = "Published feedback";
  p.noteUpdatedAt = day;
  for (const note of [undefined, "", null, "stale text"]) {
    await save("PRESENT", false, note);
    await save("PRESENT", true, note);
    const corrected = await save("ABSENT", true, note);
    assert.equal(corrected.participants[0].note, "Published feedback");
    assert.deepEqual(corrected.participants[0].noteUpdatedAt, day);
  }
});
