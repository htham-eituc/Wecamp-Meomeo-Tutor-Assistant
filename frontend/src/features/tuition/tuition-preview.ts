import { toISO } from "../../lib/date";
import type { TuitionPolicy } from "../../services/class-service";

export type PaymentMethod = "CASH" | "BANK_TRANSFER";

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank transfer",
};

export type Charge = {
  id: string;
  description: string;
  date: string;
  quantity: number;
  unitAmount: number;
  amount: number;
};

export type Adjustment = { amount: number; description: string };
type Payment = { paidOn: string; method: PaymentMethod; amount: number; note: string };

export type Bill = {
  id: string;
  reference: string;
  issuedOn: string;
  student: string;
  classId: string;
  startsOn: string;
  endsOn: string;
  items: Charge[];
  adjustment?: Adjustment;
  payment?: Payment;
  voidReason?: string;
};

export type ReviewLine = Charge & {
  time?: string;
  duration?: number;
  attendance?: string;
  reason: string;
  eligible: boolean;
};

export type BillPreview = Bill & { lines: ReviewLine[] };

export const previewClasses: { id: string; name: string; tuitionPolicy: TuitionPolicy; students: string[] }[] = [
  { id: "math", name: "Mathematics 9", tuitionPolicy: "FIXED_MONTHLY", students: ["Nguyễn Minh An", "Trần Gia Bình"] },
  { id: "english", name: "English 1-on-1", tuitionPolicy: "PER_SESSION", students: ["Lê Khánh Linh"] },
  { id: "physics", name: "Physics 1-on-1", tuitionPolicy: "HOURLY", students: ["Nguyễn Minh An"] },
  { id: "writing", name: "Essay Coaching", tuitionPolicy: "PER_BOOKED_SESSION", students: ["Trần Gia Bình"] },
  { id: "literature", name: "Literature 9", tuitionPolicy: "PER_ATTENDED_SESSION", students: ["Nguyễn Minh An", "Trần Gia Bình"] },
  { id: "science", name: "Science 9", tuitionPolicy: "PER_SCHEDULED_SESSION", students: ["Nguyễn Minh An", "Trần Gia Bình"] },
  { id: "course", name: "Web Development", tuitionPolicy: "FIXED_COURSE_FEE", students: ["Nguyễn Minh An"] },
  { id: "workshop", name: "Speaking Workshop", tuitionPolicy: "ONE_TIME_WORKSHOP_FEE", students: ["Trần Gia Bình"] },
];

export const previewMonth = toISO(new Date()).slice(0, 7);

export function monthPeriod(month: string): [string, string] {
  const [year, number] = month.split("-").map(Number);
  return [`${month}-01`, toISO(new Date(year, number, 0))];
}

export function billTotal(bill: Bill): number {
  return bill.items.reduce((sum, item) => sum + item.amount, 0) + (bill.adjustment?.amount ?? 0);
}

export function billStatus(bill: Bill): "void" | "paid" | "unpaid" {
  if (bill.voidReason) return "void";
  return bill.payment ? "paid" : "unpaid";
}

export function isEnrollmentFee(policy: TuitionPolicy) {
  return policy === "FIXED_COURSE_FEE" || policy === "ONE_TIME_WORKSHOP_FEE";
}

const [sampleStart, sampleEnd] = monthPeriod(previewMonth);

/** Demo fixtures for the UI. Pricing and eligibility will come from the billing API. */
export function previewBills(classId: string, student: string, startsOn: string, endsOn: string, existing: Bill[]) {
  const cls = previewClasses.find((entry) => entry.id === classId);
  if (!cls) return [];
  return cls.students.filter((name) => !student || name === student).flatMap((name) => {
    const isMonthly = cls.tuitionPolicy === "FIXED_MONTHLY";
    const enrollmentFee = isEnrollmentFee(cls.tuitionPolicy);
    const sourceId = `${classId}:${name}`;
    const claimed = (id: string) => existing.some((bill) => !bill.voidReason && bill.items.some((item) => item.id === id));
    const lines: ReviewLine[] = isMonthly || enrollmentFee ? (() => {
      const id = `${sourceId}:${enrollmentFee ? "enrollment" : startsOn}`;
      const price = cls.id === "course" ? 2000000 : cls.id === "workshop" ? 350000 : 800000;
      const eligible = !claimed(id);
      return [{
        id, date: enrollmentFee ? sampleStart : startsOn,
        description: isMonthly ? "Monthly tuition" : "Enrollment fee",
        quantity: 1, unitAmount: price, amount: eligible ? price : 0, eligible,
        reason: !eligible ? "Already billed" : isMonthly ? "Full monthly fee at the applicable rate" : "Fee frozen at enrollment",
      }];
    })() : demoLessons(sourceId, cls.tuitionPolicy, startsOn, endsOn, claimed);
    if (!lines.length) return [];
    return [{
      id: sourceId, classId, student: name, startsOn, endsOn, reference: "", issuedOn: "",
      items: lines.filter((line) => line.eligible), lines,
    } satisfies BillPreview];
  });
}

function demoLessons(sourceId: string, policy: TuitionPolicy, from: string, to: string, claimed: (id: string) => boolean): ReviewLine[] {
  const hourly = policy === "HOURLY";
  const booked = policy === "PER_BOOKED_SESSION";
  const privateLesson = hourly || booked || policy === "PER_SESSION";
  const attendanceOnly = policy === "PER_ATTENDED_SESSION";
  const chargeAbsence = hourly || booked || policy === "PER_SCHEDULED_SESSION";
  const sessions = [
    { topic: "Core concepts", attendance: "Present", reason: "Completed lesson", charge: true },
    { topic: "Guided practice", attendance: "Excused absence", reason: chargeAbsence ? "Completed lesson billed under this policy" : "Excused absences are excluded", charge: chargeAbsence },
    { topic: "Review exercises", attendance: "No-show", reason: attendanceOnly ? "Only attended lessons are charged" : "No-shows are charged under this policy", charge: !attendanceOnly },
    ...(privateLesson ? [{ topic: "Skills practice", attendance: "Present", reason: "Covered by one prepaid session", charge: false }] : []),
    { topic: "Make-up lesson", attendance: "Present", reason: "Included make-up lesson", charge: false },
    { topic: "Project review", attendance: "Cancelled", reason: "Cancelled lesson", charge: false },
    { topic: "Progress check", attendance: "Pending", reason: "Attendance needs review · excluded in this demo", charge: false },
  ];
  return sessions.flatMap((session, index) => {
    const date = `${previewMonth}-${String(index + 1).padStart(2, "0")}`;
    if (date < from || date > to) return [];
    const id = `${sourceId}:${date}`;
    const alreadyBilled = claimed(id);
    const eligible = session.charge && !alreadyBilled;
    return [{
      id, date, description: session.topic, time: "17:00", attendance: session.attendance,
      duration: hourly ? 90 : 60, quantity: hourly ? 1.5 : 1, unitAmount: 200000,
      amount: eligible ? hourly ? 300000 : 200000 : 0, eligible,
      reason: alreadyBilled ? "Already billed" : session.reason,
    }];
  });
}

const previousMonth = toISO(new Date(Number(previewMonth.slice(0, 4)), Number(previewMonth.slice(5)) - 2, 1)).slice(0, 7);
const [previousStart, previousEnd] = monthPeriod(previousMonth);
const [monthlyExample] = previewBills("math", previewClasses[0].students[0], sampleStart, sampleEnd, []);
const [paidExample] = previewBills("math", previewClasses[0].students[1], previousStart, previousEnd, []);

export const initialBills: Bill[] = [
  { ...monthlyExample, id: "preview-unpaid", reference: "BILL-0034", issuedOn: sampleStart, adjustment: { amount: -50000, description: "Sibling discount" } },
  { ...paidExample, id: "preview-paid", reference: "BILL-0033", issuedOn: previousStart, payment: { paidOn: sampleStart, method: "BANK_TRANSFER", amount: 800000, note: "" } },
  ...Array.from({ length: 32 }, (_, index): Bill => {
    const month = toISO(new Date(Number(previewMonth.slice(0, 4)), Number(previewMonth.slice(5)) - 3 - Math.floor(index / 4), 1)).slice(0, 7);
    const [startsOn, endsOn] = monthPeriod(month);
    const cls = previewClasses[index % previewClasses.length];
    const student = cls.students[Math.floor(index / previewClasses.length) % cls.students.length];
    const amount = 200000 + index % 5 * 150000;
    const id = `historical-${index}`;
    return {
      id, reference: `BILL-${String(32 - index).padStart(4, "0")}`, issuedOn: endsOn,
      classId: cls.id, student, startsOn, endsOn,
      items: [{ id, date: startsOn, description: "Tuition charge", quantity: 1, unitAmount: amount, amount }],
      ...(index % 5 === 0 ? { voidReason: "Replaced after a billing correction" } : index % 3 !== 0 ? {
        payment: { paidOn: endsOn, amount, method: index % 2 === 0 ? "CASH" : "BANK_TRANSFER", note: "" },
      } : {}),
    };
  }),
];
