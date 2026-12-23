import { authedRequest } from "../../services/authed";

/** Shapes returned by the student-only portal routes (backend student-portal-service). */

export type LessonStatusDto = "SCHEDULED" | "COMPLETED" | "CANCELLED";
export type AttendanceStatusDto = "PENDING" | "PRESENT" | "ABSENT" | "NO_SHOW";

export type StudentLessonDto = {
  id: string;
  participantId: string;
  classId: string;
  className: string;
  tutorName: string;
  /** yyyy-mm-dd, Vietnam time */
  date: string;
  /** HH:mm, Vietnam time */
  start: string;
  end: string;
  lessonStatus: LessonStatusDto;
  attendance: AttendanceStatusDto;
  makeUpFor: string | null;
  topic: string | null;
  cancellationReason: string | null;
  tutorNote: string | null;
};

export type BillStatusDto = "PAID" | "PARTIAL" | "UNPAID";

export type StudentBillDto = {
  id: string;
  classId: string;
  className: string;
  periodStartsOn: string;
  periodEndsOn: string;
  issuedAt: string;
  note: string | null;
  items: {
    id: string;
    type: "SESSION" | "MONTHLY" | "COURSE" | "WORKSHOP";
    description: string;
    date: string | null;
    quantity: number;
    unitAmount: number;
    amount: number;
  }[];
  adjustments: { id: string; description: string; amount: number }[];
  payment: { amount: number; paidAt: string; method: "CASH" | "BANK_TRANSFER" } | null;
  total: number;
  paid: number;
  remaining: number;
  status: BillStatusDto;
};

export type StudentBillsDto = {
  items: StudentBillDto[];
  summary: { total: number; paid: number; remaining: number };
  prepaid: { classId: string; className: string; sessionsLeft: number }[];
};

export type LinkStatusDto = { linked: boolean; enrollmentCount: number };

function query(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function fetchLinkStatus(): Promise<LinkStatusDto> {
  return authedRequest<LinkStatusDto>("/api/student/link-status");
}

export async function fetchStudentLessons(params: { classId?: string; from?: string; to?: string } = {}) {
  const result = await authedRequest<{ items: StudentLessonDto[] }>(`/api/student/lessons${query(params)}`);
  return result.items;
}

export function fetchStudentBills(params: { classId?: string } = {}): Promise<StudentBillsDto> {
  return authedRequest<StudentBillsDto>(`/api/student/bills${query(params)}`);
}
