import { apiRequest } from "./api";
import { authClient } from "../lib/supabase";
import type { ClassType } from "./class-service";
import type { Draft, Lesson, Mode, SchedulingClass } from "../features/scheduling/schedule-model";

type Participant = {
  id: string;
  attendanceStatus: string;
  makeUpForParticipantId: string | null;
  billabilityOverride: boolean | null;
  unitRateSnapshot: string | null;
  enrollment: { student: { id: string; fullName: string; access?: { user: { avatarPath: string | null } }[] } };
  makeUpFor?: { lessonSessionId: string; lessonSession: { startsAt: string } } | null;
};
export type SavedLesson = {
  id: string; classId: string; startsAt: string; endsAt: string; status: string;
  recurringScheduleId: string | null; seriesId?: string | null;
  availabilitySlotId?: string | null;
  cancellationReason?: string | null;
  class: { name: string; classType: ClassType; status: string };
  participants: Participant[];
};
type Availability = { id: string; classId: string | null; startsAt: string; endsAt: string };
type CalendarResult = { items: SavedLesson[]; availability: Availability[] };
const prefix = "/api/scheduling";
async function headers() {
  const { data, error } = await authClient().auth.getSession();
  if (error || !data.session) throw new Error("Please sign in to manage your schedule.");
  return { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` };
}
export function localParts(value: string) {
  // Scheduling uses the tutor workflow's Vietnam timezone, independent of device timezone.
  const local = new Date(new Date(value).getTime() + 7 * 3600000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}
export function toCalendarLesson(item: SavedLesson): Lesson {
  const start = localParts(item.startsAt), end = localParts(item.endsAt);
  const makeup = item.participants.find(p => p.makeUpForParticipantId);
  const names = item.participants.map(p => p.enrollment.student.fullName);
  const fee = makeup?.billabilityOverride ? "additional" : "included";
  const amount = makeup ? Number(makeup.unitRateSnapshot ?? 0) : undefined;
  return {
    id: item.id, classId: item.classId, classType: item.class.classType,
    bookedSlot: Boolean(item.availabilitySlotId),
    readOnly: item.class.status === "ARCHIVED" || item.class.status === "COMPLETED",
    date: start.date, start: start.time, end: end.time,
    student: makeup ? names[0] ?? item.class.name : item.class.name,
    subject: item.class.name,
    status: item.status === "CANCELLED" ? "cancelled" : item.status === "COMPLETED" ? "completed" : makeup ? "makeup" : "scheduled",
    seriesId: item.seriesId ?? item.recurringScheduleId ?? undefined,
    students: names, participants: item.participants.map(p => ({ id: p.id, attendanceStatus: p.attendanceStatus, studentName: p.enrollment.student.fullName, avatarPath: p.enrollment.student.access?.[0]?.user.avatarPath ?? null })),
    absentStudents: item.participants.filter(p => p.attendanceStatus === "ABSENT").map(p => p.enrollment.student.fullName),
    presentStudents: item.participants.filter(p => p.attendanceStatus === "PRESENT").map(p => p.enrollment.student.fullName),
    originalId: makeup?.makeUpFor?.lessonSessionId,
    originalDate: makeup?.makeUpFor ? localParts(makeup.makeUpFor.lessonSession.startsAt).date : undefined,
    makeupStudents: makeup ? names : undefined, fee: makeup ? fee : undefined,
    feePerStudent: amount, amount,
    history: item.cancellationReason ? [`Cancelled. ${item.cancellationReason}`] : [],
  };
}
export async function fetchCalendar(from: string, to: string, classes: SchedulingClass[]): Promise<Lesson[]> {
  const auth = await headers();
  const first = new Date(`${from}T00:00:00Z`), last = new Date(`${to}T00:00:00Z`);
  if (!Number.isFinite(+first) || !Number.isFinite(+last) || first >= last || +last - +first > 3 * 366 * 86400000) throw new Error("Choose a calendar range within three years.");
  const ranges: { from: string; to: string }[] = [];
  for (let current = +first; current < +last; current += 366 * 86400000) {
    ranges.push({ from: new Date(current).toISOString().slice(0, 10), to: new Date(Math.min(current + 366 * 86400000, +last)).toISOString().slice(0, 10) });
  }
  const responses = await Promise.all(ranges.map(range => apiRequest<CalendarResult>(`${prefix}/lessons?${new URLSearchParams(range)}`, { headers: auth })));
  const lessons = new Map<string, Lesson>();
  for (const response of responses) {
    for (const item of response.items) lessons.set(item.id, toCalendarLesson(item));
    for (const slot of response.availability) {
      const cls = classes.find(c => c.id === slot.classId), start = localParts(slot.startsAt);
      lessons.set(slot.id, {
        id: slot.id, classId: slot.classId ?? "", classType: cls?.classType,
        date: start.date, start: start.time, end: localParts(slot.endsAt).time,
        student: cls?.name ?? "Private availability", subject: "Available slot",
        status: "pending", availability: true, students: [], absentStudents: [], history: [],
      });
    }
  }
  return [...lessons.values()];
}
export type ClassScheduleInput = { date: string; start: string; end: string; weekdays?: number[]; count?: number; until?: string };
/** Create a class's first lessons (or its one availability-independent schedule) right after it is created. */
export async function createClassSchedule(classId: string, input: ClassScheduleInput, requestId: string) {
  return apiRequest(`${prefix}/classes/${classId}/lessons`, {
    method: "POST", headers: await headers(), body: JSON.stringify({ ...input, requestId }),
  });
}
export function schedulePayload(draft: Draft) {
  return {
    date: draft.date, start: draft.start, end: draft.end,
    ...(draft.repeat ? { weekdays: draft.weekdays.map(day => day + 1), ...(draft.ending === "date" ? { until: draft.until } : { count: draft.count }) } : {}),
  };
}
export async function previewCalendarSchedule(draft: Draft) {
  const result = await apiRequest<{ conflicts: { id: string }[] }>(`${prefix}/classes/${draft.classId}/preview`, {
    method: "POST", headers: await headers(), body: JSON.stringify(schedulePayload(draft)),
  });
  if (result.conflicts.length) throw new Error("The tutor has a conflicting lesson or available slot. Choose another time.");
}
export async function saveCalendarLesson(mode: Mode, draft: Draft, original: Lesson | undefined, requestId: string) {
  let path: string, body: object;
  if (mode === "create") {
    path = `/classes/${draft.classId}/lessons`; body = schedulePayload(draft);
  } else {
    if (!original) throw new Error("Choose an existing lesson.");
    const interval = { startsAt: `${draft.date}T${draft.start}:00+07:00`, endsAt: `${draft.date}T${draft.end}:00+07:00` };
    if (mode === "reschedule") {
      path = `/lessons/${original.id}/reschedule`; body = { ...interval, scope: draft.scope, reason: draft.reason };
    } else {
      const selected = original.participants?.filter(p => draft.students.includes(p.studentName));
      if (selected?.length !== 1 || draft.students.length !== 1) throw new Error("Select one recorded absence.");
      path = `/lessons/${original.id}/make-up`; body = { ...interval, participantId: selected[0].id, fee: draft.fee, ...(draft.fee === "additional" ? { amount: Number(draft.amount) } : {}) };
    }
  }
  return apiRequest(`${prefix}${path}`, { method: "POST", headers: await headers(), body: JSON.stringify({ ...body, requestId }) });
}
export async function cancelCalendarLesson(id: string, scope: string, reason: string, requestId: string) {
  return apiRequest(`${prefix}/lessons/${id}/cancel`, { method: "POST", headers: await headers(), body: JSON.stringify({ scope, reason: reason.trim() || "Cancelled by tutor.", requestId }) });
}
export async function fetchLessonHistory(id: string): Promise<string[]> {
  const result = await apiRequest<{ items: { eventType: string; createdAt: string; history?: { reason?: string } }[] }>(`${prefix}/lessons/${id}/history`, { headers: await headers() });
  const labels: Record<string, string> = { LESSONS_CREATED: "Scheduled", LESSONS_RESCHEDULED: "Rescheduled", LESSONS_CANCELLED: "Cancelled", MAKEUP_CREATED: "Make-up scheduled" };
  return result.items.map(item => `${localParts(item.createdAt).date}: ${labels[item.eventType] ?? "Updated"}${item.history?.reason ? `. ${item.history.reason}` : ""}`);
}
