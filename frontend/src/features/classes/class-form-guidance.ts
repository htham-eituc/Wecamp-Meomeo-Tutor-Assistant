import type { IconName } from "../../components/ui/icon";
import type { ClassType, TuitionPolicy } from "../../services/class-service";

export const CLASS_TYPE_GUIDANCE: Record<ClassType, { description: string; icon: IconName }> = {
  FIXED_GROUP: { description: "You set the lesson schedule for a group of students.", icon: "users" },
  FIXED_PRIVATE: { description: "You set the lesson schedule for one active student.", icon: "calendar" },
  FLEXIBLE_PRIVATE: { description: "Students book your available times, one student per slot.", icon: "clock" },
  COURSE: { description: "A class with a set number of lessons.", icon: "book" },
  WORKSHOP: { description: "A single scheduled event.", icon: "calendar" },
};

export const TUITION_GUIDANCE: Record<TuitionPolicy, {
  description: string; amountLabel: string; unit: string; amountHint: string; icon: IconName;
}> = {
  FIXED_MONTHLY: {
    description: "Charge a full monthly fee if the student is enrolled for any part of that month.",
    amountLabel: "Monthly fee", unit: "month", amountHint: "Per student per calendar month.", icon: "calendar",
  },
  PER_SCHEDULED_SESSION: {
    description: "Charge for each completed lesson, including absences by default.",
    amountLabel: "Session rate", unit: "session", amountHint: "Per student per session.", icon: "repeat",
  },
  PER_ATTENDED_SESSION: {
    description: "Charge for completed lessons marked Present by default.",
    amountLabel: "Session rate", unit: "session", amountHint: "Per student per session.", icon: "check-circle",
  },
  PER_SESSION: {
    description: "Charge for Present and No-show on completed lessons. Excused absences are free by default.",
    amountLabel: "Session rate", unit: "session", amountHint: "Per student per session.", icon: "file",
  },
  HOURLY: {
    description: "Charge using the scheduled duration of each completed lesson, including absences by default.",
    amountLabel: "Hourly rate", unit: "hour", amountHint: "Per student per hour.", icon: "clock",
  },
  PER_BOOKED_SESSION: {
    description: "Charge for each completed private booking, including absences by default.",
    amountLabel: "Booking rate", unit: "booking", amountHint: "Per student per booking.", icon: "calendar",
  },
  PREPAID_PACKAGE: {
    description: "Set the session count and confirm the price when issuing each package bill. Full payment adds the credits.",
    amountLabel: "Default package price", unit: "package", amountHint: "Per student per package.", icon: "wallet",
  },
  FIXED_COURSE_FEE: {
    description: "Charge one full fee per course enrollment, including students who join late.",
    amountLabel: "Course fee", unit: "course", amountHint: "Per student per course enrollment.", icon: "book",
  },
  ONE_TIME_WORKSHOP_FEE: {
    description: "Charge a one-time fee for each student enrolled in the workshop.",
    amountLabel: "Workshop fee", unit: "workshop", amountHint: "Per student per workshop enrollment.", icon: "wallet",
  },
};
