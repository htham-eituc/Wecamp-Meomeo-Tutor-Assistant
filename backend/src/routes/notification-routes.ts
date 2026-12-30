import { Router, type RequestHandler } from "express";
import { prisma } from "../config/prisma.js";
import { verifySessionUser } from "../config/auth.js";
import { authenticate } from "../middleware/auth.js";

export function createNotificationRouter(db = prisma, auth: RequestHandler = authenticate(verifySessionUser, prisma.appUser)) {
  const router = Router();
  router.use("/api/notifications", auth);
  router.get("/api/notifications", async (req, res) => {
    const recipientUserId = res.locals.profile!.id;
    const before = typeof req.query.before === "string" ? req.query.before : undefined;
    try {
      const cursor = before ? await db.notification.findFirst({ where: { id: before, recipientUserId } }) : null;
      if (before && !cursor) { res.status(400).json({ error: "Invalid notification cursor." }); return; }
      const [items, unreadCount] = await Promise.all([
        db.notification.findMany({ where: { recipientUserId, deletedAt: null }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 21, ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}) }),
        db.notification.count({ where: { recipientUserId, deletedAt: null, readAt: null } }),
      ]);
      res.json({ items: items.slice(0, 20), unreadCount, nextCursor: items.length > 20 ? items[19].id : null });
    } catch { res.status(503).json({ error: "Unable to load notifications. Please retry." }); }
  });
  router.patch("/api/notifications/read-all", async (_req, res) => {
    try {
      await db.notification.updateMany({ where: { recipientUserId: res.locals.profile!.id, deletedAt: null, readAt: null }, data: { readAt: new Date() } });
      res.sendStatus(204);
    } catch { res.status(503).json({ error: "Unable to mark notifications read." }); }
  });
  router.patch("/api/notifications/:id/read", async (req, res) => {
    try {
      const where = { id: req.params.id as string, recipientUserId: res.locals.profile!.id, deletedAt: null };
      if (!await db.notification.findFirst({ where })) { res.status(404).json({ error: "Notification not found." }); return; }
      await db.notification.updateMany({ where: { ...where, readAt: null }, data: { readAt: new Date() } });
      res.sendStatus(204);
    } catch { res.status(503).json({ error: "Unable to mark notification read." }); }
  });
  router.patch("/api/notifications/:id/unread", async (req, res) => {
    try {
      const result = await db.notification.updateMany({ where: { id: req.params.id as string, recipientUserId: res.locals.profile!.id, deletedAt: null }, data: { readAt: null } });
      if (!result.count) { res.status(404).json({ error: "Notification not found." }); return; }
      res.sendStatus(204);
    } catch { res.status(503).json({ error: "Unable to mark notification unread." }); }
  });
  router.delete("/api/notifications/:id", async (req, res) => {
    try {
      const result = await db.notification.updateMany({ where: { id: req.params.id as string, recipientUserId: res.locals.profile!.id, deletedAt: null }, data: { deletedAt: new Date() } });
      if (!result.count) { res.status(404).json({ error: "Notification not found." }); return; }
      res.sendStatus(204);
    } catch { res.status(503).json({ error: "Unable to delete notification." }); }
  });
  return router;
}
export const notificationRouter = createNotificationRouter();
