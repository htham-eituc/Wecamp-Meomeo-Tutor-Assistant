import { apiRequest } from "./api";
import { authClient } from "../lib/supabase";
import type { InviteState } from "../features/students/invitation-service";

export type ClassType = "FIXED_GROUP" | "FIXED_PRIVATE" | "FLEXIBLE_PRIVATE" | "COURSE" | "WORKSHOP";
export type TuitionPolicy = "FIXED_MONTHLY" | "PER_SCHEDULED_SESSION" | "PER_ATTENDED_SESSION" | "PER_SESSION" | "HOURLY" | "PER_BOOKED_SESSION" | "PREPAID_PACKAGE" | "FIXED_COURSE_FEE" | "ONE_TIME_WORKSHOP_FEE";
export type ClassStatus = "DRAFT" | "PUBLISHED" | "COMPLETED" | "ARCHIVED";

export type ClassItem = {
  id: string;
  tutorId: string;
  name: string;
  subject: string | null;
  description: string | null;
  coverImagePath: string | null;
  classType: ClassType;
  tuitionPolicy: TuitionPolicy;
  tuitionAmount: number | null;
  pendingPrice?: { id: string; amount: number; effectiveFrom: string } | null;
  nextPriceEffectiveFrom?: string;
  capacity: number | null;
  totalSessions: number | null;
  selfEnrollmentEnabled: boolean;
  publicCode: string | null;
  enrollmentCount: number;
  status: ClassStatus;
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export function enrollmentLabel({ classType, enrollmentCount, capacity }: Pick<ClassItem, "classType" | "enrollmentCount" | "capacity">) {
  if (classType === "FLEXIBLE_PRIVATE") {
    return enrollmentCount + (enrollmentCount === 1 ? " student enrolled" : " students enrolled");
  }
  return enrollmentCount + " / " + (capacity ?? (classType === "FIXED_PRIVATE" ? 1 : "∞"));
}

export type UpcomingLesson = {
  id: string; startsAt: string; endsAt: string; recurringScheduleId: string | null;
  availability?: boolean;
};

export type SlotTime = {
  date: string; start: string; end: string;
  weekdays?: number[]; count?: number; until?: string;
};
export type ClassSchedule = SlotTime & {
  additionalSlots?: SlotTime[];
  requestId: string;
  lessonId?: string; originalStart?: string; originalEnd?: string; scope?: string;
  availability?: boolean;
};

export async function fetchUpcomingLessons(id: string) {
  const response = await apiRequest<{ items: UpcomingLesson[] }>(`/api/classes/${id}/upcoming`, { headers: await authHeaders() });
  return response.items;
}

export type CreateClassPayload = {
  schedule?: ClassSchedule;
  name: string;
  subject?: string;
  description?: string;
  coverImagePath?: string | null;
  classType: ClassType;
  tuitionPolicy: TuitionPolicy;
  tuitionAmount: number;
  capacity?: number | null;
  totalSessions?: number | null;
  selfEnrollmentEnabled?: boolean;
};

export type UpdateClassPayload = {
  schedule?: ClassSchedule;
  name?: string;
  subject?: string | null;
  description?: string | null;
  coverImagePath?: string | null;
  tuitionAmount?: number;
  replacePendingPriceId?: string;
  capacity?: number | null;
  selfEnrollmentEnabled?: boolean;
  status?: ClassStatus;
};

export const CLASS_TYPE_LABELS = {
  FIXED_GROUP: "Fixed Group",
  FIXED_PRIVATE: "Fixed Private",
  FLEXIBLE_PRIVATE: "Flexible Private",
  COURSE: "Fixed Course",
  WORKSHOP: "Workshop",
} as const satisfies Record<ClassType, string>;

export const TUITION_POLICY_LABELS: Record<TuitionPolicy, string> = {
  FIXED_MONTHLY: "Fixed monthly",
  PER_SCHEDULED_SESSION: "Per scheduled session",
  PER_ATTENDED_SESSION: "Per attended session",
  PER_SESSION: "Per session",
  HOURLY: "Hourly",
  PER_BOOKED_SESSION: "Per booked session",
  PREPAID_PACKAGE: "Prepaid package",
  FIXED_COURSE_FEE: "Fixed course fee",
  ONE_TIME_WORKSHOP_FEE: "One-time fee",
};

export const TUITION_POLICY_SHORT: Record<TuitionPolicy, string> = {
  FIXED_MONTHLY: "/ month",
  PER_SCHEDULED_SESSION: "/ scheduled",
  PER_ATTENDED_SESSION: "/ attended",
  PER_SESSION: "/ session",
  HOURLY: "/ hour",
  PER_BOOKED_SESSION: "/ booked",
  PREPAID_PACKAGE: "/ package",
  FIXED_COURSE_FEE: "/ course",
  ONE_TIME_WORKSHOP_FEE: "One-time",
};

export const ALLOWED_POLICIES: Record<ClassType, TuitionPolicy[]> = {
  FIXED_GROUP: ["FIXED_MONTHLY", "PER_SCHEDULED_SESSION", "PER_ATTENDED_SESSION"],
  FIXED_PRIVATE: ["FIXED_MONTHLY", "PER_SCHEDULED_SESSION", "PER_SESSION", "HOURLY", "PREPAID_PACKAGE"],
  FLEXIBLE_PRIVATE: ["PER_BOOKED_SESSION", "PER_SESSION", "HOURLY", "PREPAID_PACKAGE"],
  COURSE: ["FIXED_COURSE_FEE", "PER_SCHEDULED_SESSION"],
  WORKSHOP: ["ONE_TIME_WORKSHOP_FEE"],
};

async function authHeaders(): Promise<HeadersInit> {
  const { data } = await authClient().auth.getSession();
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${data.session?.access_token}`,
  };
}

export async function fetchClasses(status?: ClassStatus, signal?: AbortSignal): Promise<ClassItem[]> {
  const query = status ? `?status=${status}` : "";
  const headers = await authHeaders();
  const result = await apiRequest<{ items: ClassItem[] }>(`/api/classes${query}`, { headers, signal });
  return result.items;
}

export async function fetchClass(id: string): Promise<ClassItem> {
  const headers = await authHeaders();
  return apiRequest<ClassItem>(`/api/classes/${id}`, { headers });
}

export type ClassEnrollment = {
  id: string;
  student: { id: string; fullName: string; phone: string | null; avatarPath: string | null; linked: boolean; canInvite: boolean; inviteState: InviteState };
  startsOn: string;
  endsOn: string | null;
  status: "active" | "upcoming" | "ended" | "cancelled";
  canEdit: boolean;
};

export type ClassMembers = {
  class: Pick<ClassItem, "id" | "name" | "classType" | "status" | "capacity"> & {
    activeStudentCount: number;
    scheduledLessonCount: number;
  };
  items: ClassEnrollment[];
  recurringSchedules: { weekday: number; startTime: string; endTime: string }[];
};

export async function fetchClassMembers(id: string): Promise<ClassMembers> {
  const headers = await authHeaders();
  return apiRequest<ClassMembers>(`/api/classes/${encodeURIComponent(id)}/enrollments`, { headers });
}

export async function createClass(payload: CreateClassPayload): Promise<ClassItem> {
  const headers = await authHeaders();
  return apiRequest<ClassItem>("/api/classes", { method: "POST", headers, body: JSON.stringify(payload) });
}

export async function updateClass(id: string, payload: UpdateClassPayload): Promise<ClassItem> {
  const headers = await authHeaders();
  return apiRequest<ClassItem>(`/api/classes/${id}`, { method: "PATCH", headers, body: JSON.stringify(payload) });
}

/** Creates a class code, or replaces the current one (the old code stops working). */
export async function generateClassCode(id: string): Promise<ClassItem> {
  const headers = await authHeaders();
  return apiRequest<ClassItem>(`/api/classes/${id}/public-code`, { method: "POST", headers });
}

export async function archiveClass(id: string): Promise<ClassItem> {
  const headers = await authHeaders();
  return apiRequest<ClassItem>(`/api/classes/${id}/archive`, { method: "POST", headers });
}
