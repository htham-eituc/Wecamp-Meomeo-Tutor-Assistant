import type { Prisma } from "../generated/prisma/client.js";
import { resolvePrice } from "./pricing-service.js";
import { localDay, parseDate } from "./scheduling-plan.js";
import { RATE_POLICIES, loadSchedulePrices } from "./scheduling-service.js";
import { ServiceError } from "./service-error.js";

type Tx = Prisma.TransactionClient;

type SchedulableClass = { id: string; classType: string; tuitionPolicy: string };

function snapshotFor(
  policy: string,
  prices: Awaited<ReturnType<typeof loadSchedulePrices>>,
  day: Date,
  enrollmentId: string,
): bigint | null {
  if (!RATE_POLICIES.includes(policy)) return null;
  const amount = resolvePrice(prices, day, enrollmentId);
  if (amount === null) {
    throw new ServiceError(409, "NO_PRICING", `No tuition price is configured for ${day.toISOString().slice(0, 10)}.`);
  }
  return amount;
}

/**
 * Attach a newly enrolled student to this class's already-scheduled future lessons.
 *
 * Lessons are created with the participants that exist at scheduling time; without this,
 * a student enrolled after lessons are scheduled (including the common case of a class
 * scheduled at creation, before anyone has enrolled) would never be attached to those
 * lessons. Only fixed, class-roster lessons are affected — flexible-private classes book
 * availability slots per lesson, so there is nothing to backfill.
 */
export async function attachEnrollmentToFutureLessons(
  tx: Tx,
  cls: SchedulableClass,
  enrollmentId: string,
  startsOn: Date,
  endsOn: Date | null,
): Promise<void> {
  if (cls.classType === "FLEXIBLE_PRIVATE") return;

  const lessons = await tx.lessonSession.findMany({
    where: { classId: cls.id, status: "SCHEDULED", rosterMode: "CLASS_ROSTER", startsAt: { gt: new Date() } },
    select: { id: true, startsAt: true },
  });
  const inWindow = lessons
    .map((lesson) => ({ id: lesson.id, day: parseDate(localDay(lesson.startsAt)) }))
    .filter(({ day }) => day >= startsOn && (!endsOn || day <= endsOn));
  if (!inWindow.length) return;

  const days = inWindow.map(({ day }) => day).sort((a, b) => +a - +b);
  const prices = await loadSchedulePrices(tx, cls.tuitionPolicy, cls.id, [enrollmentId], days[0], days[days.length - 1]);
  await tx.lessonParticipant.createMany({
    data: inWindow.map(({ id, day }) => ({
      lessonSessionId: id,
      enrollmentId,
      unitRateSnapshot: snapshotFor(cls.tuitionPolicy, prices, day, enrollmentId),
    })),
    skipDuplicates: true,
  });
}
