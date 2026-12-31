import type { AttendanceStatus, ClassType, LessonStatus, TuitionPolicy } from "../generated/prisma/client.js";
import { ServiceError } from "./service-error.js";
import { isIsoDate, toDbDate } from "./enrollment-rules.js";

export function conflict(message: string, code = "INVALID_STATE"): never {
  throw new ServiceError(409, code, message);
}

function invalid(message: string): never {
  throw new ServiceError(400, "VALIDATION_ERROR", message);
}

function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key))) invalid("Invalid object or unexpected field.");
  return value as Record<string, unknown>;
}

export function uuid(value: unknown) {
  if (typeof value !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)) invalid("Expected a UUID.");
  return value.toLowerCase();
}

export function filters(query: unknown) {
  const { from, to, classId, status, studentId } = object(query, ["from", "to", "classId", "status", "studentId"]);
  if (!isIsoDate(from) || !isIsoDate(to) || from >= to ||
      +toDbDate(to) - +toDbDate(from) > 366 * 86400000) invalid("Use a YYYY-MM-DD range of 1–366 days.");
  if (status !== undefined && status !== "SCHEDULED" && status !== "COMPLETED" && status !== "CANCELLED")
    invalid("Invalid lesson status.");
  return {
    studentId: studentId === undefined ? undefined : uuid(studentId),
    where: {
      classId: classId === undefined ? undefined : uuid(classId),
      status: status as LessonStatus | undefined,
      startsAt: { gte: new Date(from + "T00:00:00+07:00"), lt: new Date(to + "T00:00:00+07:00") },
    },
  };
}

export function submission(body: unknown) {
  const { revision, delivered, participants } = object(body, ["revision", "delivered", "participants"]);
  if (typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision) ||
      typeof delivered !== "boolean" || !Array.isArray(participants)) invalid("Expected revision, delivered and participants.");
  const marks = new Map<string, { attendanceStatus: AttendanceStatus; note?: string | null }>();
  for (const item of participants) {
    const { participantId, enrollmentId, attendanceStatus, note } = object(item, ["participantId", "enrollmentId", "attendanceStatus", "note"]);
    if ((participantId === undefined) === (enrollmentId === undefined)) invalid("Provide exactly one participant or enrollment ID.");
    const key = participantId === undefined ? "new:" + uuid(enrollmentId) : uuid(participantId);
    if (marks.has(key)) invalid("Duplicate participant.");
    if (attendanceStatus !== "PENDING" && attendanceStatus !== "PRESENT" && attendanceStatus !== "ABSENT" && attendanceStatus !== "NO_SHOW")
      invalid("Invalid attendance status.");
    if (note != null && (typeof note !== "string" || note.includes("\0") || [...note].length > 2000))
      invalid("Notes must be text of at most 2000 characters or null.");
    marks.set(key, { attendanceStatus, note });
  }
  return { revision, delivered, marks };
}

export function supportsPrepaid(kind: ClassType, policy: TuitionPolicy) {
  return policy === "PREPAID_PACKAGE" || (kind === "FIXED_PRIVATE" || kind === "FLEXIBLE_PRIVATE") &&
    (policy === "PER_SESSION" || policy === "HOURLY" ||
      policy === (kind === "FIXED_PRIVATE" ? "PER_SCHEDULED_SESSION" : "PER_BOOKED_SESSION"));
}

export function needsRate(policy: TuitionPolicy) {
  return !["FIXED_MONTHLY", "FIXED_COURSE_FEE", "ONE_TIME_WORKSHOP_FEE", "PREPAID_PACKAGE"].includes(policy);
}

export function billable(policy: TuitionPolicy, mark: AttendanceStatus, delivered: boolean,
  override: boolean | null, covered: boolean) {
  if (!delivered || covered || mark === "PENDING" || !needsRate(policy)) return false;
  if (override !== null) return override;
  if (policy === "PER_ATTENDED_SESSION") return mark === "PRESENT";
  if (policy === "PER_SESSION") return mark !== "ABSENT";
  return true;
}
