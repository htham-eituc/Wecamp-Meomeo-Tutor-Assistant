import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatMoney, vietnamDay } from "../src/features/tuition/tuition-api";
import { TuitionPage } from "../src/pages/tutor/tuition";
import { authedRequest } from "../src/services/authed";

vi.mock("../src/services/authed", () => ({ authedRequest: vi.fn() }));

const api = vi.mocked(authedRequest);
const student = { id: "student", fullName: "Minh An" };
const classes = [
  { id: "monthly", name: "Math", classType: "FIXED_GROUP", tuitionPolicy: "FIXED_MONTHLY" },
  { id: "private", name: "English", classType: "FIXED_PRIVATE", tuitionPolicy: "PER_SESSION" },
];
const enrollment = { id: "enrollment", startsOn: "2024-02-01", endsOn: null, student };
const period = { periodStartsOn: "2024-02-01T00:00:00.000Z", periodEndsOn: "2024-02-29T00:00:00.000Z" };
const item = { id: "item", description: "Monthly tuition", quantity: "1", amount: "800000", unitAmount: "800000", billingMonth: period.periodStartsOn };
const billId = "01234567-0000-4000-8000-000000000000";
type Payment = { paidAt: string; amount: string; method: "CASH"; note: string };
const initialBill = {
  id: billId, ...period, issuedAt: "2024-02-29T17:00:00Z", totalAmount: "750000", balanceDue: "750000",
  voidReason: null as string | null, paymentStatus: "UNPAID", enrollment: { student, class: { name: "Math" } },
  items: [item], adjustments: [{ id: "adj", amountDelta: "-50000", description: "Discount" }], payment: null as Payment | null,
};
let bill = { ...initialBill };
let remaining = 0;
let issued = false;
let previewFails = false;
let pendingDetail: Promise<void> | undefined;

beforeEach(() => {
  bill = { ...initialBill };
  remaining = 0;
  issued = false;
  previewFails = false;
  pendingDetail = undefined;
  api.mockReset();
  api.mockImplementation(async (path, init) => {
    const resource = path.replace("/api/billing", "").split("?")[0];
    const body = init?.body;
    if (resource === "/options") return { classes, students: [student] };
    if (/^\/classes\/.+\/enrollments$/.test(resource)) return { items: [enrollment] };
    if (resource === "/preview") {
      if (previewFails) throw new Error("Unable to calculate tuition.");
      const sessions = (body as { classId: string }).classId === "private";
      return { revision: "server-revision", attendancePending: sessions, rows: [{ enrollmentId: enrollment.id, student, ...period,
        subtotal: "800000", items: [item], lessons: sessions ? [{
          id: "lesson", participantId: "participant", startsAt: "2024-02-10T18:00:00.000Z", topic: "Past lesson",
          attendance: "PENDING", rate: "200000", amount: "0", minutes: 60, exclusion: "ATTENDANCE_PENDING", pending: true,
        }] : [],
      }] };
    }
    if (resource === "/bills") {
      if (init?.method === "POST") { issued = true; return { bills: [bill] }; }
      const show = !path.includes("view=payments") || bill.payment !== null;
      return { items: show ? [bill] : [], total: show ? 1 : 0, summary: { totalBilled: "750000", outstanding: bill.balanceDue, paymentsRecorded: bill.payment?.amount ?? "0" } };
    }
    if (resource === "/bills/" + billId) {
      await pendingDetail;
      return bill;
    }
    if (resource.endsWith("/payment")) {
      const input = body as { paidAt: string; amount: string; note: string };
      bill = { ...bill, paymentStatus: "PAID", balanceDue: "0", payment: { ...input, method: "CASH" } };
      return bill;
    }
    if (resource.endsWith("/void")) {
      bill = { ...bill, paymentStatus: "VOID", balanceDue: "0", voidReason: (body as { reason: string }).reason };
      return bill;
    }
    if (resource.endsWith("/prepaid")) {
      if (init?.method === "POST") remaining = (body as { deltaSessions: number }).deltaSessions;
      return { entries: remaining ? [{ id: "ledger", createdAt: "2024-02-15T10:00:00Z", reason: "OPENING_BALANCE", deltaSessions: remaining, description: null }] : [],
        credited: remaining, used: 0, remaining };
    }
    throw new Error("Unexpected API request " + path);
  });
});

afterEach(cleanup);

function renderTuition() {
  render(<MemoryRouter><TuitionPage /></MemoryRouter>);
}

async function openGenerate() {
  await screen.findByRole("button", { name: /View BILL-01234567/ });
  fireEvent.click(screen.getByRole("button", { name: "Generate bills" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Generate bills" }));
  await dialog.findByRole("option", { name: "Minh An" });
  return dialog;
}

async function openBill() {
  fireEvent.click(await screen.findByRole("button", { name: /View BILL-01234567/ }));
  return within(await screen.findByRole("dialog", { name: "BILL-01234567" }));
}

it("sends a preview revision and signed adjustment and reloads issued bills", async () => {
  renderTuition();
  const dialog = await openGenerate();
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  await dialog.findByText("Monthly tuition");
  fireEvent.change(dialog.getByLabelText(/Adjustment for/), { target: { value: "-50000" } });
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Issue bill" }).disabled).toBe(true);
  fireEvent.change(dialog.getByLabelText("Adjustment description"), { target: { value: "Discount" } });
  expect(dialog.getByText(formatMoney(750000n))).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "Issue bill" }));
  await screen.findByText("1 bill issued.");
  expect(issued).toBe(true);
  expect(api).toHaveBeenCalledWith("/api/billing/bills", { method: "POST", body: {
    classId: "monthly", month: vietnamDay().slice(0, 7), revision: "server-revision",
    adjustments: [{ enrollmentId: "enrollment", amountDelta: "-50000", description: "Discount" }],
  } });
  expect(api.mock.calls.filter(([path]) => path.startsWith("/api/billing/bills?"))).toHaveLength(2);
});

it("shows the persisted total once, records full payment and removes paid actions", async () => {
  renderTuition();
  const detail = await openBill();
  expect(detail.getByText("Discount")).toBeTruthy();
  fireEvent.click(detail.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  expect(form.getByLabelText<HTMLInputElement>("Full payment amount").value).toBe(formatMoney(750000n));
  fireEvent.click(form.getByRole("button", { name: "Save payment" }));
  await screen.findByText("Payment recorded.");
  expect(api).toHaveBeenCalledWith("/api/billing/bills/" + billId + "/payment", { method: "POST", body: {
    amount: "750000", method: "CASH", paidAt: vietnamDay(), note: undefined,
  } });
  let finishDetail!: () => void;
  pendingDetail = new Promise<void>((resolve) => { finishDetail = resolve; });
  fireEvent.click(screen.getByRole("tab", { name: "Payment history" }));
  fireEvent.click(await screen.findByRole("button", { name: /View BILL-01234567/ }));
  const loading = within(await screen.findByRole("dialog", { name: "Bill details" }));
  expect(loading.queryByRole("button", { name: "Record payment" })).toBeNull();
  finishDetail();
  const paid = within(await screen.findByRole("dialog", { name: "BILL-01234567" }));
  expect(paid.getByText("Paid " + formatMoney(750000n))).toBeTruthy();
  expect(paid.queryByRole("button", { name: "Void bill" })).toBeNull();
  expect(paid.queryByRole("button", { name: "Record payment" })).toBeNull();
});

it("requires a void reason and shows the saved reason", async () => {
  renderTuition();
  const dialog = await openBill();
  fireEvent.click(dialog.getByRole("button", { name: "Void bill" }));
  const form = within(screen.getByRole("dialog", { name: "Void bill" }));
  expect(form.getByRole<HTMLButtonElement>("button", { name: "Confirm void" }).disabled).toBe(true);
  fireEvent.change(form.getByLabelText("Reason for voiding"), { target: { value: "Wrong period" } });
  fireEvent.click(form.getByRole("button", { name: "Confirm void" }));
  await screen.findByText("Bill voided.");
  expect((await openBill()).getByText("Wrong period")).toBeTruthy();
});

it("blocks issuing a preview with pending attendance and links to Attendance", async () => {
  renderTuition();
  const dialog = await openGenerate();
  fireEvent.change(dialog.getByLabelText("Class"), { target: { value: "private" } });
  await dialog.findByRole("option", { name: "Minh An" });
  previewFails = true;
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  await dialog.findByText("Unable to calculate tuition.");
  previewFails = false;
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  expect(await dialog.findByText("Attendance has not been recorded")).toBeTruthy();
  expect(dialog.getByText("Complete attendance before issuing bills")).toBeTruthy();
  expect(dialog.getByRole("link", { name: "Open Attendance" }).getAttribute("href")).toBe("/tutor/attendance");
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Issue bill" }).disabled).toBe(true);
});

it("records the opening prepaid balance for the selected enrollment", async () => {
  renderTuition();
  fireEvent.click(screen.getByRole("tab", { name: "Prepaid sessions" }));
  await screen.findByText("No prepaid sessions left");
  fireEvent.click(screen.getByRole("button", { name: "Record opening balance" }));
  const dialog = within(screen.getByRole("dialog", { name: "Add prepaid ledger entry" }));
  fireEvent.change(dialog.getByLabelText("Sessions"), { target: { value: "3" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save entry" }));
  expect(await screen.findByText("+3")).toBeTruthy();
  expect(screen.queryByText("No prepaid sessions left")).toBeNull();
  expect(api).toHaveBeenCalledWith("/api/billing/enrollments/enrollment/prepaid", { method: "POST", body: {
    reason: "OPENING_BALANCE", deltaSessions: 3, description: "",
  } });
});

it("filters the server bill list by month and clears the filter", async () => {
  renderTuition();
  await screen.findByRole("button", { name: /View BILL-01234567/ });
  fireEvent.click(screen.getByLabelText("Billing month"));
  const picker = within(screen.getByRole("dialog", { name: "Choose month" }));
  fireEvent.click(picker.getByRole("button", { name: "Next year" }));
  const months = picker.getByRole("group", { name: /^Months in / });
  fireEvent.click(within(months).getAllByRole("button")[0]);
  expect(screen.queryByRole("dialog", { name: "Choose month" })).toBeNull();
  await screen.findByRole("button", { name: /View BILL-01234567/ });
  expect(api.mock.calls.some(([path]) => path.startsWith("/api/billing/bills?") && path.includes("month="))).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Clear month filter" }));
  await screen.findByRole("button", { name: /View BILL-01234567/ });
  expect(api.mock.calls.at(-1)?.[0]).not.toContain("month=");
});

it("selects February by keyboard and shows the leap-year period from the preview", async () => {
  renderTuition();
  const dialog = await openGenerate();
  fireEvent.click(dialog.getByLabelText("Billing month"));
  const picker = within(screen.getByRole("dialog", { name: "Choose month" }));
  fireEvent.change(picker.getByLabelText("Year"), { target: { value: "2024" } });
  const months = within(picker.getByRole("group", { name: "Months in 2024" }));
  expect(months.getAllByRole("button")).toHaveLength(12);
  const january = months.getByRole("button", { name: "January 2024" });
  january.focus();
  fireEvent.keyDown(january, { key: "ArrowRight" });
  const february = months.getByRole("button", { name: "February 2024" });
  expect(document.activeElement).toBe(february);
  fireEvent.keyDown(february, { key: "Enter" });
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  await dialog.findByText("01/02/2024 \u2013 29/02/2024");
  expect(api).toHaveBeenCalledWith("/api/billing/preview", { method: "POST", body: { classId: "monthly", month: "2024-02" } });
});

it("blocks a prepaid adjustment that would make the balance negative", async () => {
  renderTuition();
  fireEvent.click(screen.getByRole("tab", { name: "Prepaid sessions" }));
  fireEvent.click(await screen.findByRole("button", { name: "Adjust balance" }));
  const dialog = within(screen.getByRole("dialog", { name: "Add prepaid ledger entry" }));
  fireEvent.change(dialog.getByLabelText("Sessions"), { target: { value: "-1" } });
  expect(dialog.getByText("The balance cannot go below zero.")).toBeTruthy();
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Save entry" }).disabled).toBe(true);
});
