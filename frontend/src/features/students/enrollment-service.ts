import { authedRequest } from "../../services/authed";

/** Dates are "yyyy-mm-dd". Both ends are inclusive, as in the database schema design. */
export type EnrollmentInput = {
  classId: string;
  startsOn: string;
  endsOn: string | null;
};

export type Enrollment = EnrollmentInput & { id: string; participationEndsAt?: string | null; cancelledAt?: string | null; studentId: string; className: string };

export type ClassOption = { id: string; name: string };

/** Published classes the tutor can still enroll students in. */
export async function listClassOptions(): Promise<ClassOption[]> {
  return (await authedRequest<{ items: ClassOption[] }>("/api/class-options")).items;
}

export async function listEnrollments(studentId: string): Promise<Enrollment[]> {
  return (await authedRequest<{ items: Enrollment[] }>(`/api/students/${studentId}/enrollments`)).items;
}

// The server rechecks overlap, capacity and publication; the dialog only pre-checks dates.
export async function createEnrollment(studentId: string, input: EnrollmentInput): Promise<Enrollment> {
  return authedRequest<Enrollment>(`/api/students/${studentId}/enrollments`, { method: "POST", body: input });
}

export async function updateEnrollment(id: string, input: EnrollmentInput): Promise<Enrollment> {
  return authedRequest<Enrollment>(`/api/enrollments/${id}`, {
    method: "PATCH",
    body: { startsOn: input.startsOn, endsOn: input.endsOn },
  });
}
