import type { ClassType, SlotTime, TuitionPolicy } from "../../services/class-service";
import type { CalendarSession } from "../../components/ui/calendar-types";
import { addDays, mondayOf, parseISO, toISO, toMinutes } from "../../lib/date";

export type SchedulingClass = { id: string; name: string; classType: ClassType; tuitionPolicy?: TuitionPolicy; students: string[]; enrollmentCount?: number; status?: string };
export const CLASSES: SchedulingClass[] = [
  { id: "math", name: "Math 9", classType: "FIXED_GROUP", tuitionPolicy: "FIXED_MONTHLY", students: ["An Nguyen", "Chi Le"] },
  { id: "english", name: "English 7", classType: "FIXED_PRIVATE", tuitionPolicy: "HOURLY", students: ["Binh Tran"] },
];
export function isPrivateClass(classType: ClassType | undefined) {
  return classType === "FIXED_PRIVATE" || classType === "FLEXIBLE_PRIVATE";
}
export function canChargeMakeupSeparately(policy: TuitionPolicy | undefined) {
  return policy !== undefined && ["PER_SCHEDULED_SESSION", "PER_ATTENDED_SESSION", "HOURLY", "PER_BOOKED_SESSION"].includes(policy);
}
export function isPrivateLesson(lesson: Lesson) {
  return isPrivateClass(lesson.classType ?? CLASSES.find((item) => item.id === lesson.classId)?.classType);
}
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export type Lesson = CalendarSession & {
  bookedSlot?: boolean;
  classId: string;
  classType?: ClassType;
  students?: string[];
  participants?: { id: string; studentName: string; attendanceStatus?: string; avatarPath?: string | null }[];
  availability?: boolean;
  readOnly?: boolean;
  originalDate?: string;
  seriesId?: string;
  absentStudents: string[];
  presentStudents?: string[];
  originalId?: string;
  makeupStudents?: string[];
  feePerStudent?: number;
  fee?: "included" | "additional";
  amount?: number;
  history: string[];
};
export type Mode = "create" | "reschedule" | "makeup";
export type SlotDraft = {
  date: string;
  until: string;
  start: string;
  end: string;
  repeat: boolean;
  weekdays: number[];
  ending: string;
  count: number;
};
export type Draft = SlotDraft & {
  additionalSlots?: SlotDraft[];
  classId: string;
  scope: string;
  students: string[];
  fee: "included" | "additional";
  amount: string;
  reason: string;
};
export type Preview = { lessons: Lesson[]; error: string };

export function initialDraft(date: string, lesson?: Lesson, classes: SchedulingClass[] = CLASSES): Draft {
  return {
    classId: lesson?.classId ?? classes[0]?.id ?? "",
    date: lesson?.date ?? date,
    until: toISO(addDays(parseISO(lesson?.date ?? date), 28)),
    start: lesson?.start ?? "16:00", end: lesson?.end ?? "17:30",
    repeat: false, weekdays: [(parseISO(date).getDay() + 6) % 7],
    ending: "count", count: 8, scope: "one",
    students: lesson?.absentStudents.slice(0, 1) ?? [], fee: "included", amount: "", reason: "",
  };
}

export function sampleLessons(today = new Date()): Lesson[] {
  const monday = mondayOf(today);
  const series = [0, 2, 7, 9, 14, 16].map((offset, index): Lesson => ({
    id: `math-${index}`, date: toISO(addDays(monday, offset)), start: "16:00", end: "17:30",
    student: "Math 9", subject: "2 students", classId: "math", seriesId: "math-series",
    status: "scheduled", absentStudents: index === 0 ? ["An Nguyen"] : [],
    presentStudents: index === 0 ? ["Chi Le"] : [], history: [],
  }));
  return [...series, ...[1, 8, 15].map((offset, index): Lesson => ({
    id: `english-${index}`, date: toISO(addDays(monday, offset)), start: "18:00", end: "19:00",
    student: "English 7", subject: "Binh Tran", classId: "english", seriesId: "english-series",
    status: "scheduled", absentStudents: [], history: [],
  }))];
}

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && toISO(parseISO(value)) === value;
}
function validTime(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
export function slotPayload(row: SlotDraft): SlotTime {
  return {
    date: row.date, start: row.start, end: row.end,
    ...(row.repeat && { weekdays: row.weekdays.map(day => day + 1),
      ...(row.ending === "date" ? { until: row.until } : { count: row.count }) }),
  };
}

function expandDates(draft: SlotTime) {
  const fail = (error: string) => ({ dates: [] as string[], error });
  if (!validDate(draft.date)) return fail("Choose a valid date.");
  if (!validTime(draft.start) || !validTime(draft.end) || draft.end <= draft.start)
    return fail("End time must be later than start time on the same day.");
  const dates: string[] = [];
  if (!draft.weekdays) dates.push(draft.date);
  else {
    if (!draft.weekdays.length) return fail("Select at least one weekday.");
    if (draft.until === undefined && (!Number.isInteger(draft.count) || draft.count! < 1 || draft.count! > 104))
      return fail("Enter between 1 and 104 occurrences.");
    if (draft.until !== undefined && (!validDate(draft.until) || draft.until < draft.date))
      return fail("End date must be on or after the start date.");
    const limit = draft.until === undefined ? draft.count! : 104;
    // Bound the preview to two years and 104 lessons.
    for (let offset = 0; offset < 732; offset += 1) {
      const date = addDays(parseISO(draft.date), offset);
      const iso = toISO(date);
      if (draft.until !== undefined && iso > draft.until) break;
      if (draft.weekdays.includes((date.getDay() + 6) % 7 + 1)) dates.push(iso);
      if (dates.length > limit || (draft.until === undefined && dates.length === limit)) break;
    }
    if (draft.until !== undefined && (dates.length > 104 || draft.until > toISO(addDays(parseISO(draft.date), 731))))
      return fail("Preview up to 104 lessons within two years. Choose an earlier end date.");
    if (!dates.length) return fail("No lessons fall within this date range.");
  }
  return { dates, error: "" };
}

export function expandSlots(rows: SlotTime[]) {
  const slots: { date: string; start: string; end: string; row: number }[] = [];
  const fail = (error: string) => ({ slots: [], error });
  for (const [index, row] of rows.entries()) {
    const { dates, error } = expandDates(row);
    if (error) return fail(rows.length > 1 ? "Slot " + (index + 1) + ": " + error : error);
    if (slots.length + dates.length > 104) return fail("Choose at most 104 slots including repetitions.");
    for (const date of dates) {
      const conflict = slots.find(other => other.date === date && other.start < row.end && row.start < other.end);
      if (conflict) return fail("Slots " + conflict.row + " and " + (index + 1) + " overlap on " + date + ".");
      slots.push({ date, start: row.start, end: row.end, row: index + 1 });
    }
  }
  slots.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return { slots: slots.map(({ date, start, end }) => ({ date, start, end })), error: "" };
}

export function affectedLessons(lessons: Lesson[], original: Lesson, scope: string) {
  return lessons.filter((lesson) => lesson.id === original.id || (
    scope === "future" && original.seriesId && lesson.seriesId === original.seriesId &&
    lesson.date >= original.date && (lesson.status === "scheduled" || lesson.status === "makeup")
  ));
}
export function overlaps(a: Lesson, b: Lesson) {
  return a.date === b.date && a.status !== "cancelled" && b.status !== "cancelled" &&
    toMinutes(a.start) < toMinutes(b.end ?? b.start) && toMinutes(b.start) < toMinutes(a.end ?? a.start);
}
export function conflictsFor(proposed: Lesson[], existing: Lesson[]) {
  const replaced = new Set(proposed.map((lesson) => lesson.id));
  const candidates = [...existing.filter((lesson) => !replaced.has(lesson.id)), ...proposed];
  return proposed.flatMap((lesson) => candidates
    .filter((other) => other.id !== lesson.id && overlaps(lesson, other))
    .map((other) => ({ lesson, other })));
}

export function buildPreview(draft: Draft, mode: Mode, existing: Lesson[], original?: Lesson, classes: SchedulingClass[] = CLASSES): Preview {
  const fail = (error: string): Preview => ({ lessons: [], error });
  const selectedClass = classes.find((item) => item.id === draft.classId);
  if (!selectedClass) return fail("Choose a class.");
  if (!validDate(draft.date)) return fail("Choose a valid lesson date.");
  if (!validTime(draft.start) || !validTime(draft.end) || draft.end <= draft.start)
    return fail("End time must be later than start time on the same day.");
  if (mode !== "create" && !original) return fail("Choose an existing lesson.");
  if (mode === "reschedule" && original) {
    if (!["scheduled", "makeup"].includes(original.status ?? "")) return fail("Only upcoming lessons can be rescheduled.");
    const shift = Math.round((Date.UTC(...dateParts(draft.date)) - Date.UTC(...dateParts(original.date))) / 86400000);
    return { error: "", lessons: affectedLessons(existing, original, draft.scope).map((lesson) => ({
      ...lesson, date: toISO(addDays(parseISO(lesson.date), shift)), start: draft.start, end: draft.end,
      history: [...lesson.history, `Rescheduled from ${lesson.date} ${lesson.start}–${lesson.end}. ${draft.reason}`.trim()],
    })) };
  }
  if (mode === "makeup" && original) {
    if (!isPrivateLesson(original)) return fail("Make-up is available for Private classes only.");
    if (draft.classId !== original.classId) return fail("A make-up must belong to the original class.");
    const students = [...new Set(draft.students)];
    if (students.length !== 1 || students.some((student) => !original.absentStudents.includes(student) || !lessonStudents(original).includes(student)))
      return fail("Select exactly one student with a recorded absence.");
    if (original.status === "cancelled") return fail("A cancelled lesson cannot have a make-up.");
    if (draft.date <= original.date) return fail("A make-up must be after the original lesson date.");
    const available = availableMakeupStudents(original, existing);
    if (students.some((student) => !available.includes(student)))
      return fail("A selected absence already has a make-up lesson. Choose another student.");
    if (draft.fee === "additional" && !canChargeMakeupSeparately(selectedClass.tuitionPolicy))
      return fail("This tuition policy allows included make-ups only.");
    if (draft.fee === "additional" && (!Number.isFinite(Number(draft.amount)) || Number(draft.amount) <= 0))
      return fail("Enter an additional fee greater than zero.");
    const feePerStudent = draft.fee === "additional" ? Number(draft.amount) : 0;
    if (!Number.isFinite(feePerStudent * students.length)) return fail("The total fee is too large.");
    return { error: "", lessons: [{
      id: `makeup-${original.id}-${students.join("-")}`, date: draft.date, start: draft.start, end: draft.end,
      student: students.length === 1 ? students[0] : selectedClass.name,
      subject: `${selectedClass.name} · Make-up`, classId: original.classId, classType: selectedClass.classType,
      status: "makeup", absentStudents: [], originalId: original.id, makeupStudents: students, fee: draft.fee,
      feePerStudent, amount: feePerStudent * students.length,
      history: [`Make-up for ${original.date}: ${students.join(", ")}. ${draft.reason}`.trim()],
    }] };
  }
  const rows = [draft, ...(selectedClass.classType === "FLEXIBLE_PRIVATE" ? draft.additionalSlots ?? [] : [])];
  const { slots, error } = expandSlots(rows.map(slotPayload));
  if (error) return fail(error);
  return { error: "", lessons: slots.map((slot, index) => ({
    id: `draft-${index}`, ...slot, student: selectedClass.name,
    subject: `${selectedClass.enrollmentCount ?? selectedClass.students.length} student(s)`, classId: selectedClass.id, classType: selectedClass.classType,
    status: "scheduled", absentStudents: [], history: [],
  })) };
}
function dateParts(iso: string): [number, number, number] {
  const date = parseISO(iso);
  return [date.getFullYear(), date.getMonth(), date.getDate()];
}

export function lessonStudents(lesson: Lesson): string[] {
  if (lesson.students) return lesson.students;
  return lesson.originalId ? lesson.makeupStudents ?? [lesson.student] : CLASSES.find((item) => item.id === lesson.classId)?.students ?? [];
}
export function attendanceSummary(lesson: Lesson, compact = false): string | undefined {
  const students = lessonStudents(lesson);
  const recorded = students.some((student) => lesson.absentStudents.includes(student) || lesson.presentStudents?.includes(student));
  const present = students.filter((student) => lesson.presentStudents?.includes(student) && !lesson.absentStudents.includes(student)).length;
  return recorded ? `${present}/${students.length} ${compact ? "present" : "students present"}` : undefined;
}
export function availableMakeupStudents(original: Lesson, lessons: Lesson[]): string[] {
  if (!isPrivateLesson(original) || original.status === "cancelled") return [];
  const scheduled = new Set(lessons.filter((lesson) => lesson.originalId === original.id && lesson.status !== "cancelled")
    .flatMap(lessonStudents));
  return original.absentStudents.filter((student) => lessonStudents(original).includes(student) && !scheduled.has(student));
}