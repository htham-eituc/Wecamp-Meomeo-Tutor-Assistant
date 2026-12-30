import { prisma } from "../config/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";

type Tx = Prisma.TransactionClient;
export async function queueNotification(tx: Tx, eventType: string, key: string, recipientIds: string[], title: string, body: string, resourcePath: string) {
  if (!recipientIds.length) return;
  await tx.notificationOutbox.create({ data: { eventType, dedupeKey: key, payload: { recipientIds: [...new Set(recipientIds)], title, body, resourcePath } } });
}

/** Each event is locked while delivered; concurrent workers skip locked events. */
export async function processNotifications(db = prisma) {
  const events = await db.notificationOutbox.findMany({ where: { status: "PENDING", availableAt: { lte: new Date() } }, orderBy: { createdAt: "asc" }, take: 50, select: { id: true } });
  for (const event of events) {
    try {
      await db.$transaction(async tx => {
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM notification_outbox WHERE id = ${event.id}::uuid AND status = 'PENDING' FOR UPDATE SKIP LOCKED`;
        if (!locked.length) return;
        const row = await tx.notificationOutbox.findUniqueOrThrow({ where: { id: event.id } });
        const data = row.payload as { recipientIds?: string[]; title?: string; body?: string; resourcePath?: string };
        if (!Array.isArray(data.recipientIds)) return;
        const billing = row.eventType.startsWith("BILL_") || row.eventType.includes("PAYMENT");
        await tx.notification.createMany({ data: [...new Set(data.recipientIds)].map(recipientUserId => ({
          recipientUserId, outboxId: row.id, title: data.title ?? (billing ? "Tuition updated" : "Schedule updated"),
          body: data.body ?? (billing ? "Your tuition record has been updated." : "Your lesson schedule has changed."),
          resourcePath: data.resourcePath ?? (billing ? "/student/balance" : "/student/schedule"),
        })), skipDuplicates: true });
        await tx.notificationOutbox.update({ where: { id: row.id }, data: { status: "PROCESSED", processedAt: new Date() } });
      });
    } catch {
      await db.notificationOutbox.updateMany({ where: { id: event.id, status: "PENDING" }, data: { attemptCount: { increment: 1 }, availableAt: new Date(Date.now() + 30_000), lastError: "Delivery failed; retry scheduled." } });
    }
  }
}

export function startNotificationWorker() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await processNotifications(); } catch { console.error("Notification worker could not fetch pending events."); }
    finally { running = false; }
  };
  void tick();
  const timer = setInterval(() => { void tick(); }, 5000);
  timer.unref();
  return () => clearInterval(timer);
}
