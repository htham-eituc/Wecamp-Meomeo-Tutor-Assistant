import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import type { User } from "@supabase/supabase-js";
import { authenticate } from "../middleware/auth.js";
import { ServiceError } from "../services/service-error.js";

process.env.PORT ??= "4000";
process.env.CLIENT_ORIGIN ??= "http://localhost:5173";
process.env.DATABASE_URL ??= "postgresql://localhost/unused";
process.env.SUPABASE_URL ??= "https://example.invalid";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "test-key";
const { createAttendanceRouter } = await import("../routes/attendance-routes.js");

test("all attendance endpoints authenticate, require Tutor and use the verified profile", async t => {
  const app = express();
  const auth = authenticate(async token => ({
    data: {
      user: token === "bad" ? null : { email: "test@example.invalid", email_confirmed_at: "yes", id: "actor" } as User,
      profile: { id: "actor", fullName: "Tutor", role: token === "student" ? "STUDENT" : "TUTOR" },
    }, error: null,
  }), { findUnique: async () => null, upsert: async () => { throw Error(); } });
  const actors: string[] = [];
  app.use(createAttendanceRouter({
    async list(id) { actors.push(id); return { items: [] }; },
    async detail(id) { actors.push(id); throw new ServiceError(404, "NOT_FOUND", "Lesson not found."); },
    async save(id) { actors.push(id); throw Error("private SQL"); },
  }, auth));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  for (const [method, route, expected] of [["GET", "attendance", 200], ["GET", "sessions/id/attendance", 404],
    ["PUT", "sessions/id/attendance", 500]] as const) {
    for (const [token, status] of [["", 401], ["bad", 401], ["student", 403], ["tutor", expected]] as const) {
      const response: Response = await fetch(`http://127.0.0.1:${address.port}/api/${route}`, {
        method, headers: token ? { Authorization: "Bearer " + token } : {},
      });
      assert.equal(response.status, status);
      assert.doesNotMatch(await response.text(), /private SQL/);
    }
  }
  const malformed = await fetch(`http://127.0.0.1:${address.port}/api/sessions/id/attendance`, {
    method: "PUT", headers: { Authorization: "Bearer tutor", "Content-Type": "application/json" }, body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { error: { code: "VALIDATION_ERROR", message: "Invalid or oversized JSON roster." } });
  assert.deepEqual(actors, ["actor", "actor", "actor"]);
});

test("detail and PUT forward the authenticated tutor, session and JSON and return the saved revision", async t => {
  const id = "01000000-0000-4000-8000-000000000001";
  const participantId = "01000000-0000-4000-8000-000000000002";
  const initial = {
    id, classId: "class", className: "English", classType: "FIXED_GROUP", tuitionPolicy: "PER_ATTENDED_SESSION",
    startsAt: new Date("2026-01-01T01:00Z"), endsAt: new Date("2026-01-01T02:00Z"),
    rosterMode: "CLASS_ROSTER", status: "SCHEDULED", delivered: false, revision: "a".repeat(64), attendanceGuard: "c".repeat(64),
    progress: { marked: 0, total: 1 },
    participants: [{
      participantId, enrollmentId: "enrollment", studentId: "student", studentName: "Lan",
      enrollmentStartsOn: "2026-01-01", enrollmentEndsOn: null, confirmedBooking: false,
      includedMakeUp: false, markLockReason: null, attendanceStatus: "PENDING", note: null, noteUpdatedAt: null, makeUpForParticipantId: null, originalLessonId: null,
      activeMakeUp: null, makeUpEligible: false, prepaidRemaining: null, prepaidCovered: false,
      billabilityOverride: null, billable: false, unitRateSnapshot: "100", effectiveRate: "100",
    }],
  } as const;
  const detail = { ...initial, participants: [...initial.participants] };
  const payload = { revision: initial.revision, delivered: true,
    participants: [{ participantId, attendanceStatus: "PRESENT", note: "On time" }] };
  const updated = { ...detail, revision: "b".repeat(64), status: "COMPLETED", delivered: true,
    progress: { marked: 1, total: 1 },
    participants: [{ ...initial.participants[0], attendanceStatus: "PRESENT", note: "On time", billable: true }] } as const;
  const calls: unknown[][] = [];
  let conflict: string | undefined;
  const app = express();
  app.use(createAttendanceRouter({
    async list() { throw Error("Unexpected list"); },
    async detail(...args) { calls.push(args); return detail; },
    async save(...args) {
      calls.push(args);
      if (conflict) throw new ServiceError(409, conflict, "Cannot save.");
      return { ...updated, participants: [...updated.participants] };
    },
  }, (_req, res, next) => {
    res.locals.profile = { id: "verified-tutor", fullName: "Tutor", role: "TUTOR" };
    next();
  }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/sessions/${id}/attendance`;
  const put = (body: unknown) => fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body) });
  const get = await fetch(url);
  assert.equal(get.status, 200);
  assert.deepEqual(await get.json(), JSON.parse(JSON.stringify(detail)));
  const saved = await put(payload);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), JSON.parse(JSON.stringify(updated)));
  assert.deepEqual(calls, [["verified-tutor", id], ["verified-tutor", id, payload]]);
  for (const code of ["STALE_REVISION", "FINANCIAL_CONFLICT"]) {
    conflict = code;
    const response = await put(payload);
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: { code, message: "Cannot save." } });
  }
  const oversized = await put({ note: "x".repeat(2 * 1024 * 1024) });
  assert.equal(oversized.status, 413);
  assert.equal(calls.length, 4);
});
