import { test } from "node:test";
import assert from "node:assert/strict";
import { fuzzySearch } from "@wecamp/search";

process.env.SUPABASE_URL ??= "https://test.supabase.co";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "test-key";
process.env.PORT ??= "3000";
process.env.CLIENT_ORIGIN ??= "http://localhost:5173";
process.env.DATABASE_URL = "postgresql://test:test@localhost:1/test";
import type { prisma } from "../config/prisma.js";
const { globalSearch } = await import("../services/search-service.js");

test("Vietnamese accents, transpositions, ranking and literal phone digits", () => {
  const names = ["Nguy\u1ec5n V\u0103n An", "Ngueyn", "\u0110\u1ee9c"];
  const find = (q: string) => fuzzySearch(names, q, name => [name]);
  assert.deepEqual(find("  NGUEYN "), [names[1]]);
  assert.deepEqual(find("ngueyn van an"), [names[0]]);
  assert.deepEqual(find("duc"), [names[2]]);
  assert.deepEqual(find("dug"), []);
  assert.deepEqual(find("  "), names);
  const phones = ["090 123", "090.124"];
  assert.deepEqual(fuzzySearch(phones, "090-123", () => [], p => [p]), [phones[0]]);
});

test("search tightens matching for short queries after normalization", () => {
  const find = (q: string) => fuzzySearch(["Linh An", "Minh An", "Vinh"], q, s => [s]);
  assert.deepEqual(find("  Minh  "), ["Minh An"]);
  assert.deepEqual(find("Minhh"), ["Minh An"]);
  assert.deepEqual(fuzzySearch(["abcdefg"], "abxxefg", s => [s]), []);
  assert.deepEqual(fuzzySearch(["abcdefgh"], "abxxefgh", s => [s]), ["abcdefgh"]);
});

test("multiword search ranks exact, reordered, partial and fuzzy matches", () => {
  const names = ["Nguyen An", "An Nguyem", "An Nguyenx", "An Nguyen"];
  assert.deepEqual(fuzzySearch(names, "An Nguyen", name => [name]), [
    "An Nguyen", "Nguyen An", "An Nguyenx", "An Nguyem",
  ]);
  assert.deepEqual(fuzzySearch(["Nguy\u1ec5n An"], "An Nguyem", name => [name]), ["Nguy\u1ec5n An"]);
});

test("multiword matching requires every token in one field and keeps short tokens exact", () => {
  const names = ["Nguyen An", "Nguyen Anh", "Tran An", "Nguyen"];
  assert.deepEqual(fuzzySearch(names, "An Nguyem", name => [name]), ["Nguyen An"]);
  assert.deepEqual(fuzzySearch(names, "An Tran", name => [name]), ["Tran An"]);
  assert.deepEqual(fuzzySearch(["Nguyen"], "Nguyen Nguyen", name => [name]), []);
  assert.deepEqual(fuzzySearch(["Nguyen An"], "An An", name => [name]), []);
  assert.deepEqual(fuzzySearch([{}], "An Nguyen", () => ["An", "Nguyen"]), []);
  const phones = ["090 123", "090 124"];
  assert.deepEqual(fuzzySearch(phones, "090 123", () => [], phone => [phone]), [phones[0]]);
});

test("search rejects missing or invalid filters before accessing records", async () => {
  for (const q of [undefined, " ", ["abc"], "x".repeat(121)]) {
    await assert.rejects(globalSearch("t", q, undefined), /120 characters/);
  }
  await assert.rejects(globalSearch("t", "abc", "invalid"), /studentId/);
});

test("search scopes students, sessions and notes to the tutor and requested student", async () => {
  const id = "10000000-0000-0000-0000-000000000001";
  const student = { tutorId: "t", id };
  const participant = { enrollment: { student } };
  const students = async ({ where }: { where: unknown }) => {
    assert.deepEqual(where, student);
    return [{ id, fullName: "Nguyen An", status: "ACTIVE" }];
  };
  const lessons = async ({ where, select }: {
    where: unknown; select: { participants: { where: unknown } };
  }) => {
    assert.deepEqual(where, { tutorId: "t", class: { tutorId: "t" }, participants: { some: participant } });
    assert.deepEqual(select.participants.where, participant);
    return [{ id: "lesson", class: { name: "Math" }, startsAt: new Date(),
      participants: [{ note: "Review fractions", enrollment: { studentId: id } }] }];
  };
  const classes = async ({ where }: { where: unknown }) => {
    assert.deepEqual(where, { tutorId: "t", enrollments: { some: { student } } });
    return [{ id: "draft", name: "English", subject: "Literature", status: "DRAFT" }];
  };
  const db = { class: { findMany: classes }, student: { findMany: students }, lessonSession: { findMany: lessons } } as unknown as typeof prisma;
  const byClass = await globalSearch("t", "englsh", id, db);
  assert.equal(byClass.classes[0].id, "draft");
  assert.deepEqual(byClass.sessions, []);
  assert.equal((await globalSearch("t", "literature", id, db)).classes.length, 1);
  const byName = await globalSearch("t", "nguyenx", id, db);
  assert.equal(byName.students[0].id, id);
  assert.equal(byName.sessions[0].id, "lesson");
  assert.deepEqual(byName.notes, []);
  const byNote = await globalSearch("t", "fractons", id, db);
  assert.equal(byNote.notes[0].studentId, id);
  assert.equal(byNote.sessions[0].id, "lesson");
  assert.deepEqual(await globalSearch("t", "zzzzzz", id, db), { students: [], classes: [], sessions: [], notes: [] });
});
