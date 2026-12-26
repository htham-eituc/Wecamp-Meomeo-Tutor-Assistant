// Mock data & service contracts for the Student Portal.
// Function signatures and field names follow the Prisma schema (Class, Enrollment,
// LessonSession, Bill/Payment) so swapping in real API calls later only changes this file.

import type { CalendarSession, FeeRow } from "../../components/ui";
import { addDays, mondayOf, toISO } from "../../lib/date";
import { fetchClassByCode, fetchStudentClasses, postEnrollment } from "./student-class-api";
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
};

export type BookableSlotDay = {
  date: string;
  label: string;
  slots: { id: string; time: string; end: string; disabled?: boolean }[];
};

export type StudentMonthlyBill = {
  monthKey: string;
  monthLabel: string;
  paid: number;
  rows: FeeRow[];
};

export type StudentPaymentRecord = {
  id: string;
  paidAt: string;
  className: string;
  method: string;
  amount: number;
  status: "paid" | "partial";
};

export type StudentBalanceSummary = {
  prepaidRemaining: number;
  prepaidClassName: string;
  months: StudentMonthlyBill[];
  payments: StudentPaymentRecord[];
};

/** Accent-insensitive normalization (matching PR #13 students search). */
export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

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

function createInitialSessions(): StudentLessonItem[] {
  const mon = mondayOf(new Date());
  const d = (offset: number) => toISO(addDays(mon, offset));

  return [
    {
      id: "ses-1",
      classId: "cls-fullstack",
      className: "MeomeoCamp Full-Stack",
      student: "MeomeoCamp Full-Stack",
      subject: "Giang Nguyễn",
      tutorName: "Giang Nguyễn",
      date: d(1),
      start: "19:30",
      end: "21:00",
      status: "present",
      topic: "Prisma ORM & REST API design",
    },
    {
      id: "ses-2",
      classId: "cls-fullstack",
      className: "MeomeoCamp Full-Stack",
      student: "MeomeoCamp Full-Stack",
      subject: "Giang Nguyễn",
      tutorName: "Giang Nguyễn",
      date: d(3),
      start: "19:30",
      end: "21:00",
      status: "scheduled",
      topic: "Supabase Storage & RLS policies",
    },
    {
      id: "ses-3",
      classId: "cls-adv-cs",
      className: "Advanced CS 1-on-1",
      student: "Advanced CS 1-on-1",
      subject: "Giang Nguyễn",
      tutorName: "Giang Nguyễn",
      date: d(4),
      start: "16:00",
      end: "17:30",
      status: "scheduled",
      topic: "Graph traversal & shortest paths",
    },
    {
      id: "ses-4",
      classId: "cls-adv-cs",
      className: "Advanced CS 1-on-1",
      student: "Advanced CS 1-on-1",
      subject: "Giang Nguyễn",
      tutorName: "Giang Nguyễn",
      date: d(5),
      start: "09:30",
      end: "11:00",
      status: "makeup",
      topic: "Make-up: Dynamic Programming",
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

let sessionsStore: StudentLessonItem[] = createInitialSessions();
let slotsStore: BookableSlotDay[] = createInitialSlots();

export function resetStudentPortalMockStore(): void {
  sessionsStore = createInitialSessions();
  slotsStore = createInitialSlots();
}

/** Classes come from the backend; sessions, slots and balance are still mock data. */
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

export async function listStudentSessions(): Promise<StudentLessonItem[]> {
  return sessionsStore.map((s) => ({ ...s }));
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
    sessionsStore = [...sessionsStore, created];
    return { ...created };
  }
  throw new Error("Selected slot is no longer available.");
}

export async function getStudentBalance(): Promise<StudentBalanceSummary> {
  return {
    prepaidRemaining: 4,
    prepaidClassName: "Advanced CS 1-on-1",
    months: [
      {
        monthKey: "2026-12",
        monthLabel: "12/2026",
        paid: 3500000,
        rows: [
          { date: "01/12", label: "MeomeoCamp Full-Stack (Course fee)", rate: 3500000 },
          { date: "06/12", label: "Advanced CS 1-on-1 (1.5h)", rate: 225000 },
          { date: "10/12", label: "Advanced CS 1-on-1 (1.5h)", rate: 225000, kind: "absent", counted: false },
          { date: "13/12", label: "Advanced CS 1-on-1 (1.5h)", rate: 225000, kind: "makeup" },
        ],
      },
      {
        monthKey: "2026-11",
        monthLabel: "11/2026",
        paid: 675000,
        rows: [
          { date: "16/11", label: "Advanced CS 1-on-1 (1.5h)", rate: 225000 },
          { date: "23/11", label: "Advanced CS 1-on-1 (1.5h)", rate: 225000 },
          { date: "30/11", label: "Advanced CS 1-on-1 (1.5h)", rate: 225000 },
        ],
      },
    ],
    payments: [
      {
        id: "pay-1",
        paidAt: "2026-12-02",
        className: "MeomeoCamp Full-Stack",
        method: "Bank transfer",
        amount: 3500000,
        status: "paid",
      },
      {
        id: "pay-2",
        paidAt: "2026-11-30",
        className: "Advanced CS 1-on-1",
        method: "Bank transfer",
        amount: 675000,
        status: "paid",
      },
    ],
  };
}
