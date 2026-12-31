import type { ParticipantDto, LessonDto } from "./service";
import type { TuitionPolicy } from "../../services/class-service";

export const statuses = ["Pending", "Present", "Absent", "No-show"] as const;
export type Mark = (typeof statuses)[number];
export type Participant = {
  id: string;
  studentId: string;
  enrollmentId: string;
  name: string;
  start: string;
  end?: string;
  confirmed?: boolean;
  mark: Mark;
  linkedMakeUp?: string;
  source?: ParticipantDto;
  prepaid?: number; // Sessions available to this participant, including any already used here.
};
export type Lesson = {
  id: string;
  classId: string;
  name: string;
  date: string;
  time: string;
  kind: "Fixed Group" | "Fixed Private" | "Flexible Private" | "Fixed Course" | "Workshop";
  policy: TuitionPolicy;
  status: "Scheduled" | "Completed" | "Canceled";
  includedFor?: string;
  roster: Participant[];
  revision: string;
  source?: LessonDto;
  endTime?: string;
};
export type Draft = { marks: Record<string, Mark>; delivered: boolean };
export function draftFor(l: Lesson): Draft {
  return {
    marks: Object.fromEntries(l.roster.map((p) => [p.id, p.mark])),
    delivered: l.source?.delivered ?? (l.status === "Completed"),
  };
}
export function eligible(l: Lesson, p: Participant) {
  return l.kind === "Flexible Private"
    ? p.confirmed === true
    : p.start <= l.date && (!p.end || l.date <= p.end);
}
export function upcoming(l: Lesson, now: Date) {
  return new Date(l.source?.startsAt ?? (l.date + "T" + l.time)) > now;
}
export function readOnly(l: Lesson, now: Date) {
  if (l.status === "Canceled") return "Canceled lessons cannot be marked.";
  if (upcoming(l, now)) return "Attendance opens when the lesson starts.";
  if (!l.roster.length) return "No eligible students for this lesson.";
}
function privateLesson(l: Lesson) {
  return l.kind === "Fixed Private" || l.kind === "Flexible Private";
}

export function supportsPrepaid(l: Lesson) {
  if (l.policy === "PREPAID_PACKAGE") return true;
  if (!privateLesson(l)) return false;
  return (
    l.policy === "PER_SESSION" ||
    l.policy === "HOURLY" ||
    (l.kind === "Fixed Private"
      ? l.policy === "PER_SCHEDULED_SESSION"
      : l.policy === "PER_BOOKED_SESSION")
  );
}

// Only describe a saved, resolved mark. Prepaid coverage has its own message.
export function tuitionLabel(policy: TuitionPolicy, row: ParticipantDto): string | null {
  if (row.attendanceStatus === "PENDING" || row.prepaidCovered) return null;
  switch (policy) {
    case "PREPAID_PACKAGE": return "Prepaid package";
    case "FIXED_MONTHLY": return "Covered by monthly tuition";
    case "FIXED_COURSE_FEE": return "Covered by course fee";
    case "ONE_TIME_WORKSHOP_FEE": return "Covered by workshop fee";
    default: return row.billable ? "Billable" : "Not billable";
  }
}

export const noShowPolicy: Record<Lesson["policy"], string> = {
  PER_SESSION: "Billable if delivered",
  HOURLY: "Billable if delivered",
  PER_BOOKED_SESSION: "Billable if delivered",
  PER_SCHEDULED_SESSION: "Billable if delivered",
  PER_ATTENDED_SESSION: "No attendance charge",
  PREPAID_PACKAGE: "No session deducted",
  FIXED_MONTHLY: "Fee unchanged",
  FIXED_COURSE_FEE: "Fee unchanged",
  ONE_TIME_WORKSHOP_FEE: "Fee unchanged",
};
export function handoff(l: Lesson, p: Participant) {
  if (p.source && (!p.source.makeUpEligible || !p.source.participantId)) return;
  if (!privateLesson(l) || l.status !== "Completed" || p.mark !== "Absent" || p.linkedMakeUp) return;
  return {
    lessonId: l.id,
    classId: l.classId,
    participantId: p.id,
    studentId: p.studentId,
    enrollmentId: p.enrollmentId,
  };
}
