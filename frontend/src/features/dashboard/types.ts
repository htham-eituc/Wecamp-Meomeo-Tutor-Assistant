export type DashboardStats = {
  activeStudents: number;
  /** This month, 0 to 1. */
  attendanceRate: number;
  /** This month, in VND. */
  billedRevenue: number;
  unpaidCount: number;
  /** Total of all unpaid bills, in VND. */
  unpaidAmount: number;
};

/** "completed" means the tutor confirmed the lesson. A scheduled lesson that has ended is not confirmed yet. */
export type LessonStatus = "scheduled" | "completed" | "cancelled";

export type DashboardLesson = {
  id: string;
  /** Same id the attendance page uses, so the link can open this lesson's roster. */
  classId: string;
  /** yyyy-mm-dd, local date. */
  date: string;
  /** HH:mm */
  startTime: string;
  /** HH:mm */
  endTime: string;
  className: string;
  studentCount: number;
  status: LessonStatus;
  /** True once the tutor has marked anyone for this lesson. The dashboard then offers "Continue attendance" instead of "Take attendance". */
  attendanceStarted?: boolean;
};

export type UnpaidBill = {
  id: string;
  studentName: string;
  /** The class the bill is for, so two bills for one student can be told apart. */
  className: string;
  /** Billing month, yyyy-mm. */
  period: string;
  /** In VND. */
  amount: number;
  /** yyyy-mm-dd, local date. */
  dueDate: string;
};

/** What a tutor sees for a lesson once the clock is taken into account. */
export type LessonPhase =
  | "upcoming"
  | "in-progress"
  | "awaiting-confirmation"
  | "completed"
  | "cancelled";

export type DashboardLinks = {
  students: string;
  attendance: string;
  calendar: string;
  tuition: string;
  unpaidTuition: string;
  billedTuition: string;
};

export type MonthlyRevenue = {
  /** yyyy-mm */
  month: string;
  /** Short month name, for example "Dec". */
  label: string;
  /** Billed in that month, in VND. */
  amount: number;
};

/** What was billed this month, split by payment status, in VND. */
export type PaymentStatusSplit = {
  paid: number;
  unpaid: number;
  overdue: number;
};

export type Trends = {
  /** Oldest first. The last one is the current month. */
  revenueByMonth: MonthlyRevenue[];
  paymentStatusThisMonth: PaymentStatusSplit;
};
