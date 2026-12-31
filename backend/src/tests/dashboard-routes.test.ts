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
const { createDashboardRouter } = await import("../routes/dashboard-routes.js");

const stats = { activeStudents: 3, attendanceRate: 0.5, billedRevenue: 900000, unpaidCount: 1, unpaidAmount: 300000 };
const trends = { revenueByMonth: [{ month: "2026-12", label: "Dec", amount: 900000 }], paymentStatusThisMonth: { paid: 600000, unpaid: 0, overdue: 300000 } };

async function serve(t: { after(fn: () => void): void }, service: Parameters<typeof createDashboardRouter>[0]) {
  const app = express();
  const auth = authenticate(async (token) => ({
    data: {
      user: token === "bad" ? null : { email: "test@example.invalid", email_confirmed_at: "yes", id: "actor" } as User,
      profile: { id: "actor", fullName: "Tutor", role: token === "student" ? "STUDENT" : "TUTOR" },
    }, error: null,
  }), { findUnique: async () => null, upsert: async () => { throw Error(); } });
  app.use(createDashboardRouter(service, auth));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

const lesson = { id: "l1", classId: "c1", date: "2026-12-30", startTime: "09:00", endTime: "10:00", className: "English", studentCount: 2, status: "scheduled", attendanceStarted: false };
const bill = { id: "b1", studentName: "An", className: "English", period: "2026-12", amount: 300000, dueDate: "2026-12-31" };

test("every dashboard endpoint needs a token and the Tutor role, and answers with the service result", async (t) => {
  const actors: string[] = [];
  const base = await serve(t, {
    async stats(id: string) { actors.push(id); return stats; },
    async lessons(id: string) { actors.push(id); return [lesson]; },
    async unpaidBills(id: string) { actors.push(id); return [bill]; },
    async trends(id: string) { actors.push(id); return trends; },
  } as never);
  const cases = [["stats", stats], ["lessons", [lesson]], ["unpaid-bills", [bill]], ["trends", trends]] as const;
  for (const [route, body] of cases) {
    for (const [token, status] of [["", 401], ["bad", 401], ["student", 403]] as const) {
      const response = await fetch(`${base}/api/dashboard/${route}`, { headers: token ? { Authorization: "Bearer " + token } : {} });
      assert.equal(response.status, status, `${route} with "${token}"`);
    }
    const ok = await fetch(`${base}/api/dashboard/${route}`, { headers: { Authorization: "Bearer tutor" } });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), body);
  }
  // Only the verified profile id reaches the service, once per tutor request.
  assert.deepEqual(actors, ["actor", "actor", "actor", "actor"]);
});

test("a ServiceError keeps its status and an unexpected error never leaks details", async (t) => {
  const base = await serve(t, {
    async stats() { throw new ServiceError(409, "SOMETHING", "Try again."); },
    async lessons() { throw Error("private SQL"); },
    async unpaidBills() { throw new ServiceError(404, "NOT_FOUND", "Lesson not found."); },
    async trends() { throw Error("private stack"); },
  } as never);
  const get = (route: string) => fetch(`${base}/api/dashboard/${route}`, { headers: { Authorization: "Bearer tutor" } });
  const mapped = await get("stats");
  assert.equal(mapped.status, 409);
  assert.deepEqual(await mapped.json(), { error: { code: "SOMETHING", message: "Try again." } });
  assert.equal((await get("unpaid-bills")).status, 404);
  for (const route of ["lessons", "trends"]) {
    const response = await get(route);
    assert.equal(response.status, 500);
    const text = await response.text();
    assert.doesNotMatch(text, /private/);
    assert.deepEqual(JSON.parse(text), { error: { code: "INTERNAL_ERROR", message: "Unable to load the dashboard." } });
  }
});
