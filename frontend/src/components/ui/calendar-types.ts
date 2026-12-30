export type SessionStatus =
  | "scheduled"
  | "completed"
  | "present"
  | "absent"
  | "no-show"
  | "makeup"
  | "cancelled"
  | "pending";

export type CalendarSession = {
  id: string;
  /** yyyy-mm-dd */
  date: string;
  /** HH:mm, 24-hour */
  start: string;
  /** HH:mm, 24-hour. Defaults to one hour after `start` in the week grid. */
  end?: string;
  student: string;
  subject?: string;
  note?: string;
  hasAbsences?: boolean;
  status?: SessionStatus;
};
