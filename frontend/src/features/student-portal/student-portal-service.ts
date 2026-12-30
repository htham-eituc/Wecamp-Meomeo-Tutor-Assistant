// Service layer for the Student Portal. Classes, lessons, attendance and bills come from the
// backend; only private-slot booking is still mock data until its API exists.

import type { CalendarSession, SessionStatus } from "../../components/ui";
import { addDays, mondayOf, pad2, toISO } from "../../lib/date";
import { fetchClassByCode, fetchStudentClasses, postEnrollment } from "./student-class-api";
import {
  fetchLinkStatus,
  fetchStudentBills,
  fetchStudentLessons,
  type AttendanceStatusDto,
  type LessonStatusDto,
  type LinkStatusDto,
  type StudentBillDto,
  type StudentBillsDto,
  type StudentLessonDto,
} from "./student-portal-api";
import type { ClassType, TuitionPolicy } from "../../services/class-service";

export type StudentEnrollmentStatus = "ACTIVE" | "UPCOMING" | "ENDED";

export type StudentClassItem = {
  id: string;
  name: string;
  subject: string | null;
  description: string | null;
  coverImagePath: string | null;
  classType: ClassType;
  tuitionPolicy: TuitionPolicy;
  tuitionAmount: number | null;
  capacity: number | null;
  totalSessions: number | null;
  enrollmentCount: number;
  selfEnrollmentEnabled: boolean;
  publicCode: string | null;
  tutorName: string;
  tutorId?: string;
  tutorAvatarPath?: string | null;
  scheduleSummary: string;
  /** Enrollment dates ("yyyy-mm-dd", inclusive) when enrolled; null for open discoverable classes. */
  enrollment: {
    id: string;
    startsOn: string;
    endsOn: string | null;
  } | null;
};

export type StudentLessonItem = CalendarSession & {
  classId: string;
  className: string;
  tutorName: string;
  tutorAvatarPath?: string | null;
  topic?: string;
  /** Missing for mock bookings that have not been saved yet. */
  lessonStatus?: LessonStatusDto;
  attendance?: AttendanceStatusDto;
  makeUpFor?: string | null;
  cancellationReason?: string | null;
  tutorNote?: string | null;
};

export type BookableSlotDay = {
  date: string;
  label: string;
  slots: { id: string; time: string; end: string; disabled?: boolean }[];
};

export type StudentBill = StudentBillDto;
export type StudentBillsSummary = StudentBillsDto;
export type StudentLinkStatus = LinkStatusDto;

/** Private-slot booking has no backend yet, so the page hides it until it does. */
export const BOOKING_AVAILABLE: boolean = false;

export function enrollmentStatusOf(
  enrollment: StudentClassItem["enrollment"],
  today = toISO(new Date()),
): StudentEnrollmentStatus | null {
  if (!enrollment) return null;
  if (enrollment.endsOn && enrollment.endsOn < today) return "ENDED";
  if (enrollment.startsOn > today) return "UPCOMING";
  return "ACTIVE";
}

/** Sample classes, used by tests as a stand-in for the backend. */
export function createInitialClasses(): StudentClassItem[] {
  return [
    {
      id: "cls-fullstack",
      name: "MeomeoCamp Full-Stack",
      subject: "Full-stack",
      description: "Build a real-world web app with React, Express, and PostgreSQL across 12 structured sessions.",
      coverImagePath: null,
      classType: "COURSE",
      tuitionPolicy: "FIXED_COURSE_FEE",
      tuitionAmount: 3500000,
      capacity: 5,
      totalSessions: 12,
      enrollmentCount: 4,
      selfEnrollmentEnabled: true,
      publicCode: "MEO-FULLSTACK",
      tutorName: "Giang Nguyễn",
      scheduleSummary: "Tue & Thu · 19:30 – 21:00",
      enrollment: { id: "enr-1", startsOn: "2026-11-01", endsOn: null },
    },
    {
      id: "cls-adv-cs",
      name: "Advanced CS 1-on-1",
      subject: "CS",
      description: "Algorithms, data structures, and interview prep with flexible 1-on-1 slot booking.",
      coverImagePath: null,
      classType: "FLEXIBLE_PRIVATE",
      tuitionPolicy: "HOURLY",
      tuitionAmount: 150000,
      capacity: 1,
      totalSessions: null,
      enrollmentCount: 1,
      selfEnrollmentEnabled: false,
      publicCode: null,
      tutorName: "Giang Nguyễn",
      scheduleSummary: "Flexible · Book available slots",
      enrollment: { id: "enr-2", startsOn: "2026-11-15", endsOn: null },
    },
    {
      id: "cls-ielts-open",
      name: "IELTS Speaking Group A",
      subject: "IELTS",
      description: "Small-group speaking drills for Part 1–3 with direct pronunciation and fluency feedback.",
      coverImagePath: null,
      classType: "FIXED_GROUP",
      tuitionPolicy: "FIXED_MONTHLY",
      tuitionAmount: 1200000,
      capacity: 6,
      totalSessions: null,
      enrollmentCount: 3,
      selfEnrollmentEnabled: true,
      publicCode: "IELTS-2026",
      tutorName: "Linh Trần",
      scheduleSummary: "Mon & Wed · 20:00 – 21:30",
      enrollment: null,
    },
    {
      id: "cls-ui-workshop",
      name: "Design Systems Workshop",
      subject: "UI/UX",
      description: "One-day practical workshop on building accessible component libraries with CSS tokens.",
      coverImagePath: null,
      classType: "WORKSHOP",
      tuitionPolicy: "ONE_TIME_WORKSHOP_FEE",
      tuitionAmount: 350000,
      capacity: 12,
      totalSessions: 1,
      enrollmentCount: 12,
      selfEnrollmentEnabled: true,
      publicCode: "UI-WORKSHOP",
      tutorName: "Linh Trần",
      scheduleSummary: "Sun · 14:00 – 17:00",
      enrollment: null,
    },
  ];
}

function createInitialSlots(): BookableSlotDay[] {
  const mon = mondayOf(new Date());
  const sat = addDays(mon, 5);
  const sun = addDays(mon, 6);
  const nextTue = addDays(mon, 8);

  const fmt = (date: Date, prefix: string) =>
    `${prefix} ${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`;

  return [
    {
      date: toISO(sat),
      label: fmt(sat, "Sat"),
      slots: [
        { id: "slot-sat-14", time: "14:00", end: "15:30" },
        { id: "slot-sat-16", time: "16:00", end: "17:30", disabled: true },
      ],
    },
    {
      date: toISO(sun),
      label: fmt(sun, "Sun"),
      slots: [
        { id: "slot-sun-09", time: "09:00", end: "10:30" },
        { id: "slot-sun-15", time: "15:00", end: "16:30" },
      ],
    },
    {
      date: toISO(nextTue),
      label: fmt(nextTue, "Tue"),
      slots: [{ id: "slot-tue-18", time: "18:00", end: "19:30" }],
    },
  ];
}

let slotsStore: BookableSlotDay[] = createInitialSlots();

export function resetStudentPortalMockStore(): void {
  slotsStore = createInitialSlots();
}

export async function listStudentClasses(): Promise<StudentClassItem[]> {
  return fetchStudentClasses();
}

export async function findClassByPublicCode(code: string): Promise<StudentClassItem | null> {
  if (!code.trim()) return null;
  return fetchClassByCode(code.trim());
}

/** Enrolls immediately. Rejects with the server's reason, e.g. the class is full. */
export async function enrollInClass(classId: string): Promise<StudentClassItem> {
  return postEnrollment(classId);
}

/** Colour and label a lesson by what happened: cancelled, attendance, make-up, then plan. */
export function lessonDisplayStatus(
  lesson: Pick<StudentLessonDto, "lessonStatus" | "attendance" | "makeUpFor">,
): SessionStatus {
  if (lesson.lessonStatus === "CANCELLED") return "cancelled";
  if (lesson.attendance === "PRESENT") return "present";
  if (lesson.attendance === "ABSENT") return "absent";
  if (lesson.attendance === "NO_SHOW") return "no-show";
  if (lesson.makeUpFor) return "makeup";
  if (lesson.lessonStatus === "COMPLETED") return "completed";
  return "scheduled";
}

export const ATTENDANCE_LABELS: Record<AttendanceStatusDto, string> = {
  PENDING: "Not recorded yet",
  PRESENT: "Present",
  ABSENT: "Absent",
  NO_SHOW: "No-show",
};

export function toStudentLesson(lesson: StudentLessonDto): StudentLessonItem {
  return {
    id: lesson.id,
    classId: lesson.classId,
    className: lesson.className,
    tutorName: lesson.tutorName,
    // The calendar components label sessions with `student` and `subject`.
    student: lesson.className,
    subject: lesson.tutorName,
    date: lesson.date,
    start: lesson.start,
    end: lesson.end,
    status: lessonDisplayStatus(lesson),
    topic: lesson.topic ?? undefined,
    lessonStatus: lesson.lessonStatus,
    attendance: lesson.attendance,
    makeUpFor: lesson.makeUpFor,
    cancellationReason: lesson.cancellationReason,
    tutorNote: lesson.tutorNote,
  };
}

/** Lessons have happened once they are completed or their date has passed; cancelled ones never do. */
export function isPastLesson(lesson: StudentLessonItem, today = toISO(new Date())): boolean {
  if (lesson.lessonStatus === "CANCELLED") return false;
  return lesson.lessonStatus === "COMPLETED" || lesson.date < today;
}

/** The next lesson still to start in each class, by class id. Expects lessons oldest first, as the API returns them. */
export function nextLessonByClass(lessons: StudentLessonItem[], now = new Date()): Map<string, StudentLessonItem> {
  const current = `${toISO(now)} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  const next = new Map<string, StudentLessonItem>();
  for (const lesson of lessons) {
    if (lesson.lessonStatus !== "SCHEDULED" || `${lesson.date} ${lesson.start}` < current) continue;
    if (!next.has(lesson.classId)) next.set(lesson.classId, lesson);
  }
  return next;
}

/** Counts per attendance result for the summary cards. */
export function attendanceCounts(lessons: StudentLessonItem[]) {
  return lessons.reduce(
    (sum, lesson) => {
      if (lesson.attendance === "PRESENT") sum.present += 1;
      else if (lesson.attendance === "ABSENT") sum.absent += 1;
      else if (lesson.attendance === "NO_SHOW") sum.noShow += 1;
      else sum.unrecorded += 1;
      return sum;
    },
    { present: 0, absent: 0, noShow: 0, unrecorded: 0 },
  );
}

export async function getLinkStatus(): Promise<StudentLinkStatus> {
  return fetchLinkStatus();
}

export async function listStudentSessions(classId?: string, from?: string): Promise<StudentLessonItem[]> {
  const lessons = await fetchStudentLessons({ classId, from });
  return lessons.map(toStudentLesson);
}

export async function listBookableSlots(): Promise<BookableSlotDay[]> {
  return slotsStore.map((d) => ({ ...d, slots: d.slots.map((s) => ({ ...s })) }));
}

export async function bookPrivateSlot(slotId: string): Promise<StudentLessonItem> {
  for (const day of slotsStore) {
    const slot = day.slots.find((s) => s.id === slotId);
    if (!slot) continue;
    if (slot.disabled) throw new Error("That slot has already been booked.");
    slot.disabled = true;
    const created: StudentLessonItem = {
      id: `ses-${Date.now()}`,
      classId: "cls-adv-cs",
      className: "Advanced CS 1-on-1",
      student: "Advanced CS 1-on-1",
      subject: "Giang Nguyễn",
      tutorName: "Giang Nguyễn",
      date: day.date,
      start: slot.time,
      end: slot.end,
      status: "pending",
      topic: "Booked 1-on-1 session (awaiting tutor confirmation)",
    };
    return { ...created };
  }
  throw new Error("Selected slot is no longer available.");
}

export async function getStudentBills(classId?: string): Promise<StudentBillsSummary> {
  return fetchStudentBills({ classId });
}
