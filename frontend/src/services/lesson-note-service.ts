import { authClient } from "../lib/supabase";
import { apiRequest, ApiError } from "./api";

export const isSavedLesson = (id: string) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);

export type LessonNote = { text: string };
export type NoteStudent = {
  studentId: string;
  studentName: string;
  enrollmentId: string;
  participantId: string | null;
  revision: string;
  noteUpdatedAt: string | null;
  note: LessonNote | null;
};
export type NoteRoster = {
  lessonId: string;
  className: string;
  tutorName: string;
  startsAt: string;
  endsAt: string;
  topic: string | null;
  students: NoteStudent[];
};

export type StudentFeedback = Omit<NoteRoster, "lessonId" | "students"> & { id: string; tutorNote: string | null; noteUpdatedAt: string | null };

async function headers() {
  const { data, error } = await authClient().auth.getSession();
  if (error || !data.session) throw new ApiError(401, "Sign in again.");
  return { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" };
}

export async function getStudentFeedback(lessonId: string, signal: AbortSignal) {
  const result = await apiRequest<StudentFeedback>(`/api/student/sessions/${encodeURIComponent(lessonId)}/note`, {
    headers: await headers(), cache: "no-store", signal,
  });
  if (result.id !== lessonId || (result.tutorNote !== null && typeof result.tutorNote !== "string")) {
    throw new Error("Unexpected feedback response.");
  }
  return result;
}

async function request(lessonId: string, student?: NoteStudent, text?: string) {
  const suffix = student ? `students/${encodeURIComponent(student.studentId)}/note` : "notes";
  const result = await apiRequest<NoteRoster>(`/api/sessions/${encodeURIComponent(lessonId)}/${suffix}`, {
    cache: "no-store",
    headers: await headers(),
    method: student ? "PUT" : "GET",
    body: student ? JSON.stringify({ enrollmentId: student.enrollmentId, participantId: student.participantId, revision: student.revision, text }) : undefined,
  });
  const saved = result.students[0];
  if (result.lessonId !== lessonId || (student && (saved?.studentId !== student.studentId ||
      !saved.revision || !saved.participantId ||
      (student.participantId !== null && saved.participantId !== student.participantId) || saved.enrollmentId !== student.enrollmentId || saved.note?.text.trim() !== text))) {
    throw new Error("Unexpected note response.");
  }
  return result;
}

export const lessonNotes = {
  list: (lessonId: string) => request(lessonId),
  save: async (lessonId: string, student: NoteStudent, text: string) =>
    (await request(lessonId, student, text)).students[0],
};

const localDateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh", dateStyle: "medium", timeStyle: "short",
});

export function feedbackTime(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return localDateTime.format(new Date(value));
}
