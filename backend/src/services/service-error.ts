/** A business-rule failure the API reports as `{ error: { code, message } }`. */
export class ServiceError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
    public lessons?: { lessonId: string; className: string; startsAt: Date; endsAt: Date; ongoing: boolean }[],
  ) {
    super(message);
  }
}

/**
 * Database constraints are the last line of defence against concurrent writes. When one fires,
 * report it as the same business error the pre-check would have produced.
 */
export function translateDbError(error: unknown): never {
  const text = error instanceof Error ? `${error.message} ${JSON.stringify((error as { meta?: unknown }).meta ?? "")}` : "";
  if (text.includes("enrollment_no_overlap")) {
    throw new ServiceError(409, "ENROLLMENT_OVERLAP", "This student is already enrolled in this class during these dates.");
  }
  if (text.includes("another Student profile for this Tutor")) {
    throw new ServiceError(409, "ACCOUNT_LINK_CONFLICT", "This account is already linked to another student profile of the same tutor.");
  }
  if (text.includes("student_access_one_self") || text.includes("student_access_user_id_student_id_key")) {
    throw new ServiceError(409, "ALREADY_LINKED", "This student profile is already linked to an account.");
  }
  throw error;
}
