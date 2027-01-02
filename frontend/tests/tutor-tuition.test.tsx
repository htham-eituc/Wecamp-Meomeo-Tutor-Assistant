import { cleanup, fireEvent, render, screen, waitFor, within } from "./test-utils";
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
const packageClass = { id: "package", name: "Private English", classType: "FIXED_PRIVATE", tuitionPolicy: "PREPAID_PACKAGE" };
let showPackageClass = false;
let bill = { ...initialBill };
let remaining = 0;
let ledgerEntries: { id: string; createdAt: string; reason: string; deltaSessions: number; description?: string }[] = [];
let issued = false;
let previewFails = false;
let pendingDetail: Promise<void> | undefined;

beforeEach(() => {
  showPackageClass = false;
  bill = { ...initialBill };
  remaining = 0;
  ledgerEntries = [];
  issued = false;
  previewFails = false;
  pendingDetail = undefined;
  api.mockReset();
  api.mockImplementation(async (path, init) => {
    const resource = path.replace("/api/billing", "").split("?")[0];
    const body = init?.body;
    if (resource === "/options") return { classes: showPackageClass ? [...classes, packageClass] : classes, students: [student] };
    if (/^\/classes\/.+\/enrollments$/.test(resource)) return { items: [enrollment] };
    if (resource === "/preview") {
      if (previewFails) throw new Error("Unable to calculate tuition.");
      const selection = body as { classId: string; packageSessions?: number; packageAmount?: string };
      const sessions = selection.classId === "private";
      const amount = selection.packageAmount ?? "3000000";
      if (selection.classId === "package") return { revision: "package-revision", attendancePending: false, rows: [{
        enrollmentId: enrollment.id, student, ...period, subtotal: amount, lessons: [],
        items: [{ ...item, description: `Prepaid package (${selection.packageSessions} sessions)`, amount, unitAmount: amount }],
      }] };
      return { revision: "server-revision", attendancePending: sessions, rows: [{ enrollmentId: enrollment.id, student, ...period,
        subtotal: "800000", items: [item], lessons: sessions ? [{
          id: "lesson", participantId: "participant", startsAt: "2024-02-10T18:00:00.000Z", topic: "Past lesson",
          attendance: "PENDING", rate: "200000", amount: "0", minutes: 60, exclusion: "ATTENDANCE_PENDING", pending: true,
        }] : [],
      }] };
    }
    if (resource === "/bills") {
      if (init?.method === "POST") {
        issued = true;
        const selection = body as { packageSessions?: number; packageAmount?: string };
        if (selection.packageSessions) {
          const amount = selection.packageAmount ?? "3000000";
          bill = { ...bill, items: [{ ...item, description: `Prepaid package (${selection.packageSessions} sessions)`, amount, unitAmount: amount }],
            totalAmount: amount, balanceDue: amount, adjustments: [], enrollment: { student, class: { name: "Private English" } } };
        }
        return { bills: [bill] };
      }
      const show = !path.includes("view=payments") || bill.payment !== null;
      const received = BigInt(bill.payment?.amount ?? "0");
      return { items: show ? [bill] : [], total: show ? 1 : 0, summary: { totalBilled: "750000", outstanding: bill.balanceDue, paymentsRecorded: received.toString() } };
    }
    if (resource === "/payments") {
      const items = [
        ...(bill.payment ? [{ ...bill.payment, id: bill.id, kind: "BILL", reference: "BILL-01234567", student: student.fullName, className: "Math" }] : []),
      ];
      return { items, total: items.length };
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
      if (init?.method === "POST") {
        const entry = body as { reason: string; deltaSessions: number; description: string };
        remaining += entry.deltaSessions;
        ledgerEntries = [{ id: String(ledgerEntries.length), createdAt: "2024-02-15T10:00:00Z", ...entry }, ...ledgerEntries];
      }
      const credited = ledgerEntries.filter(({ reason }) => reason !== "MANUAL_ADJUSTMENT").reduce((sum, { deltaSessions }) => sum + deltaSessions, 0);
      return { entries: ledgerEntries, credited, used: 0, remaining };
    }
    throw new Error("Unexpected API request " + path);
  });
});

afterEach(() => { cleanup(); vi.useRealTimers(); });

function renderTuition() {
  render(<MemoryRouter><TuitionPage /></MemoryRouter>);
}

async function openGenerate() {
  await screen.findByRole("button", { name: /View BILL-01234567/ });
  fireEvent.click(screen.getByRole("button", { name: "Generate bills" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Generate bills" }));
  await waitFor(() => expect((dialog.getByRole("combobox", { name: "Student" }) as HTMLInputElement).disabled).toBe(false));
  return dialog;
}

async function pick(scope: ReturnType<typeof within>, label: string, option: string | RegExp) {
  const input = scope.getByRole<HTMLInputElement>("combobox", { name: label });
  await waitFor(() => expect(input.disabled).toBe(false));
  fireEvent.click(input);
  const list = within(await screen.findByRole("listbox", { name: `${label} options` }));
  fireEvent.click(await list.findByRole("option", { name: option }));
}

async function openBill() {
  fireEvent.click(await screen.findByRole("button", { name: /View BILL-01234567/ }));
  return within(await screen.findByRole("dialog", { name: "BILL-01234567" }));
}

async function openPrepaid() {
  fireEvent.click(screen.getByRole("tab", { name: "Prepaid sessions" }));
  fireEvent.click(await screen.findByRole("button", { name: /View prepaid details for Minh An/ }));
  return within(screen.getByRole("dialog", { name: "Prepaid details" }));
}

it("sends a preview revision and signed adjustment and reloads issued bills", async () => {
  renderTuition();
  const dialog = await openGenerate();
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  fireEvent.click(await dialog.findByRole("button", { name: /Minh An.*Review details/ }));
  await dialog.findByText("Monthly tuition");
  expect(dialog.getByText("Use a negative amount for a discount or a positive amount for an additional fee.")).toBeTruthy();
  fireEvent.change(dialog.getByLabelText(/Adjustment for/), { target: { value: "-50000" } });
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Issue 1 bill" }).disabled).toBe(true);
  fireEvent.change(dialog.getByLabelText("Adjustment description"), { target: { value: "Discount" } });
  expect(dialog.getAllByText(formatMoney(750000n))).toHaveLength(2);
  fireEvent.click(dialog.getByRole("button", { name: "Issue 1 bill" }));
  await screen.findByText("1 bill issued.");
  expect(issued).toBe(true);
  expect(api).toHaveBeenCalledWith("/api/billing/bills", { method: "POST", body: {
    classId: "monthly", month: vietnamDay().slice(0, 7), revision: "server-revision",
    adjustments: [{ enrollmentId: "enrollment", amountDelta: "-50000", description: "Discount" }],
  } });
  await waitFor(() => expect(api.mock.calls.filter(([path]) => path.startsWith("/api/billing/bills?"))).toHaveLength(2));
});

it("counts reviewed students separately and updates the bill count when an adjustment leaves zero due", async () => {
  const defaultRequest = api.getMockImplementation()!;
  api.mockImplementation(async (path, init) => {
    if (path !== "/api/billing/preview") return defaultRequest(path, init);
    return { revision: "server-revision", attendancePending: false, rows: [
      { enrollmentId: enrollment.id, student, ...period, subtotal: "800000", items: [item], lessons: [] },
      { enrollmentId: "binh-enrollment", student: { id: "binh", fullName: "Binh" }, ...period, subtotal: "800000", items: [item], lessons: [] },
      { enrollmentId: "chi-enrollment", student: { id: "chi", fullName: "Chi" }, ...period, subtotal: "0", items: [], lessons: [] },
    ] };
  });
  renderTuition();
  const dialog = await openGenerate();
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  await dialog.findByRole("button", { name: "Issue 2 bills" });
  expect(dialog.getByText("Students reviewed").nextElementSibling?.textContent).toBe("3");
  expect(dialog.getByText("Bills to issue").nextElementSibling?.textContent).toBe("2");

  const binh = within(dialog.getByRole("region", { name: "Charges for Binh" }));
  expect(binh.queryByLabelText("Adjustment for Binh (VND)")).toBeNull();
  fireEvent.click(binh.getByRole("button", { name: /Binh.*Review details/ }));
  fireEvent.change(binh.getByLabelText("Adjustment for Binh (VND)"), { target: { value: "-800000" } });
  fireEvent.change(binh.getByLabelText("Adjustment description"), { target: { value: "Full discount" } });
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Issue 1 bill" }).disabled).toBe(false);
  expect(dialog.getByText("Bills to issue").nextElementSibling?.textContent).toBe("1");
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
  const loading = within(await screen.findByRole("dialog", { name: "BILL-01234567" }));
  expect(loading.queryByRole("button", { name: "Record payment" })).toBeNull();
  finishDetail();
  const paid = within(await screen.findByRole("dialog", { name: "BILL-01234567" }));
  expect(paid.getByText("Paid " + formatMoney(750000n))).toBeTruthy();
  expect(paid.queryByRole("button", { name: "Void bill" })).toBeNull();
  expect(paid.queryByRole("button", { name: "Record payment" })).toBeNull();
});

it("issues a private package bill with a custom price and without attendance or monthly dates", async () => {
  showPackageClass = true;
  renderTuition();
  const dialog = await openGenerate();
  await pick(dialog, "Class", "Private English");
  await pick(dialog, "Enrollment", /Minh An/);
  expect(api).toHaveBeenCalledWith("/api/billing/classes/package/enrollments?purpose=package", {});
  fireEvent.change(dialog.getByLabelText("Package sessions"), { target: { value: "12" } });
  fireEvent.change(dialog.getByLabelText("Package price (VND)"), { target: { value: "2500000" } });
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  fireEvent.click(await dialog.findByRole("button", { name: /Minh An.*Review details/ }));
  await dialog.findByText("Prepaid package (12 sessions)");
  expect(dialog.queryByLabelText("Billing month")).toBeNull();
  expect(dialog.queryByText("Complete attendance before issuing bills")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "Issue 1 bill" }));
  await screen.findByText("1 bill issued.");
  expect(api).toHaveBeenCalledWith("/api/billing/bills", { method: "POST", body: {
    classId: "package", enrollmentId: enrollment.id, packageSessions: 12, packageAmount: "2500000", revision: "package-revision", adjustments: [],
  } });
  expect((await openBill()).getByText("Prepaid package (12 sessions)")).toBeTruthy();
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

it("uses one search field for exact student filters and reference searches on both tabs", async () => {
  const defaultRequest = api.getMockImplementation()!;
  api.mockImplementation(async (path, init) => path === "/api/billing/options"
    ? { classes, students: [{ ...student, phone: "0901234567" }, { ...student, id: "another", phone: "0902345678" }] }
    : defaultRequest(path, init));
  renderTuition();
  await screen.findByRole("button", { name: /View BILL-01234567/ });
  const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Search" });
  expect(input.value).toBe("");
  expect(screen.queryByLabelText("Student", { selector: "select" })).toBeNull();
  const classPicker = screen.getByRole<HTMLInputElement>("combobox", { name: "Class" });
  fireEvent.change(classPicker, { target: { value: "math" } });
  expect(screen.getByRole("option", { name: "Math" })).toBeTruthy();
  expect(screen.queryByRole("option", { name: "English" })).toBeNull();
  fireEvent.keyDown(classPicker, { key: "Enter" });
  expect(classPicker.value).toBe("Math");

  const requested = (resource: string, key: string, value: string) => api.mock.calls.some(([path]) => {
    if (!path.startsWith(`/api/billing/${resource}?`)) return false;
    const params = new URLSearchParams(path.split("?")[1]);
    const otherFilter = key === "studentId" ? "search" : "studentId";
    return params.get("classId") === "monthly" && params.get(key) === value && !params.has(otherFilter);
  });

  fireEvent.change(input, { target: { value: "minh" } });
  const allStudents = screen.getByRole("option", { name: "All students" });
  expect(allStudents.getAttribute("aria-selected")).toBe("true");
  expect(allStudents.getAttribute("data-highlighted")).toBe("false");
  expect(screen.getByRole("option", { name: /Minh An.*0901234567/ }).getAttribute("data-highlighted")).toBe("true");
  expect(screen.getByRole("option", { name: /Minh An.*0902345678/ })).toBeTruthy();
  expect(requested("bills", "search", "minh")).toBe(false);
  fireEvent.click(screen.getByRole("option", { name: /Minh An.*0901234567/ }));
  await waitFor(() => expect(requested("bills", "studentId", student.id)).toBe(true));
  expect(input.value).toBe("Minh An");

  fireEvent.change(input, { target: { value: "BILL-0123" } });
  expect(screen.getByRole("option", { name: "Search for BILL-0123" })).toBeTruthy();
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(requested("bills", "search", "BILL-0123")).toBe(true));
  expect(input.value).toBe("BILL-0123");

  fireEvent.click(screen.getByRole("tab", { name: "Payment history" }));
  await waitFor(() => expect(requested("payments", "search", "BILL-0123")).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "Clear search filter" }));
  expect(screen.getByRole<HTMLInputElement>("combobox", { name: "Search" }).value).toBe("");
  await waitFor(() => {
    const last = api.mock.calls.filter(([path]) => path.startsWith("/api/billing/payments?")).at(-1)?.[0];
    expect(last).toContain("classId=monthly");
    expect(last).not.toContain("search=");
  });
  await pick(screen, "Class", "English");
  await waitFor(() => {
    const last = api.mock.calls.filter(([path]) => path.startsWith("/api/billing/payments?")).at(-1)?.[0];
    expect(last).toContain("classId=private");
  });
});

it("blocks issuing a preview with pending attendance and links to Attendance", async () => {
  renderTuition();
  const dialog = await openGenerate();
  await pick(dialog, "Class", "English");
  await waitFor(() => expect((dialog.getByRole("combobox", { name: "Student" }) as HTMLInputElement).disabled).toBe(false));
  previewFails = true;
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  await dialog.findByText("Unable to calculate tuition.");
  previewFails = false;
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  const lesson = await dialog.findByRole("link", { name: /Minh An.*11\/02\/2024 at 01:00/ });
  expect(lesson.getAttribute("href")).toContain("lessonId=lesson");
  expect(dialog.queryByText("Attendance has not been recorded")).toBeNull();
  expect(dialog.getByText("Complete attendance before issuing bills")).toBeTruthy();
  expect(dialog.getByRole("link", { name: "Open Attendance" }).getAttribute("href")).toBe("/tutor/attendance?classId=private");
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Issuance blocked" }).disabled).toBe(true);
  const row = within(dialog.getByRole("region", { name: "Charges for Minh An" }));
  expect(row.getByText("Attendance pending")).toBeTruthy();
  expect(row.queryByText(formatMoney(0n))).toBeNull();
});

it("lists students by period, explains excluded matches and requires a new selection after changing the month", async () => {
  const defaultRequest = api.getMockImplementation()!;
  const binh = { ...enrollment, id: "binh-enrollment", student: { id: "binh", fullName: "Binh" } };
  api.mockImplementation(async (path, init) => {
    if (path.startsWith("/api/billing/classes/monthly/enrollments?month=")) {
      return { items: [binh, path.endsWith("2024-02")
        ? { ...enrollment, startsOn: "2024-03-05", outsidePeriod: "BEFORE_ENROLLMENT" }
        : enrollment] };
    }
    return defaultRequest(path, init);
  });
  renderTuition();
  const dialog = await openGenerate();
  const studentPicker = dialog.getByRole<HTMLInputElement>("combobox", { name: "Student" });
  fireEvent.change(studentPicker, { target: { value: "minh" } });
  expect(dialog.getByRole("option", { name: "All students in this period (2)" })).toBeTruthy();
  fireEvent.keyDown(studentPicker, { key: "Enter" });
  expect(studentPicker.value).toBe("Minh An");
  fireEvent.click(dialog.getByLabelText("Billing month"));
  const months = within(screen.getByRole("dialog", { name: "Choose month" }));
  fireEvent.change(months.getByLabelText("Year"), { target: { value: "2024" } });
  fireEvent.click(months.getByRole("button", { name: "February 2024" }));
  await dialog.findByText("Choose a student in this period.");
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Preview charges" }).disabled).toBe(true);
  const nextPicker = dialog.getByRole("combobox", { name: "Student" });
  fireEvent.click(nextPicker);
  fireEvent.click(dialog.getByRole("option", { name: "View 1 student outside this period" }));
  expect(dialog.getByRole("option", { name: /Minh An.*Enrollment starts on 5 Mar 2024/ }).getAttribute("aria-disabled")).toBe("true");
  fireEvent.change(nextPicker, { target: { value: "minh" } });
  fireEvent.keyDown(nextPicker, { key: "Enter" });
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Preview charges" }).disabled).toBe(true);
  await pick(dialog, "Student", "All students in this period (1)");
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  await dialog.findByRole("button", { name: "Issue 1 bill" });
  expect(api).toHaveBeenCalledWith("/api/billing/preview", { method: "POST", body: { classId: "monthly", month: "2024-02" } });
});

it("distinguishes an existing monthly bill from a period with no lessons or no billable lessons", async () => {
  const defaultRequest = api.getMockImplementation()!;
  let canceledLesson = false;
  api.mockImplementation(async (path, init) => {
    if (path !== "/api/billing/preview") return defaultRequest(path, init);
    const monthly = (init?.body as { classId: string }).classId === "monthly";
    return { revision: "empty", attendancePending: false, rows: [{
      enrollmentId: enrollment.id, student, ...period, subtotal: "0", items: [],
      lessons: !monthly && canceledLesson ? [{ id: "lesson", participantId: "part", startsAt: "2024-02-02T10:00:00Z",
        attendance: "PENDING", rate: "200000", amount: "0", minutes: 60, exclusion: "CANCELLED", pending: false }] : [],
      existingMonthlyBillId: monthly ? billId : undefined,
    }] };
  });
  renderTuition();
  const dialog = await openGenerate();
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  await dialog.findByText("Already billed for February 2024.");
  expect(dialog.getByRole("button", { name: "View bill" })).toBeTruthy();
  await pick(dialog, "Class", "English");
  expect(dialog.queryByText("Already billed for February 2024.")).toBeNull();
  await waitFor(() => expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Preview charges" }).disabled).toBe(false));
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  await dialog.findByText("No lessons in this period");
  expect(dialog.queryByRole("button", { name: /Review details/ })).toBeNull();
  canceledLesson = true;
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  fireEvent.click(await dialog.findByRole("button", { name: /No billable lessons.*Review details/ }));
  expect(dialog.getByText("Lesson cancelled")).toBeTruthy();
});

it("records the opening prepaid balance for the selected enrollment", async () => {
  showPackageClass = true;
  renderTuition();
  const dialog = await openPrepaid();
  fireEvent.click(await dialog.findByRole("button", { name: "Record opening balance" }));
  fireEvent.change(dialog.getByLabelText("Sessions"), { target: { value: "3" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save entry" }));
  expect(await screen.findByText("+3")).toBeTruthy();
  expect(dialog.queryByRole("button", { name: "Record opening balance" })).toBeNull();
  expect(api).toHaveBeenCalledWith("/api/billing/enrollments/enrollment/prepaid", { method: "POST", body: {
    reason: "OPENING_BALANCE", deltaSessions: 3, description: "",
  } });
});

it("filters bills by preset ranges in Vietnam time and restores all time", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T18:00:00Z"));
  renderTuition();
  await screen.findByRole("button", { name: /View BILL-01234567/ });
  const filter = screen.getByRole<HTMLSelectElement>("combobox", { name: "Billing period" });
  expect(filter.value).toBe("all");
  for (const [value, startsOn, endsOn] of [
    ["this-month", "2027-01-01", "2027-01-31"],
    ["last-month", "2026-12-01", "2026-12-31"],
    ["last-three-months", "2026-11-01", "2027-01-31"],
    ["this-year", "2027-01-01", "2027-12-31"],
  ]) {
    fireEvent.change(filter, { target: { value } });
    await screen.findByRole("button", { name: /View BILL-01234567/ });
    expect(api.mock.calls.at(-1)?.[0]).toContain(`startsOn=${startsOn}&endsOn=${endsOn}`);
  }
  fireEvent.change(filter, { target: { value: "all" } });
  await screen.findByRole("button", { name: /View BILL-01234567/ });
  expect(filter).toHaveProperty("value", "all");
  // Returning to a fresh filter reads its cache without another API request.
  expect(api.mock.calls.some(([path]) => path.includes("view=bills") && !path.includes("startsOn="))).toBe(true);
});

it("applies a custom range from a dialog and keeps draft dates out of the filters", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-15T02:00:00Z"));
  renderTuition();
  await screen.findByRole("button", { name: /View BILL-01234567/ });
  const period = screen.getByRole<HTMLSelectElement>("combobox", { name: "Billing period" });
  fireEvent.change(period, { target: { value: "custom" } });
  const dialog = within(screen.getByRole("dialog", { name: "Custom range" }));
  expect(period.value).toBe("all");
  expect(screen.getByRole("tabpanel", { name: "Bills" }).querySelector(".tuition-custom-period")).toBeNull();
  const apply = dialog.getByRole<HTMLButtonElement>("button", { name: "Apply" });
  expect(apply.disabled).toBe(true);
  fireEvent.click(dialog.getByLabelText("Start date"));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Choose date" })).getByRole("button", { name: "01/01/2027" }));
  expect(apply.disabled).toBe(true);
  expect(api.mock.calls.some(([path]) => path.includes("startsOn="))).toBe(false);
  fireEvent.click(dialog.getByLabelText("End date"));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Choose date" })).getByRole("button", { name: "10/01/2027" }));
  expect(api.mock.calls.some(([path]) => path.includes("startsOn="))).toBe(false);
  fireEvent.click(apply);
  await screen.findByRole("button", { name: /View BILL-01234567/ });
  expect(period.value).toBe("custom");
  expect(api.mock.calls.at(-1)?.[0]).toContain("startsOn=2027-01-01&endsOn=2027-01-10");
  fireEvent.click(screen.getByRole("button", { name: "Edit dates" }));
  const editor = within(screen.getByRole("dialog", { name: "Custom range" }));
  expect(editor.getByLabelText("Start date").textContent).toBe("01/01/2027");
  fireEvent.click(editor.getByRole("button", { name: "Cancel" }));
  expect(period.value).toBe("custom");
  fireEvent.click(screen.getByRole("tab", { name: "Payment history" }));
  expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Payment date" }).value).toBe("custom");
  await waitFor(() => expect(api.mock.calls.some(([path]) => path.startsWith("/api/billing/payments?")
    && path.includes("startsOn=2027-01-01&endsOn=2027-01-10"))).toBe(true));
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
  await waitFor(() => expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Preview charges" }).disabled).toBe(false));
  fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
  await dialog.findByText("01/02/2024 \u2013 29/02/2024");
  expect(api).toHaveBeenCalledWith("/api/billing/preview", { method: "POST", body: { classId: "monthly", month: "2024-02" } });
});

it("blocks a prepaid adjustment that would make the balance negative", async () => {
  showPackageClass = true;
  renderTuition();
  const dialog = await openPrepaid();
  fireEvent.click(await dialog.findByRole("button", { name: "Adjust balance" }));
  fireEvent.change(dialog.getByLabelText("Sessions"), { target: { value: "-1" } });
  expect(dialog.getByText("The balance cannot go below zero.")).toBeTruthy();
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Save entry" }).disabled).toBe(true);
});

it("offers separate prepaid forms for positive credits and corrections with a reason", async () => {
  showPackageClass = true;
  renderTuition();
  const credits = await openPrepaid();
  fireEvent.click(await credits.findByRole("button", { name: "Add credits" }));
  expect(credits.queryByRole("combobox")).toBeNull();
  fireEvent.change(credits.getByLabelText("Sessions"), { target: { value: "-3" } });
  expect(credits.getByRole<HTMLButtonElement>("button", { name: "Save entry" }).disabled).toBe(true);
  fireEvent.change(credits.getByLabelText("Sessions"), { target: { value: "3" } });
  fireEvent.click(credits.getByRole("button", { name: "Save entry" }));
  await screen.findByText("Manual credit");
  expect(api).toHaveBeenCalledWith("/api/billing/enrollments/enrollment/prepaid", { method: "POST", body: {
    reason: "MANUAL_CREDIT", deltaSessions: 3, description: "",
  } });

  fireEvent.click(credits.getByRole("button", { name: "Adjust balance" }));
  const adjustment = credits;
  expect(adjustment.queryByRole("combobox")).toBeNull();
  fireEvent.change(adjustment.getByLabelText("Sessions"), { target: { value: "-1" } });
  expect(adjustment.getByRole<HTMLButtonElement>("button", { name: "Save entry" }).disabled).toBe(true);
  fireEvent.change(adjustment.getByLabelText("Reason for adjustment"), { target: { value: "Correct a duplicated credit" } });
  fireEvent.click(adjustment.getByRole("button", { name: "Save entry" }));
  await screen.findByText("Correct a duplicated credit");
  expect(api).toHaveBeenCalledWith("/api/billing/enrollments/enrollment/prepaid", { method: "POST", body: {
    reason: "MANUAL_ADJUSTMENT", deltaSessions: -1, description: "Correct a duplicated credit",
  } });
  const history = within(adjustment.getByRole("table", { name: "Prepaid session history" }));
  expect(within(history.getByRole("row", { name: /Manual adjustment/ })).getAllByRole("cell")[2].textContent).toBe("2");
  expect(within(history.getByRole("row", { name: /Manual credit/ })).getAllByRole("cell")[2].textContent).toBe("3");
  expect(adjustment.getByText("Net adjustments -1")).toBeTruthy();
  const overview = within(screen.getByRole("table", { name: "Prepaid enrollments" }));
  expect(await overview.findByText("Low balance")).toBeTruthy();
});

it("paginates enrollments independently, filters balances, and preserves the page on drawer dismissal", async () => {
  const defaultRequest = api.getMockImplementation()!;
  const extraClass = { ...packageClass, id: "other-class", name: "IELTS" };
  api.mockImplementation(async (path, init) => {
    if (path === "/api/billing/options") return { classes: [...classes, packageClass, extraClass], students: [student] };
    if (path === "/api/billing/classes/other-class/enrollments") {
      return { items: Array.from({ length: 11 }, (_, index) => ({
        ...enrollment, id: "other-" + index, student: index === 0 ? student : { id: "student-" + index, fullName: "Student " + index },
      })) };
    }
    if (path.startsWith("/api/billing/enrollments/other-")) return { credited: 7, used: 2, remaining: 5, entries: [] };
    return defaultRequest(path, init);
  });

  renderTuition();
  fireEvent.click(screen.getByRole("tab", { name: "Prepaid sessions" }));
  const panel = within(await screen.findByRole("tabpanel", { name: "Prepaid sessions" }));
  await panel.findByRole("table", { name: "Prepaid enrollments" });
  expect(panel.getByText("12", { selector: ".pw-stat__value" })).toBeTruthy();
  const studentPicker = panel.getByRole<HTMLInputElement>("combobox", { name: "Student" });
  fireEvent.change(studentPicker, { target: { value: "minh" } });
  expect(screen.getAllByRole("option", { name: "Minh An" })).toHaveLength(1);
  fireEvent.keyDown(studentPicker, { key: "Enter" });
  expect(panel.getAllByRole("button", { name: /View prepaid details for Minh An/ })).toHaveLength(2);
  fireEvent.change(panel.getByLabelText("Balance status"), { target: { value: "empty" } });
  expect(panel.getByRole("button", { name: /Minh An in Private English/ })).toBeTruthy();
  expect(api.mock.calls.some(([path]) => path === "/api/billing/classes/private/enrollments")).toBe(false);
  expect(panel.queryByRole("button", { name: /Minh An in IELTS/ })).toBeNull();
  await pick(panel, "Student", "All students");
  fireEvent.change(panel.getByLabelText("Balance status"), { target: { value: "" } });
  const classPicker = panel.getByRole<HTMLInputElement>("combobox", { name: "Class" });
  fireEvent.change(classPicker, { target: { value: "iel" } });
  expect(screen.getByRole("option", { name: "IELTS" })).toBeTruthy();
  expect(screen.queryByRole("option", { name: "Math" })).toBeNull();
  fireEvent.keyDown(classPicker, { key: "Enter" });
  const pager = within(panel.getByRole("navigation", { name: "Prepaid enrollment pages" }));
  fireEvent.click(pager.getByRole("button", { name: "Next page" }));
  const view = panel.getByRole("button", { name: /View prepaid details/ });
  fireEvent.click(view);
  const drawer = await screen.findByRole("dialog", { name: "Prepaid details" });
  expect(drawer.classList.contains("pw-dialog--drawer")).toBe(true);
  fireEvent.keyDown(drawer, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Prepaid details" })).toBeNull();
  expect(pager.getByRole("button", { name: "Page 2" }).getAttribute("aria-current")).toBe("page");
  expect(classPicker.value).toBe("IELTS");
});
