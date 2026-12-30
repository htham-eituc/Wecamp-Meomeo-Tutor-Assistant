import { authedRequest } from "../../services/authed";
import type { InviteState } from "./invitation-service";

export type StudentInput = {
  fullName: string;
  phone: string | null;
  email: string | null;
  parentName: string | null;
  parentPhone: string | null;
  parentEmail: string | null;
  notes: string | null;
};

export type StudentStatus = "ACTIVE" | "ARCHIVED";

export type Student = StudentInput & {
  id: string;
  status: StudentStatus;
  /** The student has connected an account to this profile. */
  linked: boolean;
  inviteState: InviteState;
  canInvite: boolean;
  avatarPath?: string | null;
  /** What the student asked to fix on their invitation, until the tutor sends a new link. */
  correctionNote: string | null;
};

export async function listStudents(): Promise<Student[]> {
  return (await authedRequest<{ items: Student[] }>("/api/students")).items;
}

export async function getStudent(id: string): Promise<Student> {
  return authedRequest<Student>(`/api/students/${encodeURIComponent(id)}`);
}

export async function createStudent(input: StudentInput): Promise<Student> {
  return authedRequest<Student>("/api/students", { method: "POST", body: input });
}

export async function updateStudent(id: string, input: StudentInput): Promise<Student> {
  return authedRequest<Student>(`/api/students/${id}`, { method: "PATCH", body: input });
}

/** Archive keeps all history and hides the student from new enrollments and invitations. */
export async function setStudentStatus(id: string, status: StudentStatus): Promise<Student> {
  return authedRequest<Student>(`/api/students/${id}`, { method: "PATCH", body: { status } });
}

/** Only works for a student with no enrollments, invitations or linked account (otherwise 409). */
export async function deleteStudent(id: string): Promise<void> {
  await authedRequest<void>(`/api/students/${id}`, { method: "DELETE" });
}
