import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { useAuth } from "../src/auth/auth-context";
import { Header } from "../src/components/layout/header";
import { LinkPrompt } from "../src/features/student-portal/link-prompt";
import type {
  StudentBillDto,
  StudentBillsDto,
  StudentLessonDto,
} from "../src/features/student-portal/student-portal-api";
import {
  createInitialClasses,
  lessonDisplayStatus,
  resetStudentPortalMockStore,
  type StudentClassItem,
} from "../src/features/student-portal/student-portal-service";
import { toISO } from "../src/lib/date";
import { StudentBalancePage } from "../src/pages/student/balance";
import { StudentClassDetailPage } from "../src/pages/student/class-detail";
import { StudentClassesPage } from "../src/pages/student/classes";
import { StudentSchedulePage } from "../src/pages/student/schedule";

vi.mock("../src/auth/auth-context", () => ({
  useAuth: vi.fn(),
}));

// In-memory stand-in for the backend: same rules the server enforces on enrollment.
let classes: StudentClassItem[] = [];
vi.mock("../src/features/student-portal/student-class-api", () => ({
  fetchStudentClasses: async () => classes.map((c) => ({ ...c })),
  fetchClassByCode: async (code: string) =>
    classes.find((c) => c.publicCode?.toUpperCase() === code.trim().toUpperCase()) ?? null,
  postEnrollment: async (classId: string) => {
    const target = classes.find((c) => c.id === classId);
    if (!target) throw new Error("Class not found.");
    if (target.enrollment) throw new Error("You are already enrolled in this class.");
    if (!target.selfEnrollmentEnabled) throw new Error("Self-enrollment is not open for this class.");
    if (target.capacity != null && target.enrollmentCount >= target.capacity) {
      throw new Error("This class is full and cannot accept new enrollments.");
    }
    const updated = {
      ...target,
      enrollmentCount: target.enrollmentCount + 1,
      enrollment: { id: "enr-new", startsOn: "2026-12-19", endsOn: null },
    };
    classes = classes.map((c) => (c.id === classId ? updated : c));
    return { ...updated };
  },
}));

// Stand-in for the student portal routes, already limited to this student's own records.
const today = toISO(new Date());
const api = vi.hoisted(() => ({
  linked: true,
  lessons: [] as StudentLessonDto[],
  bills: { items: [], summary: { total: 0, paid: 0, remaining: 0 }, prepaid: [] } as StudentBillsDto,
  requests: [] as string[],
}));
vi.mock("../src/features/student-portal/student-portal-api", () => ({
  fetchLinkStatus: async () => ({ linked: api.linked, enrollmentCount: api.linked ? 1 : 0 }),
  fetchStudentLessons: async ({ classId }: { classId?: string } = {}) => {
    api.requests.push(`lessons:${classId ?? "all"}`);
    return api.lessons.filter((l) => !classId || l.classId === classId);
  },
  fetchStudentBills: async ({ classId }: { classId?: string } = {}) => {
    api.requests.push(`bills:${classId ?? "all"}`);
    const items = api.bills.items.filter((b) => !classId || b.classId === classId);
    return { ...api.bills, items };
  },
}));

function lesson(overrides: Partial<StudentLessonDto>): StudentLessonDto {
  return {
    id: "les-1", participantId: "par-1", classId: "cls-fullstack", className: "MeomeoCamp Full-Stack",
    tutorName: "Giang Nguyễn", date: today, start: "19:30", end: "21:00", lessonStatus: "SCHEDULED",
    attendance: "PENDING", makeUpFor: null, topic: null, cancellationReason: null, tutorNote: null,
    ...overrides,
  };
}

const BILL: StudentBillDto = {
  id: "bill-1", classId: "cls-fullstack", className: "MeomeoCamp Full-Stack",
  periodStartsOn: "2026-12-01", periodEndsOn: "2026-12-31", issuedAt: "2026-12-01T02:00:00Z", note: null,
  items: [{ id: "it-1", type: "COURSE", description: "Course fee", date: "2026-12-01", quantity: 1, unitAmount: 3500000, amount: 3500000 }],
  adjustments: [{ id: "adj-1", description: "Early-bird discount", amount: -500000 }],
  payment: { amount: 3000000, paidAt: "2026-12-05T03:00:00Z", method: "BANK_TRANSFER" },
  total: 3000000, paid: 3000000, remaining: 0, status: "PAID",
};

beforeEach(() => {
  resetStudentPortalMockStore();
  classes = createInitialClasses();
  api.linked = true;
  api.lessons = [];
  api.bills = { items: [], summary: { total: 0, paid: 0, remaining: 0 }, prepaid: [] };
  api.requests = [];
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as never;
  vi.mocked(useAuth).mockReturnValue({
    profile: { id: "stu-1", fullName: "Minh Anh", role: "STUDENT" },
    session: null,
    loading: false,
    error: "",
    initialized: true,
    needsOnboarding: false,
    recovering: false,
    callbackFailure: "",
    retry: vi.fn(),
    signOut: vi.fn(),
  });
});

afterEach(cleanup);

describe("StudentClassesPage", () => {
  it("lists enrolled classes with cover, tutor name, and supports accent-insensitive search", async () => {
    render(
      <MemoryRouter>
        <StudentClassesPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("MeomeoCamp Full-Stack")).toBeTruthy();
    expect(screen.getByText("Advanced CS 1-on-1")).toBeTruthy();
    expect(screen.getAllByText("Giang Nguyễn").length).toBeGreaterThan(0);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Search classes"), "giang nguyen");
    expect(screen.getByText("MeomeoCamp Full-Stack")).toBeTruthy();

    await user.clear(screen.getByLabelText("Search classes"));
    await user.type(screen.getByLabelText("Search classes"), "nonexistent");
    expect(screen.getByText(/No classes match/)).toBeTruthy();
  });

  it("allows enrolling in an open class and disables enroll on a full class", async () => {
    render(
      <MemoryRouter>
        <StudentClassesPage />
      </MemoryRouter>,
    );

    await screen.findByText("MeomeoCamp Full-Stack");
    const user = userEvent.setup();

    await user.click(screen.getByRole("tab", { name: /Open classes/ }));
    expect(screen.getByText("IELTS Speaking Group A")).toBeTruthy();
    expect(screen.getByText("Design Systems Workshop")).toBeTruthy();

    // Full class cannot be enrolled
    await user.click(screen.getByText("Design Systems Workshop"));
    expect(screen.getByText("This class is full")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Class full" })).toHaveProperty("disabled", true);
    await user.click(screen.getAllByRole("button", { name: "Close" })[0]);

    // Open class with space can be enrolled
    await user.click(screen.getByText("IELTS Speaking Group A"));
    await user.click(screen.getByRole("button", { name: "Enroll" }));

    await waitFor(() => {
      expect(screen.getByText("Enrolled in IELTS Speaking Group A")).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "Open class" })).toBeTruthy();
  });

  it("finds a class using Join by code dialog", async () => {
    render(
      <MemoryRouter>
        <StudentClassesPage />
      </MemoryRouter>,
    );

    await screen.findByText("MeomeoCamp Full-Stack");
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Join by code" }));
    await user.type(screen.getByLabelText("Class code *"), "ielts-2026");
    await user.click(screen.getByRole("button", { name: "Find class" }));

    expect(await screen.findByRole("heading", { name: "IELTS Speaking Group A" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Enroll" })).toBeTruthy();
  });

  it("adds a class joined by code to My classes even when it was not listed before", async () => {
    const all = classes;
    classes = [];
    render(
      <MemoryRouter>
        <StudentClassesPage />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    await screen.findByText("No classes yet");
    classes = all;

    await user.click(screen.getAllByRole("button", { name: "Join by code" })[0]);
    await user.type(screen.getByLabelText("Class code *"), "IELTS-2026");
    await user.click(screen.getByRole("button", { name: "Find class" }));
    await user.click(await screen.findByRole("button", { name: "Enroll" }));

    await waitFor(() => expect(screen.getByRole("tab", { name: /My classes/ }).textContent).toContain("1"));
  });
});

describe("StudentSchedulePage", () => {
  it("shows saved lessons with attendance and hides booking until its API exists", async () => {
    api.lessons = [
      lesson({ id: "les-1", topic: "Prisma ORM", attendance: "PRESENT", lessonStatus: "COMPLETED", tutorNote: "Great work" }),
      lesson({ id: "les-2", start: "08:00", end: "09:00", lessonStatus: "CANCELLED", cancellationReason: "Tutor ill" }),
    ];
    render(
      <MemoryRouter>
        <StudentSchedulePage />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("group", { name: "Week schedule" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Book slot" })).toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: "Month" }));
    expect(screen.getByText(/Sessions on/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /08:00 – 09:00, Cancelled/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /19:30 – 21:00, Present/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Great work")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Open class" })).toBeTruthy();
  });

  it("grows the week grid to fit lessons before 8:00 and after 22:00", async () => {
    api.lessons = [
      lesson({ id: "early", start: "06:30", end: "07:30" }),
      lesson({ id: "late", start: "21:00", end: "22:30" }),
    ];
    render(
      <MemoryRouter>
        <StudentSchedulePage />
      </MemoryRouter>,
    );

    const grid = await screen.findByRole("group", { name: "Week schedule" });
    const hours = within(grid).getAllByText(/^\d{2}:00$/).map((label) => label.textContent);
    expect(hours[0]).toBe("06:00");
    expect(hours.at(-1)).toBe("22:00");
  });

  it("keeps the usual 8:00-22:00 grid when only another week has an early lesson", async () => {
    api.lessons = [lesson({ id: "now" }), lesson({ id: "far", date: "2099-01-06", start: "06:30", end: "07:30" })];
    render(
      <MemoryRouter>
        <StudentSchedulePage />
      </MemoryRouter>,
    );

    const grid = await screen.findByRole("group", { name: "Week schedule" });
    const hours = within(grid).getAllByText(/^\d{2}:00$/).map((label) => label.textContent);
    expect(hours[0]).toBe("08:00");
    expect(hours.at(-1)).toBe("21:00");
  });

  it("says so when there are no lessons", async () => {
    render(
      <MemoryRouter>
        <StudentSchedulePage />
      </MemoryRouter>,
    );
    expect(await screen.findByText("No sessions scheduled")).toBeTruthy();
  });
});

describe("StudentClassDetailPage", () => {
  function renderClass(id: string) {
    render(
      <MemoryRouter initialEntries={[`/student/classes/${id}`]}>
        <Routes>
          <Route path="/student/classes/:classId" element={<StudentClassDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("shows the class schedule, attendance history and itemized tuition", async () => {
    api.lessons = [
      lesson({ id: "old-1", date: "2026-11-03", attendance: "PRESENT", lessonStatus: "COMPLETED", topic: "Intro" }),
      lesson({ id: "old-2", date: "2026-11-05", attendance: "ABSENT", lessonStatus: "COMPLETED", tutorNote: "Was sick" }),
      lesson({ id: "next-1", date: "2099-01-06", topic: "Deploying" }),
      lesson({ id: "next-2", date: "2099-01-08", lessonStatus: "CANCELLED", cancellationReason: "Holiday" }),
      lesson({ id: "other", classId: "cls-adv-cs", className: "Advanced CS 1-on-1", date: "2099-01-07" }),
    ];
    api.bills = { items: [BILL], summary: { total: 3000000, paid: 3000000, remaining: 0 }, prepaid: [] };
    renderClass("cls-fullstack");

    expect(await screen.findByRole("heading", { name: "MeomeoCamp Full-Stack", level: 1 })).toBeTruthy();
    expect(api.requests).toEqual(["lessons:cls-fullstack", "bills:cls-fullstack"]);

    // Schedule: upcoming lessons of this class only, cancelled ones included.
    expect(screen.getByText("Deploying")).toBeTruthy();
    expect(screen.getByText("Cancelled: Holiday")).toBeTruthy();
    expect(screen.queryByText("Advanced CS 1-on-1")).toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: /Attendance/ }));
    expect(screen.getByText("Intro")).toBeTruthy();
    expect(screen.getByText("Was sick")).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: /Tuition/ }));
    expect(screen.getByText("Course fee")).toBeTruthy();
    expect(screen.getByText("Early-bird discount")).toBeTruthy();
    const bill = screen.getByRole("region", { name: /^Bill for MeomeoCamp Full-Stack/ });
    expect(within(bill).getByRole("row", { name: /^Total .*3\.000\.000/ })).toBeTruthy();
    expect(within(bill).getByRole("row", { name: /^Remaining 0/ })).toBeTruthy();
    expect(within(bill).queryByText("Unpaid")).toBeNull();
  });

  it("does not open a class the student is not enrolled in", async () => {
    renderClass("cls-ielts-open");
    expect(await screen.findByText("Class not found")).toBeTruthy();
    expect(api.requests).toEqual([]);
  });
});

describe("Header breadcrumb", () => {
  it("leaves the class id out of the class page path", () => {
    render(
      <MemoryRouter initialEntries={["/student/classes/6f1c2a90-3b7d-4e21-9a54-0c8d7e6f5a4b"]}>
        <Header />
      </MemoryRouter>,
    );
    expect(screen.getByText("Student / Classes")).toBeTruthy();
  });
});

describe("StudentBalancePage", () => {
  it("lists bills with paid and remaining amounts and the payment history", async () => {
    api.bills = {
      items: [BILL, { ...BILL, id: "bill-2", classId: "cls-adv-cs", className: "Advanced CS 1-on-1", items: [{ id: "it-2", type: "SESSION", description: "1-on-1 lesson (80 min)", date: "2026-12-06", quantity: 1.3333333333333333, unitAmount: 300000, amount: 400000 }], adjustments: [], payment: null, total: 400000, paid: 0, remaining: 400000, status: "UNPAID" }],
      summary: { total: 3400000, paid: 3000000, remaining: 400000 },
      prepaid: [{ classId: "cls-adv-cs", className: "Advanced CS 1-on-1", sessionsLeft: 4 }],
    };
    render(
      <MemoryRouter>
        <StudentBalancePage />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { name: "Payment history" })).toBeTruthy();
    expect(screen.getByText("4 left")).toBeTruthy();
    expect(screen.getByText("Unpaid")).toBeTruthy();
    const history = screen.getByRole("table", { name: "Payment history" });
    expect(within(history).getByText("Paid")).toBeTruthy();

    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Filter by class"), "cls-adv-cs");
    expect(screen.queryByText("Course fee")).toBeNull();
    expect(screen.getByText("1-on-1 lesson (80 min)")).toBeTruthy();
    // Hourly quantities are repeating decimals; only two places are shown.
    expect(screen.getByRole("cell", { name: "1,33" })).toBeTruthy();
    expect(screen.getByText("No payments recorded yet.")).toBeTruthy();
  });

  it("shows an empty state before any bill is issued", async () => {
    render(
      <MemoryRouter>
        <StudentBalancePage />
      </MemoryRouter>,
    );
    expect(await screen.findByText("No tuition bills yet")).toBeTruthy();
  });
});

describe("LinkPrompt", () => {
  it("asks an unlinked student to get an invitation from their tutor", async () => {
    api.linked = false;
    render(
      <MemoryRouter>
        <LinkPrompt />
      </MemoryRouter>,
    );
    expect(await screen.findByText("Your account is not linked to a tutor yet")).toBeTruthy();
  });

  it("stays hidden for a linked student", async () => {
    render(
      <MemoryRouter>
        <LinkPrompt />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.queryByText("Your account is not linked to a tutor yet")).toBeNull());
  });
});

describe("lessonDisplayStatus", () => {
  it("prefers cancellation, then attendance, then make-up", () => {
    expect(lessonDisplayStatus({ lessonStatus: "CANCELLED", attendance: "PRESENT", makeUpFor: null })).toBe("cancelled");
    expect(lessonDisplayStatus({ lessonStatus: "COMPLETED", attendance: "NO_SHOW", makeUpFor: null })).toBe("absent");
    expect(lessonDisplayStatus({ lessonStatus: "SCHEDULED", attendance: "PENDING", makeUpFor: "2026-12-01" })).toBe("makeup");
    expect(lessonDisplayStatus({ lessonStatus: "COMPLETED", attendance: "PENDING", makeUpFor: null })).toBe("completed");
    expect(lessonDisplayStatus({ lessonStatus: "SCHEDULED", attendance: "PENDING", makeUpFor: null })).toBe("scheduled");
  });
});
