import { ClassType, TuitionPolicy } from "../generated/prisma/client.js";

export const ALLOWED_POLICIES: Record<ClassType, TuitionPolicy[]> = {
  FIXED_GROUP: [TuitionPolicy.FIXED_MONTHLY, TuitionPolicy.PER_SCHEDULED_SESSION, TuitionPolicy.PER_ATTENDED_SESSION],
  FIXED_PRIVATE: [TuitionPolicy.FIXED_MONTHLY, TuitionPolicy.PER_SCHEDULED_SESSION, TuitionPolicy.PER_SESSION, TuitionPolicy.HOURLY, TuitionPolicy.PREPAID_PACKAGE],
  FLEXIBLE_PRIVATE: [TuitionPolicy.PER_BOOKED_SESSION, TuitionPolicy.PER_SESSION, TuitionPolicy.HOURLY, TuitionPolicy.PREPAID_PACKAGE],
  COURSE: [TuitionPolicy.FIXED_COURSE_FEE, TuitionPolicy.PER_SCHEDULED_SESSION],
  WORKSHOP: [TuitionPolicy.ONE_TIME_WORKSHOP_FEE],
};

export const CLASS_TYPES = Object.values(ClassType);
export const TUITION_POLICIES = Object.values(TuitionPolicy);

export const TUITION_AMOUNT_LABELS: Record<TuitionPolicy, string> = {
  FIXED_MONTHLY: "Monthly fee",
  PER_SCHEDULED_SESSION: "Session rate",
  PER_ATTENDED_SESSION: "Session rate",
  PER_SESSION: "Session rate",
  HOURLY: "Hourly rate",
  PER_BOOKED_SESSION: "Booking rate",
  PREPAID_PACKAGE: "Prepaid package",
  FIXED_COURSE_FEE: "Course fee",
  ONE_TIME_WORKSHOP_FEE: "Event fee",
};
