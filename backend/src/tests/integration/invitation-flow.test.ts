import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { User } from "@supabase/supabase-js";

import { createFakePrisma } from "./fake-prisma.js";

// Point every connection at nothing before the app loads its config, so a query the fake
// does not cover fails here instead of reaching the shared database.
process.env.DATABASE_URL = "postgresql://nobody:nothing@127.0.0.1:1/none";
process.env.SUPABASE_URL = "http://127.0.0.1:1";
process.env.SUPABASE_PUBLISHABLE_KEY = "test-key";
process.env.PORT = "4000";
process.env.CLIENT_ORIGIN = "http://localhost:5173";

const TUTOR_ID = "11111111-1111-4111-8111-111111111111";
const STUDENT_USER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_USER_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_TUTOR_ID = "55555555-5555-4555-8555-555555555555";

function user(id: string, email: string, fullName: string, role: "TUTOR" | "STUDENT"): User {
  return {
    id, email, aud: "authenticated", created_at: "2026-12-01", email_confirmed_at: "2026-12-01",
    app_metadata: { provider: "email" }, user_metadata: { full_name: fullName, account_type: role },
  };
}

// Access tokens the fake Supabase accepts, one per test account.
const USERS: Record<string, User> = {
  tutor: user(TUTOR_ID, "tutor@example.com", "Cô Lan", "TUTOR"),
  student: user(STUDENT_USER_ID, "minhanh@example.com", "Minh Anh", "STUDENT"),
  stranger: user(OTHER_USER_ID, "someone-else@example.com", "Người Lạ", "STUDENT"),
  otherTutor: user(OTHER_TUTOR_ID, "other-tutor@example.com", "Other Tutor", "TUTOR"),
};

const isoDay = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const tables: Record<string, Record<string, unknown>[]> = {
  class: ["Toán 9", "English 7"].map((name, index) => ({
    id: `aaaaaaaa-0000-4000-8000-00000000000${index + 1}`, tutorId: TUTOR_ID, name, subject: null,
    description: null, coverImagePath: null, classType: "FIXED_GROUP", tuitionPolicy: "FIXED_MONTHLY",
    tuitionAmount: 0n, capacity: null, selfEnrollmentEnabled: false, publicCode: null,
    plannedSessionCount: null, status: "PUBLISHED", publishedAt: new Date(), completedAt: null,
    archivedAt: null, createdAt: new Date(), updatedAt: new Date(),
  })),
};
const [MATH, ENGLISH] = tables.class.map((row) => row.id as string);

let server: Server;
let base = "";

before(async () => {
  const { prisma } = await import("../../config/prisma.js");
  const fake = createFakePrisma(tables);
  for (const [key, value] of Object.entries(fake)) {
    Object.defineProperty(prisma, key, { value, configurable: true, writable: true });
  }
  Object.defineProperty(prisma, "$queryRaw", {
    value: async (_query: TemplateStringsArray, _sessionId: string, userId: string) => {
      const account = Object.values(USERS).find((candidate) => candidate.id === userId);
      return account ? [{ ...account, profileId: null, profileFullName: null, profileRole: null }] : [];
    },
    configurable: true,
    writable: true,
  });
  const { supabase } = await import("../../config/supabase.js");
  (supabase.auth as unknown as { getClaims: unknown }).getClaims = async (token: string) => ({
    data: { claims: {
      iss: `${process.env.SUPABASE_URL}/auth/v1`,
      sub: USERS[token]?.id ?? "not-a-user",
      aud: "authenticated",
      role: "authenticated",
      session_id: "44444444-4444-4444-8444-444444444444",
      exp: Math.floor(Date.now() / 1000) + 3600,
    } },
    error: null,
  });
  // The class routes check the token's claims, then look the session up in the database.
  (supabase.auth as unknown as { getClaims: unknown }).getClaims = async (token: string) => ({
    data: USERS[token]
      ? {
          claims: {
            sub: USERS[token].id, session_id: USERS[token].id, role: "authenticated", aud: "authenticated",
            iss: "http://127.0.0.1:1/auth/v1", exp: Math.floor(Date.now() / 1000) + 3600,
          },
        }
      : null,
    error: null,
  });
  Object.defineProperty(prisma, "$queryRaw", {
    value: async (_sql: unknown, _sessionId: string, userId: string) =>
      Object.values(USERS).filter((u) => u.id === userId),
    configurable: true,
  });

  // Loaded only now, so the routes pick up the fake database and auth.
  const { app } = await import("../../app.js");
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function call(as: keyof typeof USERS, method: string, path: string, body?: unknown) {
  const response = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${as}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

test("class members shows enrollment history only to the owning tutor", async () => {
  const originalStudents = tables.student;
  const originalEnrollments = tables.enrollment;
  const originalLessons = tables.lessonSession;
  const { pricingDay } = await import("../../services/pricing-service.js");
  const today = pricingDay();
  const next = new Date(+today + 86_400_000);
  const previous = new Date(+today - 86_400_000);
  tables.student = [
    { id: "an", tutorId: TUTOR_ID, fullName: "An", status: "ACTIVE", phone: "0901234567", email: "private@example.com" },
    { id: "binh", tutorId: TUTOR_ID, fullName: "Binh", status: "ACTIVE" },
  ];
  tables.enrollment = [
    { id: "old", classId: MATH, studentId: "an", startsOn: previous, endsOn: previous },
    { id: "current", classId: MATH, studentId: "an", startsOn: today, endsOn: today },
    { id: "future", classId: MATH, studentId: "binh", startsOn: next, endsOn: null },
    { id: "cancelled", classId: MATH, studentId: "binh", startsOn: next, endsOn: null, cancelledAt: today },
    { id: "cutoff", classId: MATH, studentId: "binh", startsOn: previous, endsOn: today, participationEndsAt: previous },
    { id: "elsewhere", classId: ENGLISH, studentId: "binh", startsOn: today, endsOn: null },
  ];
  tables.lessonSession = [
    { classId: MATH, status: "SCHEDULED", endsAt: new Date(Date.now() + 86_400_000), recurringScheduleId: null },
    { classId: MATH, status: "SCHEDULED", endsAt: previous },
    { classId: MATH, status: "CANCELLED", endsAt: new Date(Date.now() + 86_400_000) },
    { classId: ENGLISH, status: "SCHEDULED", endsAt: new Date(Date.now() + 86_400_000) },
  ];
  try {
    const path = `/api/classes/${MATH}/enrollments`;
    const result = await call("tutor", "GET", path);
    assert.equal(result.status, 200);
    assert.equal(result.body.class.activeStudentCount, 1);
    assert.equal(result.body.class.scheduledLessonCount, 1);
    assert.deepEqual(Object.fromEntries(result.body.items.map((row: { id: string; status: string }) => [row.id, row.status])),
      { old: "ended", current: "active", future: "upcoming", cancelled: "cancelled", cutoff: "ended" });
    assert.deepEqual(result.body.items.find((row: { id: string }) => row.id === "current").student,
      { id: "an", fullName: "An", phone: "0901234567", avatarPath: null, linked: false, inviteState: "none", canInvite: true });
    assert.equal(result.body.items.find((row: { id: string }) => row.id === "cancelled").canEdit, false);
    const classes = await call("tutor", "GET", "/api/classes");
    assert.equal(classes.status, 200);
    assert.equal(classes.body.items.find((row: { id: string }) => row.id === MATH).enrollmentCount, 2);
    assert.equal((await call("otherTutor", "GET", path)).status, 404);
    assert.equal((await call("student", "GET", path)).status, 403);
  } finally {
    tables.student = originalStudents ?? [];
    tables.enrollment = originalEnrollments ?? [];
    tables.lessonSession = originalLessons ?? [];
  }
});

async function newEnrolledStudent(fullName: string, email: string) {
  const created = await call("tutor", "POST", "/api/students", { fullName, phone: "0901 234 567", email });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.canInvite, false);
  for (const classId of [MATH, ENGLISH]) {
    const enrolled = await call("tutor", "POST", `/api/students/${created.body.id}/enrollments`, {
      classId, startsOn: isoDay(-10), endsOn: null,
    });
    assert.equal(enrolled.status, 201, JSON.stringify(enrolled.body));
  }
  return created.body as { id: string };
}

describe("tutor invites an enrolled student, who accepts", () => {
  test("the API reports per-field errors the form can show", async () => {
    const noPhone = await call("tutor", "POST", "/api/students", { fullName: "Minh Anh" });
    assert.equal(noPhone.status, 400);
    assert.equal(noPhone.body.error.code, "VALIDATION_ERROR");
    assert.ok(noPhone.body.error.fields.phone);
    assert.ok(noPhone.body.error.fields.parentPhone);

    const badEmail = await call("tutor", "POST", "/api/students", { fullName: "Minh Anh", phone: "0901234567", email: "nope" });
    assert.equal(badEmail.status, 400);
    assert.ok(badEmail.body.error.fields.email);
  });

  test("only tutors manage students, and only students answer invitations", async () => {
    assert.equal((await call("student", "GET", "/api/students")).status, 403);
    assert.equal((await call("tutor", "GET", "/api/invitations/anything")).status, 403);
    assert.equal((await fetch(`${base}/api/students`)).status, 401);
  });

  test("one invitation links the account to every class of the student", async () => {
    const student = await newEnrolledStudent("Nguyễn Minh Anh", "minhanh@example.com");

    const overlap = await call("tutor", "POST", `/api/students/${student.id}/enrollments`, {
      classId: MATH, startsOn: isoDay(-5), endsOn: null,
    });
    assert.equal(overlap.status, 409);
    assert.equal(overlap.body.error.code, "ENROLLMENT_OVERLAP");
    assert.ok(overlap.body.error.fields.classId, "the dialog can show the overlap under the class field");

    (tables.invitation ??= []).push({
      id: "old-expired-invite", studentId: student.id, status: "EXPIRED",
      createdAt: new Date("2000-01-01"), expiresAt: new Date("2000-01-08"),
    });
    const expired = (await call("tutor", "GET", "/api/students")).body.items
      .find((s: { id: string }) => s.id === student.id);
    assert.equal(expired.inviteState, "expired");
    assert.equal(expired.canInvite, true);

    const invite = await call("tutor", "POST", `/api/students/${student.id}/invitations`, {
      recipientEmail: "minhanh@example.com",
    });
    assert.equal(invite.status, 201, JSON.stringify(invite.body));
    assert.deepEqual(invite.body.classNames.sort(), ["English 7", "Toán 9"]);
    const token = invite.body.token as string;

    assert.equal((await call("tutor", "GET", `/api/students/${student.id}/invitation`)).body.state, "pending");
    const pending = (await call("tutor", "GET", "/api/students")).body.items
      .find((s: { id: string }) => s.id === student.id);
    assert.equal(pending.inviteState, "pending");
    assert.equal(pending.canInvite, true);
    assert.equal("invitations" in pending, false);

    // The wrong account sees that the link is not for them, and cannot take it.
    assert.equal((await call("stranger", "GET", `/api/invitations/${token}`)).body.state, "email-mismatch");
    assert.equal((await call("stranger", "POST", `/api/invitations/${token}/accept`)).status, 403);

    const opened = await call("student", "GET", `/api/invitations/${token}`);
    assert.equal(opened.status, 200);
    assert.equal(opened.body.state, "valid");
    assert.equal(opened.body.invitation.tutorName, "Cô Lan");
    assert.equal(opened.body.invitation.studentName, "Nguyễn Minh Anh");

    const accepted = await call("student", "POST", `/api/invitations/${token}/accept`);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal(accepted.body.state, "accepted");
    assert.deepEqual(accepted.body.invitation.classNames.sort(), ["English 7", "Toán 9"]);

    // Single use, and the tutor now sees the profile as linked.
    assert.equal((await call("student", "POST", `/api/invitations/${token}/accept`)).status, 409);
    const list = await call("tutor", "GET", "/api/students");
    const linked = list.body.items.find((s: { id: string }) => s.id === student.id);
    assert.equal(linked.linked, true);
    assert.equal(linked.canInvite, false);
    assert.equal(linked.inviteState, "none");
    const again = await call("tutor", "POST", `/api/students/${student.id}/invitations`, { recipientEmail: "minhanh@example.com" });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "ALREADY_LINKED");
  });

  test("an unknown link asks the student to get a new one", async () => {
    const opened = await call("student", "GET", "/api/invitations/not-a-real-token");
    assert.equal(opened.status, 200);
    assert.equal(opened.body.state, "not-found");
    assert.equal((await call("student", "POST", "/api/invitations/not-a-real-token/accept")).status, 404);
  });
});

describe("student requests a correction, tutor resends", () => {
  test("the note reaches the tutor, the old link stops working and the new one does", async () => {
    const student = await newEnrolledStudent("Trần Bình", "someone-else@example.com");
    const first = await call("tutor", "POST", `/api/students/${student.id}/invitations`, {
      recipientEmail: "someone-else@example.com",
    });
    assert.equal(first.status, 201);

    const empty = await call("stranger", "POST", `/api/invitations/${first.body.token}/correction`, { note: "  " });
    assert.equal(empty.status, 400);
    assert.ok(empty.body.error.fields.note);

    const corrected = await call("stranger", "POST", `/api/invitations/${first.body.token}/correction`, {
      note: "Em học lớp Toán 8, không phải Toán 9.",
    });
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    assert.equal(corrected.body.state, "correction-requested");

    const status = await call("tutor", "GET", `/api/students/${student.id}/invitation`);
    assert.equal(status.body.state, "correction-requested");
    assert.equal(status.body.invitation.correctionNote, "Em học lớp Toán 8, không phải Toán 9.");
    assert.equal((await call("stranger", "POST", `/api/invitations/${first.body.token}/accept`)).status, 409);

    // The note is on the student list too, so the tutor sees it without opening the student.
    const noteInList = async () => (await call("tutor", "GET", "/api/students")).body.items
      .find((s: { id: string }) => s.id === student.id).correctionNote;
    assert.equal(await noteInList(), "Em học lớp Toán 8, không phải Toán 9.");

    const second = await call("tutor", "POST", `/api/students/${student.id}/invitations`, {
      recipientEmail: "someone-else@example.com",
    });
    assert.equal(second.status, 201);
    assert.equal(await noteInList(), null);
    assert.equal((await call("stranger", "GET", `/api/invitations/${first.body.token}`)).body.state, "revoked");
    const accepted = await call("stranger", "POST", `/api/invitations/${second.body.token}/accept`);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  });
});

describe("tutor shares a class code, student finds the class", () => {
  const find = (code: string) => call("student", "GET", `/api/student/classes/by-code?code=${encodeURIComponent(code)}`);

  test("only the owner can create a code, and a replaced code stops working", async () => {
    assert.equal((await call("student", "POST", `/api/classes/${MATH}/public-code`)).status, 403);
    assert.equal((await call("tutor", "POST", "/api/classes/aaaaaaaa-0000-4000-8000-000000000009/public-code")).status, 404);

    const first = await call("tutor", "POST", `/api/classes/${MATH}/public-code`);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.match(first.body.publicCode, /^[A-HJKMNP-Z2-9]{8}$/);

    // The code works only while the class accepts self-enrollment.
    assert.equal((await find(first.body.publicCode)).status, 404);
    await call("tutor", "PATCH", `/api/classes/${MATH}`, { selfEnrollmentEnabled: true });
    const found = await find(first.body.publicCode.toLowerCase());
    assert.equal(found.status, 200, JSON.stringify(found.body));
    assert.equal(found.body.id, MATH);

    const second = await call("tutor", "POST", `/api/classes/${MATH}/public-code`);
    assert.notEqual(second.body.publicCode, first.body.publicCode);
    assert.equal((await find(first.body.publicCode)).status, 404);
    assert.equal((await find(second.body.publicCode)).status, 200);
  });

  test("wildcards do not match a class the student has no code for", async () => {
    assert.equal((await find("%")).status, 404);
    assert.equal((await find("________")).status, 404);
  });

  test("an archived class cannot get a code", async () => {
    await call("tutor", "POST", `/api/classes/${ENGLISH}/archive`);
    assert.equal((await call("tutor", "POST", `/api/classes/${ENGLISH}/public-code`)).status, 409);
  });
});
