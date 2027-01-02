import type { Enrollment } from "./enrollment-service";

export function invitationClassNames(enrollments: Enrollment[], now = new Date()): string[] {
  const today = new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
  return [...new Set(enrollments.filter(e => !e.cancelledAt && !e.participationEndsAt &&
    (!e.endsOn || e.endsOn >= today)).map(e => e.className))];
}
