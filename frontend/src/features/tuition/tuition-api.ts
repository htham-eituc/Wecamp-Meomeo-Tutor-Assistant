import { useEffect, useState } from "react";
import { toISO } from "../../lib/date";
import { authedRequest } from "../../services/authed";
import type { ClassType, TuitionPolicy } from "../../services/class-service";

export const PAYMENT_LABELS = { CASH: "Cash", BANK_TRANSFER: "Bank transfer" };
export type PaymentMethod = keyof typeof PAYMENT_LABELS;
export type Student = { id: string; fullName: string; phone?: string | null };
export type BillingClass = { id: string; name: string; classType: ClassType; tuitionPolicy: TuitionPolicy };
export type Enrollment = { id: string; startsOn: string; endsOn: string | null; student: Student;
  outsidePeriod?: "BEFORE_ENROLLMENT" | "AFTER_ENROLLMENT" | null };
export type Selection = { classId: string; studentId?: string; enrollmentId?: string; month?: string; startsOn?: string; endsOn?: string; packageSessions?: number; packageAmount?: string };
type Item = { id?: string; description: string; quantity: number | string; amount: string; unitAmount: string;
  billingMonth: string | null; lessonParticipantId: string | null; lessonStartsAt?: string };
type Lesson = { id: string; startsAt: string; attendance: string; participantId: string; topic: string | null;
  rate: string | null; amount: string; minutes: number; quantity: number; exclusion: string | null; pending: boolean };
type Preview = { revision: string; attendancePending: boolean; rows: { enrollmentId: string; student: Student; periodStartsOn: string; periodEndsOn: string;
  subtotal: string; items: Item[]; lessons: Lesson[]; existingMonthlyBillId?: string;
  existingFixedFeeBillId?: string;
  pendingLessons?: { id: string; startsAt: string }[] }[] };
type BillPayload = { id: string; issuedAt: string; periodStartsOn: string; periodEndsOn: string; totalAmount: string; balanceDue: string;
  voidReason: string | null; paymentStatus: "PAID" | "UNPAID" | "VOID"; enrollment: { student: Student; class: { name: string } };
  items?: Item[]; adjustments?: { id: string; amountDelta: string; description: string }[];
  payment: { method: PaymentMethod; paidAt: string; amount: string; note: string | null } | null };
type Summary = { totalBilled: string; paymentsRecorded: string; outstanding: string };
export type LedgerReason = "OPENING_BALANCE" | "MANUAL_CREDIT" | "MANUAL_ADJUSTMENT";
export type PaymentReceipt = {
  amount: string; method: PaymentMethod; paidAt: string; note: string | null;
  id: string; kind: "BILL" | "PREPAID"; reference: string; student: string; className: string; sessions: number | null;
};
export type Ledger = { credited: number; used: number; remaining: number; entries: {
  id: string; createdAt: string; reason: LedgerReason | "LESSON_CONSUMPTION" | "REVERSAL" | "PACKAGE_PURCHASE";
  deltaSessions: number; description: string | null; packageBillItemId?: string | null;
}[] };

const api = <T>(path: string, body?: unknown) => authedRequest<T>("/api/billing" + path, body === undefined ? {} : { method: "POST", body });
export const billingOptions = () => api<{ classes: BillingClass[]; students: Student[] }>("/options");
export const classEnrollments = (id: string) => api<{ items: Enrollment[] }>("/classes/" + id + "/enrollments");
export const packageEnrollments = (id: string) => api<{ items: Enrollment[] }>("/classes/" + id + "/enrollments?purpose=package");
export const periodEnrollments = (key: string) => api<{ items: Enrollment[] }>("/classes/" + key);
export const billDetail = async (id: string) => mapBill(await api<BillPayload>("/bills/" + id));
export const issueBills = (selection: Selection, revision: string, adjustments: { enrollmentId: string; amountDelta: string; description: string }[]) =>
  api<{ bills: { id: string }[] }>("/bills", { ...selection, revision, adjustments });
export const recordPayment = (id: string, body: { amount: string; method: PaymentMethod; paidAt: string; note?: string }) =>
  api<BillPayload>("/bills/" + id + "/payment", body);
export const voidBill = (id: string, reason: string) => api<BillPayload>("/bills/" + id + "/void", { reason });
export const prepaidHistory = (id: string, body?: { reason: LedgerReason; deltaSessions: number; description: string }) =>
  api<Ledger>("/enrollments/" + id + "/prepaid", body);
export const listPaymentHistory = (query: string) => api<{ items: PaymentReceipt[]; total: number }>("/payments?" + query);

export async function listBills(query: string) {
  const result = await api<{ items: BillPayload[]; total: number; summary: Summary }>("/bills?" + query);
  return { ...result, items: result.items.map(mapBill) };
}

export const formatMoney = (amount: bigint) => amount.toLocaleString("vi-VN") + " ₫";
const dateFormatter = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" });
const timeFormatter = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });
export const vietnamDay = (date: string | Date = new Date()) => dateFormatter.format(new Date(date));
export function monthPeriod(month: string) {
  const [year, number] = month.split("-").map(Number);
  return [month + "-01", toISO(new Date(year, number, 0))] as const;
}
export const isEnrollmentFee = (policy: TuitionPolicy) => policy === "FIXED_COURSE_FEE" || policy === "ONE_TIME_WORKSHOP_FEE" || policy === "PREPAID_PACKAGE";
const period = (row: { periodStartsOn: string; periodEndsOn: string }) =>
  ({ startsOn: row.periodStartsOn.slice(0, 10), endsOn: row.periodEndsOn.slice(0, 10) });
const charge = (item: Item) => ({ description: item.description, quantity: Number(item.quantity), amount: BigInt(item.amount), unitAmount: BigInt(item.unitAmount) });
function mapBill(bill: BillPayload) {
  return {
    id: bill.id, reference: "BILL-" + bill.id.slice(0, 8).toUpperCase(),
    ...period(bill), issuedOn: vietnamDay(bill.issuedAt), student: bill.enrollment.student.fullName, className: bill.enrollment.class.name,
    status: bill.paymentStatus.toLowerCase() as "paid" | "unpaid" | "void", voidReason: bill.voidReason,
    total: BigInt(bill.totalAmount), balanceDue: BigInt(bill.balanceDue), adjustments: bill.adjustments ?? [],
    items: (bill.items ?? []).map((item) => ({ ...charge(item), id: item.id, date: item.lessonStartsAt
      ? vietnamDay(item.lessonStartsAt) : item.billingMonth?.slice(0, 10) ?? (item.lessonParticipantId ? null : period(bill).startsOn) })),
    payment: bill.payment && { ...bill.payment, paidOn: vietnamDay(bill.payment.paidAt), amount: BigInt(bill.payment.amount) },
  };
}
export type Bill = ReturnType<typeof mapBill>;

const exclusions: Record<string, string> = {
  CANCELLED: "Lesson cancelled", ALREADY_BILLED: "Already billed", PREPAID: "Covered by prepaid sessions",
  ATTENDANCE_PENDING: "Attendance has not been recorded", NOT_COMPLETED: "Lesson not completed",
  MARKED_NON_BILLABLE: "Marked non-billable", NOT_ATTENDED: "Student did not attend",
  EXCUSED_ABSENCE: "Excused absence", NOT_A_BOOKING: "Not a private booking",
};
const attendance: Record<string, string> = { PENDING: "Pending", PRESENT: "Present", ABSENT: "Absent", NO_SHOW: "No-show" };

export async function previewBills(selection: Selection) {
  const data = await api<Preview>("/preview", selection);
  const rows = data.rows.map((row) => {
    const items = row.items.map(charge);
    const lines: { id: string; date: string; description: string; unitAmount: bigint; amount: bigint;
      eligible: boolean; reason: string; exclusion?: string | null; attendance?: string; duration?: number; time?: string }[] =
      row.lessons.map((lesson) => ({
        id: lesson.participantId, date: vietnamDay(lesson.startsAt), time: timeFormatter.format(new Date(lesson.startsAt)),
        description: lesson.topic || "Lesson tuition", attendance: attendance[lesson.attendance], duration: lesson.minutes,
        unitAmount: BigInt(lesson.rate ?? 0), amount: BigInt(lesson.amount), eligible: BigInt(lesson.amount) > 0n, exclusion: lesson.exclusion,
        reason: lesson.exclusion ? exclusions[lesson.exclusion] ?? "Excluded" : BigInt(lesson.amount) > 0n ? "Charged at the frozen rate" : "No charge",
      }));
    if (!lines.length) row.items.forEach((item, index) => lines.push({
      ...items[index], id: String(index), date: item.billingMonth?.slice(0, 10) ?? period(row).startsOn,
      eligible: true, reason: "Charged at the applicable rate",
    }));
    const pendingLessons = (row.pendingLessons ?? row.lessons.filter((lesson) => lesson.pending)).map(({ id, startsAt }) => ({
      id, date: vietnamDay(startsAt), time: timeFormatter.format(new Date(startsAt)),
    }));
    return { id: row.enrollmentId, studentId: row.student.id, student: row.student.fullName, ...period(row), items, lines,
      existingMonthlyBillId: row.existingMonthlyBillId, existingFixedFeeBillId: row.existingFixedFeeBillId, pendingLessons,
      subtotal: BigInt(row.subtotal) };
  });
  return { selection, revision: data.revision, attendancePending: data.attendancePending, rows };
}
export type BillPreview = Awaited<ReturnType<typeof previewBills>>["rows"][number];
export type ReviewLine = BillPreview["lines"][number];

export function billingError(error: unknown) {
  return error instanceof Error ? error.message : "Unable to complete the request. Try again.";
}

export function useBillingQuery<T>(key: string | null, load: (key: string) => Promise<T>, refresh = 0) {
  const [result, setResult] = useState<{ key: string; refresh: number; data?: T; error?: string }>();
  useEffect(() => {
    if (key === null) return;
    let active = true;
    load(key).then(
      (data) => { if (active) setResult({ key, refresh, data }); },
      (error: unknown) => { if (active) setResult({ key, refresh, error: billingError(error) }); },
    );
    return () => { active = false; };
  }, [key, refresh, load]);
  return result?.key === key && result.refresh === refresh ? result : undefined;
}
