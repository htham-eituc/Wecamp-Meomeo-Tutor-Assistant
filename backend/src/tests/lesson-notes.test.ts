import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import type { User } from "@supabase/supabase-js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { authenticate } from "../middleware/auth.js";
import { createLessonNoteService } from "../services/lesson-note-service.js";
import { sessionCharge } from "../services/billing-rules.js";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const tutor = id(1), lesson = id(2), student = id(3);
const day = new Date("2025-07-01");
const body = { enrollmentId: id(13), participantId: id(20), revision: "0".repeat(64), text: "  Tiến bộ!\n  Ôn bài 🎵  " };

function fixture() {
  const enrollments = [3, 4, 5].map(n => ({
    id: id(n + 10), startsOn: day, endsOn: day, createdAt: new Date("2025-01-01"),
    student: { id: id(n), fullName: "Student " + n, status: "ACTIVE", tutorId: tutor },
  }));
  const session = {
    id: lesson, classId: id(8), tutor: { fullName: "Teacher" }, startsAt: new Date("2025-06-30T17:00:00Z"), endsAt: new Date("2025-06-30T18:00:00Z"),
    topic: "Lesson", status: "SCHEDULED", rosterMode: "CLASS_ROSTER",
    class: { name: "Piano", tuitionPolicy: "PER_SESSION", classType: "FIXED_GROUP", enrollments },
    participants: [{ id: id(20), enrollmentId: id(13), attendanceStatus: "PENDING",
      note: null as string | null, noteUpdatedAt: null as Date | null, updatedAt: day, billabilityOverride: false, unitRateSnapshot: "20000",
      _count: { billItems: 0, ledgerEntries: 0 } }],
  };
  const tx = { lessonSession: {
    findFirst: async ({ where, select }: {
      where: { tutorId: string; id: string; class: { tutorId: string } };
      select: { class: { select: { enrollments: { where: { student: { tutorId: string } } } } } };
    }) => {
      if (where.tutorId !== tutor || where.class.tutorId !== tutor || ![lesson, id(7)].includes(where.id)) return null;
      const owner = select.class.select.enrollments.where.student.tutorId;
      return { ...session, id: where.id, participants: where.id === lesson ? session.participants : [], class: { ...session.class,
        enrollments: enrollments.filter(e => e.student.tutorId === owner) } };
    },
  } };
  const participant = session.participants[0];
  const changes: unknown[] = [];
  const terms = [
    { enrollmentId: null, amount: 20000n, effectiveFrom: day, effectiveTo: null },
    { enrollmentId: id(14), amount: 17000n, effectiveFrom: day, effectiveTo: null },
  ];
  const inserts: unknown[] = [];
  const model = {
    async create({ data }: { data: { lessonSessionId: string; enrollmentId: string; attendanceStatus: string;
      note: string; unitRateSnapshot: bigint | null } }) {
      inserts.push(data);
      const created = { ...participant, ...data, id: id(21), unitRateSnapshot: String(data.unitRateSnapshot) };
      session.participants.push(created);
      return created;
    },
    async updateManyAndReturn({ where, data }: { where: Record<string, unknown>; data: { note: string } }) {
      assert.deepEqual(where, {
        id: id(20), lessonSessionId: lesson, enrollmentId: id(13), note: participant.note,
        lessonSession: { tutorId: tutor, class: { tutorId: tutor } },
        enrollment: { studentId: student, student: { tutorId: tutor } },
      });
      assert.deepEqual(Object.keys(data), ["note", "noteUpdatedAt"]);
      changes.push(data);
      Object.assign(participant, data, { updatedAt: new Date(+day + changes.length) });
      return [participant];
    },
    async findMany({ where }: { where: { lessonSessionId: string; enrollment: {
      student: { access: { some: { userId: string; accessType: string } } } } } }) {
      const access = where.enrollment.student.access.some;
      assert.equal(access.accessType, "SELF");
      if (where.lessonSessionId !== lesson || ![id(30), id(40)].includes(access.userId)) return [];
      const mine = access.userId === id(30);
      return [{ noteUpdatedAt: mine ? participant.noteUpdatedAt : day, note: mine ? participant.note : "Classmate", enrollment: {
        ...enrollments[mine ? 0 : 1], classId: id(8),
      }, lessonSession: { ...session, tutorId: tutor, classId: id(8), class: { name: "Piano", tutorId: tutor } } }];
    },
  };
  const db = { lessonParticipant: model, $transaction: (operation: (client: unknown) => unknown, options: unknown) => {
    assert.deepEqual(options, { isolationLevel: "Serializable" });
    return operation({ ...tx, lessonParticipant: model, pricingTerm: {
      async findMany({ where }: { where: { classId: string } }) {
        assert.equal(where.classId, session.classId);
        return terms;
      },
    } });
  } } as unknown as PrismaClient;
  const service = createLessonNoteService(db);
  const request = async () => ({ ...body, revision: (await service.read(tutor, lesson, student)).students[0].revision });
  return { service, request, participant, model, changes, session, enrollments, terms, inserts };
}

test("create on PENDING, retry, edit and reject stale submissions without duplicating records", async () => {
  const { service, request, changes, session } = fixture();
  const initial = await request();
  const write = (input: typeof body) => service.save(tutor, lesson, student, input);
  assert.equal((await service.read(tutor, lesson, student)).students[0].note, null);
  const first = (await write(initial)).students[0];
  assert.equal(first.note?.text, "Tiến bộ!\n  Ôn bài 🎵");
  assert.deepEqual((await write(initial)).students[0], first);
  assert.equal((await service.read(tutor, lesson, id(4))).students[0].note, null);
  assert.equal((await service.read(tutor, id(7), student)).students[0].note, null);
  const edit = { ...await request(), text: "Correction" };
  await write(edit);
  await write(edit);
  assert.equal(changes.length, 2);
  assert.equal(session.participants.length, 1);
  assert.equal((await service.read(tutor, lesson, student)).students[0].note?.text, "Correction");
  await assert.rejects(write(initial), { code: "NOTE_CONFLICT" });
});

test("historical feedback survives reads and attendance changes invalidate stale feedback drafts", async () => {
  const { service, request, participant, session } = fixture();
  participant.note = "Historical";
  participant._count = { billItems: 1, ledgerEntries: 2 };
  const old = await request();
  participant.attendanceStatus = "ABSENT";
  await assert.rejects(service.save(tutor, lesson, student, old), { status: 409 });
  assert.equal(participant.note, "Historical");
  const before = structuredClone(session);
  await service.save(tutor, lesson, student, await request());
  before.participants[0].note = body.text.trim();
  before.participants[0].noteUpdatedAt = participant.noteUpdatedAt;
  before.participants[0].updatedAt = participant.updatedAt;
  assert.deepEqual(session, before);
});

test("student SELF scope isolates classmates with identical names and returns current feedback only", async () => {
  const { service, request, enrollments } = fixture();
  enrollments[1].student.fullName = enrollments[0].student.fullName;
  const read = () => service.studentFeedback(id(30), lesson);
  assert.equal((await read()).tutorNote, null);
  await service.save(tutor, lesson, student, await request());
  assert.equal((await read()).tutorNote, body.text.trim());
  await service.save(tutor, lesson, student, { ...await request(), text: "Revised" });
  assert.equal((await read()).tutorNote, "Revised");
  assert.equal((await service.studentFeedback(id(40), lesson)).tutorNote, "Classmate");
  assert.deepEqual(Object.keys(await read()).sort(), ["className", "endsAt", "id", "noteUpdatedAt", "startsAt", "topic", "tutorName", "tutorNote"]);
  await assert.rejects(service.studentFeedback(student, lesson), { status: 404 });
  await assert.rejects(service.studentFeedback(id(30), id(7)), { status: 404 });
  enrollments[0].student.status = "ARCHIVED";
  assert.equal((await read()).tutorNote, "Revised");
  enrollments[0].endsOn = new Date("2025-06-30");
  await assert.rejects(read(), { status: 404 });
});

test("inclusive Vietnam day, archived participants, no historical exceptions outside enrollment", async () => {
  const { service, enrollments, session } = fixture();
  enrollments[0].student.status = "ARCHIVED";
  enrollments[1].startsOn = new Date("2025-07-02");
  enrollments[2].endsOn = new Date("2025-06-30");
  for (const status of ["COMPLETED", "CANCELLED", "SCHEDULED"]) {
    session.status = status;
    assert.deepEqual((await service.read(tutor, lesson)).students.map(s => s.studentId), [student]);
  }
  session.participants[0].attendanceStatus = "PRESENT";
  enrollments[0].endsOn = new Date("2025-06-30");
  await assert.rejects(service.save(tutor, lesson, student, body), { status: 404 });
});

test("selected, flexible, workshop and active unmaterialized enrollments respect roster expansion", async () => {
  const { service, session, enrollments } = fixture();
  const count = async () => (await service.read(tutor, lesson)).students.length;
  assert.equal(await count(), 3);
  await assert.rejects(service.save(tutor, lesson, id(4), { ...body, participantId: null, enrollmentId: id(14) }),
    { code: "NOTE_CONFLICT" });
  assert.equal(session.participants.length, 1);
  session.rosterMode = "SELECTED_PARTICIPANTS";
  assert.equal(await count(), 1);
  session.rosterMode = "CLASS_ROSTER";
  session.class.classType = "FLEXIBLE_PRIVATE";
  assert.equal(await count(), 1);
  session.class.classType = "WORKSHOP";
  enrollments[1].createdAt = session.startsAt;
  assert.equal(await count(), 2);
  enrollments[2].student.status = "ARCHIVED";
  assert.equal(await count(), 1);
  enrollments[2].student.status = "ACTIVE";
  session.participants[0]._count.ledgerEntries++;
  assert.equal(await count(), 1);
});

test("strict note body and Unicode limit", async () => {
  const { service, request } = fixture();
  for (const payload of [null, [], { ...body, authorId: tutor }, { ...body, revision: 4 },
    ...["", " \n ", 0, {}, null, "a\0b", "🎵".repeat(2001)].map(text => ({ ...body, text }))]) {
    assert.throws(() => service.save(tutor, lesson, student, payload), { status: 400 });
  }
  await service.save(tutor, lesson, student, { ...await request(), text: "🎵".repeat(2000) });
});

test("deny foreign student, forged participant, mismatched enrollment and ambiguous roster", async () => {
  const { service, enrollments } = fixture();
  await assert.rejects(service.save(tutor, lesson, student, { ...body, participantId: id(99) }), { status: 404 });
  await assert.rejects(service.save(tutor, lesson, student, { ...body, enrollmentId: id(14) }), { status: 404 });
  enrollments[0].student.tutorId = id(9);
  await assert.rejects(service.read(tutor, lesson, student), { status: 404 });
  enrollments[0].student.tutorId = tutor;
  enrollments[2].student.id = id(4);
  await assert.rejects(service.read(tutor, lesson), { status: 409 });
});

test("HTTP authentication, tutor isolation, student privacy, malformed JSON and sanitized failures", async t => {
  process.env.SUPABASE_URL = "https://example.invalid";
  process.env.SUPABASE_PUBLISHABLE_KEY = "test";
  process.env.CLIENT_ORIGIN = "http://localhost";
  process.env.PORT = "4000";
  process.env.DATABASE_URL = "postgresql://localhost/unused";
  const { createLessonNoteRouter } = await import("../routes/lesson-note-routes.js");
  const { service, model, request: input } = fixture();
  const auth = authenticate(async token => ({
    data: { user: { id: token, email: "test@example.invalid", email_confirmed_at: "yes" } as User,
      profile: { id: token, fullName: "Test", role: [student, id(30)].includes(token) ? "STUDENT" : "TUTOR" } },
    error: null,
  }), { async findUnique() { throw Error(); }, async upsert() { throw Error(); } });
  const server = express().use(createLessonNoteRouter(service, auth)).listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await new Promise(resolve => server.once("listening", () => resolve(true)));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/sessions/${lesson}`;
  const request = (token: string, content?: string, path = "/students/" + student + "/note") =>
    fetch(url + path, { method: content ? "PUT" : "GET", body: content,
      headers: { Authorization: token && "Bearer " + token, "Content-Type": "application/json" } });
  const data = JSON.stringify(await input());
  assert.equal((await request(tutor, data)).status, 200);
  for (const [token, status] of [["", 401], [student, 403], [id(9), 404]] as const) {
    for (const response of [await request(token), await request(token, data), await request(token, undefined, "/notes")]) {
      assert.equal(response.status, status);
      assert.doesNotMatch(await response.text(), /Tiến bộ/);
    }
  }
  const list = await request(tutor, undefined, "/notes");
  assert.equal(list.headers.get("cache-control"), "no-store");
  assert.match(await list.text(), /Tiến bộ/);
  const malformed = await request(tutor, '{"text":"secret');
  assert.equal(malformed.status, 400);
  assert.doesNotMatch(await malformed.text(), /secret/);
  const own = (token: string, method = "GET") => fetch(url.replace("/api/", "/api/student/") + "/note", {
    method, headers: { Authorization: token && "Bearer " + token },
  });
  assert.equal((await own("")).status, 401);
  assert.equal((await own(tutor)).status, 403);
  assert.equal((await own(student)).status, 404);
  assert.match(await (await own(id(30))).text(), /Tiến bộ/);
  for (const method of ["PUT", "POST", "PATCH", "DELETE"]) {
    assert.equal((await own(id(30), method)).status, 404);
  }
  model.updateManyAndReturn = async () => { throw Error("secret"); };
  const failure = await request(tutor, JSON.stringify({ ...await input(), text: "secret" }));
  assert.equal(failure.status, 503);
  assert.doesNotMatch(await failure.text(), /secret/);
  const unknown = await request(tutor, data, "/students/" + id(90) + "/note");
  assert.equal(unknown.status, 404);
  assert.equal((await request(tutor, data, "/students/invalid/note")).status, 400);
  assert.equal((await request(tutor, JSON.stringify({ ...body, tutorId: id(9) }))).status, 400);
});

test("lost update predicates and serialization conflicts never acknowledge a save", async () => {
  const { model, service, request } = fixture();
  const input = await request();
  model.updateManyAndReturn = async () => [];
  await assert.rejects(service.save(tutor, lesson, student, input), { status: 409 });
  model.updateManyAndReturn = async () => { throw Object.assign(new Error(), { code: "P2034" }); };
  await assert.rejects(service.save(tutor, lesson, student, input), { status: 409, code: "NOTE_CONFLICT" });
});

test("reject out-of-class participants before a write", async () => {
  const { service, session, changes } = fixture();
  session.participants[0].enrollmentId = id(99);
  await assert.rejects(service.read(tutor, lesson), { status: 404 });
  await assert.rejects(service.save(tutor, lesson, student, body), { status: 404 });
  await assert.rejects(service.save(tutor, id(88), student, body), { status: 404 });
  assert.equal(changes.length, 0);
});

test("a future automatic roster can expand, selected make-up participants still need enrollment", async () => {
  const { service, session, enrollments } = fixture();
  session.startsAt = new Date("2100-07-01T02:00Z");
  for (const e of enrollments) e.endsOn = new Date("2100-07-01");
  session.participants[0].attendanceStatus = "ABSENT";
  assert.equal((await service.read(tutor, lesson)).students.length, 3);
  session.rosterMode = "SELECTED_PARTICIPANTS";
  assert.equal((await service.read(tutor, lesson)).students.length, 1);
  enrollments[0].endsOn = day;
  await assert.rejects(service.save(tutor, lesson, student, body), { status: 404 });
});

test("a participant materialized during editing requires a fresh read before writing", async () => {
  const { service, session, changes } = fixture();
  const provisional = (await service.read(tutor, lesson, id(4))).students[0];
  assert.equal(provisional.participantId, null);
  session.participants.push({ ...session.participants[0], id: id(21), enrollmentId: id(14), note: "Current" });
  await assert.rejects(service.save(tutor, lesson, id(4), {
    enrollmentId: id(14), revision: provisional.revision, participantId: null, text: "Draft",
  }), { code: "NOTE_CONFLICT" });
  assert.equal(changes.length, 0);
  assert.equal((await service.read(tutor, lesson, id(4))).students[0].note?.text, "Current");
});

async function provisional(service: ReturnType<typeof fixture>["service"]) {
  const row = (await service.read(tutor, lesson, id(4))).students[0];
  assert.equal(row.participantId, null);
  return { participantId: null, enrollmentId: id(14), revision: row.revision, text: "Great progress!" };
}

test("only explicit feedback materializes one pending enrollment with its effective price", async () => {
  for (const rate of [17000n, 20000n, null]) {
    const { service, session, terms, inserts, changes } = fixture();
    if (rate === null) session.class.tuitionPolicy = "FIXED_MONTHLY";
    if (rate === 20000n) terms.pop();
    const input = await provisional(service);
    assert.equal(inserts.length, 0);
    const save = () => service.save(tutor, lesson, id(4), input);
    const first = (await save()).students[0];
    assert.equal(first.participantId, id(21));
    assert.deepEqual((await save()).students[0], first);
    assert.deepEqual(inserts, [{ lessonSessionId: lesson, enrollmentId: id(14),
      attendanceStatus: "PENDING", note: input.text, noteUpdatedAt: new Date(first.noteUpdatedAt!), unitRateSnapshot: rate }]);
    assert.deepEqual(changes, []);
  }
});

test("provisional saves recheck authorization, eligibility, enrollment and price before insert", async () => {
  for (const reason of ["owner", "forged", "archived", "ended", "marked", "billed", "selected", "private", "cancelled", "workshop", "price", "blank"]) {
    const { service, session, participant, enrollments, terms, inserts } = fixture();
    const input = await provisional(service);
    if (reason === "owner") enrollments[1].student.tutorId = id(99);
    if (reason === "forged") input.enrollmentId = id(13);
    if (reason === "archived") enrollments[1].student.status = "ARCHIVED";
    if (reason === "ended") enrollments[1].endsOn = new Date("2025-06-30");
    if (reason === "marked") participant.attendanceStatus = "PRESENT";
    if (reason === "billed") participant._count.billItems = 1;
    if (reason === "selected") session.rosterMode = "SELECTED";
    if (reason === "private") session.class.classType = "FLEXIBLE_PRIVATE";
    if (reason === "cancelled") session.status = "CANCELLED";
    if (reason === "workshop") {
      session.class.classType = "WORKSHOP";
      enrollments[1].createdAt = session.startsAt;
    }
    if (reason === "price") terms.length = 0;
    if (reason === "blank") input.text = " ";
    await assert.rejects(async () => service.save(tutor, lesson, id(4), input), reason);
    assert.deepEqual(inserts, []);
  }
});

test("racing creation only acknowledges the same authorized result", async () => {
  for (const code of ["P2002", "P2034"]) {
    const { service, model, changes, enrollments } = fixture();
    const input = await provisional(service);
    const create = model.create;
    model.create = async args => {
      await create(args);
      throw { code };
    };
    const saved = await service.save(tutor, lesson, id(4), input);
    assert.equal(saved.students[0].note?.text, input.text);
    await assert.rejects(service.save(tutor, lesson, id(4), { ...input, text: "Other" }), { status: 409 });
    enrollments[1].student.tutorId = id(88);
    await assert.rejects(service.save(tutor, lesson, id(4), input), { status: 404 });
    assert.deepEqual(changes, []);
  }
});

test("SELF receives exactly the tutor's saved plain text", async () => {
  const { service, request } = fixture();
  const text = "Em tiến bộ! 🎉\n\nReview <x> & 'y'  next time.";
  const saved = await service.save(tutor, lesson, student, { ...await request(), text });
  assert.equal(saved.students[0].note?.text, text);
  assert.equal((await service.studentFeedback(id(30), lesson)).tutorNote, text);
});

test("concurrent attendance creation cannot be overwritten by a provisional draft", async () => {
  const { service, model, session, changes } = fixture();
  const input = await provisional(service);
  model.create = async () => {
    session.participants.push({ ...session.participants[0], id: id(21), enrollmentId: id(14),
      attendanceStatus: "PRESENT", note: null });
    throw { code: "P2002" };
  };
  await assert.rejects(service.save(tutor, lesson, id(4), input), { code: "NOTE_CONFLICT" });
  assert.equal(session.participants[1].attendanceStatus, "PRESENT");
  assert.equal(session.participants[1].note, null);
  assert.deepEqual(changes, []);
});

test("a newly persisted pending participant incurs no charge but flags unresolved attendance after end", async () => {
  const { service, session } = fixture();
  const row = (await service.save(tutor, lesson, id(4), await provisional(service))).students[0];
  const created = session.participants.find(p => p.id === row.participantId);
  assert.ok(created);
  assert.equal(created?.attendanceStatus, "PENDING");
  assert.equal(session.status, "SCHEDULED");
  const result = sessionCharge("PER_SESSION", {
    status: "SCHEDULED", attendance: "PENDING", billabilityOverride: null, claimed: false, prepaid: false,
    startsAt: session.startsAt, endsAt: session.endsAt, now: day, rate: BigInt(created.unitRateSnapshot),
  });
  assert.equal(result.amount, 0n);
  assert.equal(result.exclusion, "ATTENDANCE_PENDING");
  assert.equal(result.pending, true);
});

test("only meaningful feedback changes advance server time, shared with SELF", async () => {
  const { service, participant, changes, request } = fixture();
  const initial = await request();
  for (const field of ["noteUpdatedAt", "authorId", "tutorId"]) {
    assert.throws(() => service.save(tutor, lesson, student, { ...initial, [field]: id(1) }), { status: 400 });
  }
  const first = (await service.save(tutor, lesson, student, initial)).students[0];
  assert.ok(first.noteUpdatedAt);
  assert.equal(first.noteUpdatedAt, (await service.studentFeedback(id(30), lesson)).noteUpdatedAt);
  participant.attendanceStatus = "PRESENT";
  participant.unitRateSnapshot = "70000";
  participant.updatedAt = new Date();
  const retry = await service.save(tutor, lesson, student, { ...initial, text: body.text.trim() });
  assert.equal(retry.students[0].noteUpdatedAt, first.noteUpdatedAt);
  assert.equal(changes.length, 1);
  const edit = await request();
  await new Promise(resolve => setTimeout(resolve, 5));
  const winner = (await service.save(tutor, lesson, student, { ...edit, text: "Revision" })).students[0];
  assert.ok(winner.noteUpdatedAt && winner.noteUpdatedAt > first.noteUpdatedAt);
  await assert.rejects(service.save(tutor, lesson, student, edit), { status: 409 });
  assert.equal((await service.studentFeedback(id(30), lesson)).noteUpdatedAt, winner.noteUpdatedAt);
});

test("legacy feedback remains undated until edited", async () => {
  const { service, request, participant, changes } = fixture();
  participant.note = body.text.trim();
  assert.equal((await service.studentFeedback(id(30), lesson)).tutorNote, null);
  const same = await service.save(tutor, lesson, student, await request());
  assert.equal(same.students[0].noteUpdatedAt, null);
  assert.equal(changes.length, 0);
  assert.equal((await service.studentFeedback(id(30), lesson)).noteUpdatedAt, null);
  const edited = await service.save(tutor, lesson, student, { ...await request(), text: "Updated" });
  assert.ok(edited.students[0].noteUpdatedAt);
});
