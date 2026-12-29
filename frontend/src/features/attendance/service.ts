import { authClient } from "../../lib/supabase";
import { ApiError, apiRequest } from "../../services/api";
import { CLASS_TYPE_LABELS, fetchClasses, type ClassItem, type ClassType, type TuitionPolicy } from "../../services/class-service";
import type { Draft, Lesson, Mark } from "./rules";

const marks = { PENDING: "Pending", PRESENT: "Present", ABSENT: "Absent", NO_SHOW: "No-show" } as const;
type Status = keyof typeof marks;
const codes: Record<Mark, Status> = { Pending: "PENDING", Present: "PRESENT", Absent: "ABSENT", "No-show": "NO_SHOW" };
const lifecycle = { SCHEDULED: "Scheduled", COMPLETED: "Completed", CANCELLED: "Canceled" } as const;
export type ParticipantDto = {
  participantId: string | null;
  enrollmentId: string;
  studentId: string;
  studentName: string;
  enrollmentStartsOn: string;
  enrollmentEndsOn: string | null;
  confirmedBooking: boolean;
  attendanceStatus: Status;
  note: string | null;
  noteUpdatedAt: string | null;
  markLockReason: "ARCHIVED_STUDENT" | "MAKEUP_CONFLICT" | "FINANCIAL_CONFLICT" | null;
  makeUpForParticipantId: string | null;
  originalLessonId: string | null;
  activeMakeUp: { lessonId: string; participantId: string } | null;
  includedMakeUp: boolean;
  makeUpEligible: boolean;
  prepaidRemaining: number | null;
  prepaidCovered: boolean;
  billabilityOverride: boolean | null;
  billable: boolean;
  unitRateSnapshot: string | null;
  effectiveRate: string | null;
};
export type LessonDto = {
  id: string;
  classId: string;
  className: string;
  classType: ClassType;
  tuitionPolicy: TuitionPolicy;
  startsAt: string;
  endsAt: string;
  status: keyof typeof lifecycle;
  rosterMode: "CLASS_ROSTER" | "SELECTED_PARTICIPANTS";
  revision: string;
  attendanceGuard: string;
  delivered: boolean;
  progress: { marked: number; total: number };
  participants: ParticipantDto[];
};
type Submission = {
  revision: string;
  delivered: boolean;
  participants: ({ attendanceStatus: Status } & (
    { participantId: string; enrollmentId?: never } | { enrollmentId: string; participantId?: never }
  ))[];
};
export type ClassOption = Pick<ClassItem, "id" | "name">;
type Query = { from: string; to: string; classId: string; studentId?: string; status?: LessonDto["status"] };
export interface AttendanceService {
  classes(): Promise<ClassOption[]>;
  list(query: Query): Promise<Lesson[]>;
  detail(id: string): Promise<Lesson | undefined>;
  save(lesson: Lesson, draft: Draft): Promise<Lesson>;
}

const zone = { timeZone: "Asia/Ho_Chi_Minh" };
const calendar = new Intl.DateTimeFormat("sv-SE", zone);
const clock = new Intl.DateTimeFormat("en-GB", { ...zone, hour: "2-digit", minute: "2-digit" });
export const vietnamDay = (date: Date) => calendar.format(date);

export function adapt(source: LessonDto): Lesson {
  const start = new Date(source.startsAt);
  return {
    source, id: source.id, classId: source.classId, name: source.className,
    kind: CLASS_TYPE_LABELS[source.classType], policy: source.tuitionPolicy,
    date: vietnamDay(start), time: clock.format(start), endTime: clock.format(new Date(source.endsAt)),
    status: lifecycle[source.status], revision: source.revision,
    includedFor: source.participants.find(p => p.includedMakeUp)?.makeUpForParticipantId ?? undefined,
    roster: source.participants.map(p => ({
      source: p, id: p.participantId ?? "new:" + p.enrollmentId,
      enrollmentId: p.enrollmentId, studentId: p.studentId, name: p.studentName,
      start: p.enrollmentStartsOn, end: p.enrollmentEndsOn ?? undefined,
      confirmed: p.confirmedBooking, mark: marks[p.attendanceStatus], linkedMakeUp: p.activeMakeUp?.lessonId,
    })),
  };
}

export function submission(lesson: Lesson, draft: Draft): Submission {
  return {
    revision: lesson.revision, delivered: draft.delivered,
    participants: lesson.roster.map(p => ({
      ...(p.source?.participantId ? { participantId: p.source.participantId } : { enrollmentId: p.enrollmentId }),
      attendanceStatus: codes[draft.marks[p.id]],
    })),
  };
}

async function request<T>(path: string, body?: Submission) {
  const { data: { session }, error } = await authClient().auth.getSession();
  if (error || !session) throw new ApiError(401, "Sign in again.");
  return apiRequest<T>(path, {
    headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
    ...(body && { method: "PUT", body: JSON.stringify(body) }),
  });
}
const path = (id: string) => "/api/sessions/" + encodeURIComponent(id) + "/attendance";
export const attendanceApi: AttendanceService = {
  async classes() {
    return (await fetchClasses()).map(({ id, name }) => ({ id, name }));
  },
  async list(query) {
    const result = await request<{ items: LessonDto[] }>("/api/attendance?" + new URLSearchParams(query));
    return result.items.map(adapt);
  },
  async detail(id) {
    return adapt(await request<LessonDto>(path(id)));
  },
  async save(lesson, draft) {
    return adapt(await request<LessonDto>(path(lesson.id), submission(lesson, draft)));
  },
};

const messages: Record<string, string> = {
  STALE_REVISION: "Attendance changed. Review the latest lesson before saving.",
  FINANCIAL_CONFLICT: "Already billed. Resolve the bill before changing attendance.",
  ARCHIVED_STUDENT: "Archived student. A first mark cannot be recorded.",
  MAKEUP_CONFLICT: "Resolve the linked make-up before changing this absence.",
  INVALID_ROSTER: "The roster changed. Reload the lesson.",
  EMPTY_ROSTER: "No eligible students for this lesson.",
  NO_PRICING: "Set a price for the lesson date before saving.",
  DATABASE_RULE_CONFLICT: "A database rule blocked this change. Contact your administrator.",
  VALIDATION_ERROR: "Check the lesson and attendance details.",
  INVALID_STATE: "This lesson can no longer be changed. Reload the lesson.",
};
export function attendanceError(error: unknown, fallback: string) {
  if (!(error instanceof ApiError)) return fallback;
  if (error.status === 401) return "Your session expired. Sign in again.";
  if (error.status === 403 || error.status === 404) return "Lesson unavailable or access denied.";
  if (error.status === 413) return "This roster is too large to submit.";
  return messages[error.code ?? ""] ?? fallback;
}
