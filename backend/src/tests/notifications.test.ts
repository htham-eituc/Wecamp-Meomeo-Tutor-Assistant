import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { createNotificationRouter } from "../routes/notification-routes.js";

test("notification API scopes listing and read mutations to the authenticated recipient", async () => {
  const queries: unknown[] = [];
  const db = { notification: {
    findMany: async (query: unknown) => { queries.push(query); return []; },
    count: async (query: unknown) => { queries.push(query); return 0; },
    findFirst: async (query: { where: { id: string; recipientUserId: string } }) => query.where.id === "mine" && query.where.recipientUserId === "account" ? { id: "mine" } : null,
    updateMany: async (query: unknown) => { queries.push(query); return { count: (query as { where: { id?: string } }).where.id === "foreign" ? 0 : 1 }; },
  } } as unknown as Parameters<typeof createNotificationRouter>[0];
  const app = express();
  app.use(createNotificationRouter(db, (_req, res, next) => { res.locals.profile = { id: "account", fullName: "An", role: "STUDENT" }; next(); }));
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/notifications`;
  try {
    const response = await fetch(url + "?recipientUserId=other");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { items: [], unreadCount: 0, nextCursor: null });
    assert.equal((await fetch(url + "/foreign/read", { method: "PATCH" })).status, 404);
    assert.equal((await fetch(url + "/mine/read", { method: "PATCH" })).status, 204);
    assert.equal((await fetch(url + "/read-all", { method: "PATCH" })).status, 204);
    assert.equal((await fetch(url + "/foreign/unread", { method: "PATCH" })).status, 404);
    assert.equal((await fetch(url + "/foreign", { method: "DELETE" })).status, 404);
    assert.equal((await fetch(url + "/mine/unread", { method: "PATCH" })).status, 204);
    assert.equal((await fetch(url + "/mine", { method: "DELETE" })).status, 204);
    assert.ok(queries.some(query => (query as { data?: { deletedAt?: unknown } }).data?.deletedAt instanceof Date));
    for (const query of queries) assert.equal((query as { where: { recipientUserId: string } }).where.recipientUserId, "account");
  } finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});


test("pending delivery is deduplicated and only marked processed after recipient writes", async () => {
  const { processNotifications } = await import("../services/notification-service.js");
  const writes: string[] = [];
  const tx = {
    $queryRaw: async () => [{ id: "event" }],
    notificationOutbox: {
      findUniqueOrThrow: async () => ({ id: "event", eventType: "ENROLLMENT", payload: { recipientIds: ["a", "a", "b"], title: "Enrolled", resourcePath: "/student/classes" } }),
      update: async () => { writes.push("processed"); },
    },
    notification: { createMany: async (query: { data: { recipientUserId: string }[]; skipDuplicates: boolean }) => {
      assert.equal(query.skipDuplicates, true);
      assert.deepEqual(query.data.map(item => item.recipientUserId), ["a", "b"]);
      writes.push("delivered");
    } },
  };
  const db = {
    notificationOutbox: { findMany: async () => [{ id: "event" }], updateMany: async () => { writes.push("retry"); } },
    $transaction: async (run: (value: typeof tx) => Promise<void>) => run(tx),
  } as unknown as Parameters<typeof processNotifications>[0];
  await processNotifications(db);
  assert.deepEqual(writes, ["delivered", "processed"]);
  writes.length = 0;
  tx.notification.createMany = async () => { throw new Error("database unavailable"); };
  await processNotifications(db);
  assert.deepEqual(writes, ["retry"]);
});
