import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "./test-utils";
import { act } from "react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import * as feedback from "../src/services/lesson-note-service";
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
  nextLessonByClass,
  toStudentLesson,
  type StudentClassItem,
} from "../src/features/student-portal/student-portal-service";
import { toISO } from "../src/lib/date";
import { StudentBalancePage } from "../src/pages/student/balance";
import { StudentClassDetailPage } from "../src/pages/student/class-detail";
import { StudentClassesPage } from "../src/pages/student/classes";
import { StudentSchedulePage } from "../src/pages/student/schedule";

vi.mock("../src/auth/auth-context", async importOriginal => ({ ...await importOriginal<typeof import("../src/auth/auth-context")>(),
  useAuth: vi.fn(),
}));

// In-memory stand-in for the backend: same rules the server enforces on enrollment.
let classes: StudentClassItem[] = [];
vi.mock("../src/features/student-portal/student-class-api", () => ({
  fetchStudentClasses: async () => {
    if (api.classesGate) await api.classesGate;
    return classes.map((c) => ({ ...c }));
  },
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
  availability: vi.fn(),
  confirm: vi.fn(),
  cancel: vi.fn(),
  classesGate: null as Promise<void> | null,
  lessonsFail: false,
  lessonsGate: null as Promise<void> | null,
  billsGate: null as Promise<void> | null,
  bills: { items: [], summary: { total: 0, paid: 0, remaining: 0 }, prepaid: [] } as StudentBillsDto,
  requests: [] as string[],
}));
vi.mock("../src/features/student-portal/student-portal-api", () => ({
  fetchAvailability: api.availability,
  confirmBooking: api.confirm,
  cancelBooking: api.cancel,
  fetchLinkStatus: async () => ({ linked: api.linked, enrollmentCount: api.linked ? 1 : 0 }),
  fetchStudentLessons: async ({ classId }: { classId?: string; from?: string } = {}) => {
    if (api.lessonsGate) await api.lessonsGate;
    if (api.lessonsFail) throw new Error("offline");
    api.requests.push(`lessons:${classId ?? "all"}`);
    return api.lessons.filter((l) => !classId || l.classId === classId);
  },
  fetchStudentBills: async ({ classId }: { classId?: string } = {}) => {
    if (api.billsGate) await api.billsGate;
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
  api.availability.mockResolvedValue([]);
  classes = createInitialClasses();
  api.linked = true;
  api.lessons = [];
  api.lessonsFail = false;
  api.classesGate = null;
  api.lessonsGate = null;
  api.billsGate = null;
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
  it("keeps the class page controls visible while classes are loading", async () => {
    let finishClasses!: () => void;
    api.classesGate = new Promise<void>((resolve) => { finishClasses = resolve; });
    render(<MemoryRouter><StudentClassesPage /></MemoryRouter>);

    expect(screen.getByRole("heading", { name: "Classes" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "My classes" })).toBeTruthy();
    expect(screen.getByLabelText("Search classes")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Loading classes…");
    expect(document.querySelectorAll(".class-card--loading")).toHaveLength(3);

    await act(async () => { finishClasses(); });
    expect(await screen.findByText("MeomeoCamp Full-Stack")).toBeTruthy();
  });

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

  it("keeps Messages and hides Open class for enrolled Flexible Private students", async () => {
    render(<MemoryRouter><StudentClassesPage /></MemoryRouter>);
    await userEvent.setup().click(await screen.findByText("Advanced CS 1-on-1"));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("link", { name: /Messages/ }).classList.contains("pw-btn--sm")).toBe(false);
    expect(dialog.queryByRole("button", { name: "Open class" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "Enroll" })).toBeNull();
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

describe("next lesson on class cards", () => {
  it("shows the next scheduled lesson, not cancelled ones", async () => {
    api.lessons = [
      lesson({ id: "off", date: "2099-01-05", lessonStatus: "CANCELLED" }),
      lesson({ id: "next", date: "2099-01-06" }),
      lesson({ id: "later", date: "2099-01-08" }),
    ];
    render(<MemoryRouter><StudentClassesPage /></MemoryRouter>);
    expect(await screen.findByText("Next lesson: 06/01/2099 · 19:30")).toBeTruthy();
    expect(screen.getAllByText(/^Next lesson/)).toHaveLength(1);
  });

  it("still lists the classes when lessons cannot be loaded", async () => {
    api.lessonsFail = true;
    render(<MemoryRouter><StudentClassesPage /></MemoryRouter>);
    expect(await screen.findByText("MeomeoCamp Full-Stack")).toBeTruthy();
    expect(screen.queryByText(/^Next lesson/)).toBeNull();
  });

  it("skips a lesson that already started today", () => {
    const lessons = [
      lesson({ id: "started", date: "2026-12-28", start: "08:00" }),
      lesson({ id: "tonight", date: "2026-12-28", start: "19:30" }),
    ].map(toStudentLesson);
    expect(nextLessonByClass(lessons, new Date(2026, 11, 28, 9, 0)).get("cls-fullstack")?.id).toBe("tonight");
  });
});

describe("StudentSchedulePage", () => {
  it("renders the calendar and toolbar before the schedule request resolves", async () => {
    let finishLessons!: () => void;
    api.lessonsGate = new Promise<void>((resolve) => { finishLessons = resolve; });
    render(<MemoryRouter><StudentSchedulePage /></MemoryRouter>);

    expect(screen.getByRole("heading", { name: "Schedule" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Week" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Week schedule" })).toBeTruthy();
    expect(screen.getByText(/Loading schedule/)).toBeTruthy();
    expect(document.querySelectorAll(".pw-week__session--loading").length).toBeGreaterThan(0);
    expect(document.querySelectorAll(".lesson-agenda-loading__row")).toHaveLength(3);

    await userEvent.setup().click(screen.getByRole("radio", { name: "Month" }));
    expect(document.querySelectorAll(".pw-month__loading-chip").length).toBeGreaterThan(0);

    await act(async () => { finishLessons(); });
    expect(await screen.findByText("No sessions scheduled")).toBeTruthy();
  });

  it("shows times for one available date and clears the selection when changing dates", async () => {
    const user = userEvent.setup();
    api.availability.mockResolvedValue([{
      classId: "private", className: "Piano", tutorName: "An", policy: "HOURLY",
      slots: Array.from({ length: 6 }, (_, i) => ({
        id: "s" + i, date: "2030-01-0" + (i + 1), time: i ? "15:00" : "10:00",
        end: "16:00", minutes: 60, rate: 120000, revision: "v1",
      })),
    }]);
    render(<MemoryRouter><StudentSchedulePage /></MemoryRouter>);
    await user.click(await screen.findByRole("button", { name: "Book slot" }));
    expect(screen.queryByRole("radio", { name: /15:00/ })).toBeNull();
    await user.click(screen.getByRole("radio", { name: /10:00/ }));
    expect(screen.getByText("Free cancellation until 1 Jan, 08:00")).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Confirm booking" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: /2 January 2030/ }));
    expect(confirm.disabled).toBe(true);
    expect(screen.getAllByRole("radio", { name: /15:00/ })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Next dates" }));
    expect(screen.getByRole("button", { name: /6 January 2030/ }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Previous dates" }));
    expect(screen.getByRole("radio", { name: /10:00/ })).toBeTruthy();
  });

  it("reviews a real slot, confirms it, then cancels the saved lesson", async () => {
    const user = userEvent.setup();
    api.availability.mockResolvedValue([{
      classId: "private", className: "Piano", tutorName: "An", policy: "HOURLY",
      slots: [{ id: "slot", date: today, time: "10:00", end: "11:30", minutes: 90, rate: 120000, revision: "v1" }],
    }]);
    api.confirm.mockImplementationOnce(async () => {
      api.lessons = [lesson({ classId: "private", classType: "FLEXIBLE_PRIVATE", className: "Piano", start: "10:00", end: "11:30",
        cancelBy: new Date(Date.now() + 3600000).toISOString() })];
      return { id: "les-1" };
    });
    render(<MemoryRouter><StudentSchedulePage /></MemoryRouter>);
    await user.click(await screen.findByRole("button", { name: "Book slot" }));
    await user.click(screen.getByRole("radio", { name: /10:00/ }));
    expect(screen.queryByText(/90 min|120.000 ₫|Booking policy/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(api.confirm).toHaveBeenCalledWith("private", "slot", "v1");
    expect(await screen.findByText("Booking confirmed")).toBeTruthy();
    await user.click(await within(screen.getByRole("group", { name: "Week schedule" })).findByRole("button", { name: /Piano/ }));
    expect(screen.queryByRole("button", { name: "Open class" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    expect(api.cancel).toHaveBeenCalledWith("les-1");
    expect(await screen.findByText("Booking cancelled")).toBeTruthy();
    expect(screen.queryByText("Booking confirmed")).toBeNull();
    await waitFor(() => expect(screen.queryByText("Booking cancelled")).toBeNull(), { timeout: 4000 });
  }, 10000);

  it("navigates year to month to week and searches the student agenda by tutor", async () => {
    const year = new Date().getFullYear();
    api.lessons = [lesson({ date: year + "-01-15", tutorName: "Mai Tran" }),
      lesson({ id: "les-2", date: year + "-01-16", tutorName: "Lan Pham", lessonStatus: "CANCELLED" })];
    const user = userEvent.setup();
    render(<MemoryRouter><StudentSchedulePage /></MemoryRouter>);
    await user.click(await screen.findByRole("radio", { name: "Year" }));
    const january = screen.getByRole("group", { name: "January " + year });
    await user.click(within(january).getByRole("button", { name: "15/01/" + year }));
    const agenda = within(screen.getByRole("table", { name: "Lesson agenda" }));
    expect(agenda.getByText("Lan Pham")).toBeTruthy();
    await user.type(screen.getByRole("searchbox", { name: "Search lessons" }), "Mai Tran");
    expect(agenda.getByText("Mai Tran")).toBeTruthy();
    expect(agenda.queryByText("Lan Pham")).toBeNull();
    await user.click(screen.getByRole("button", { name: "15/01/" + year + ", 1 sessions" }));
    expect(screen.getByRole("group", { name: "Week schedule" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Schedule lessons" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Manage / })).toBeNull();
  });

  it("shows saved lessons with attendance and hides booking without an eligible enrollment", async () => {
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
    expect(screen.getByRole("table", { name: "Lesson agenda" })).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Lesson agenda" })).getByText("Cancelled")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /View .* at 19:30/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Great work")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Open class" })).toBeTruthy();
  });

  it("shows one read-only feedback panel for a saved lesson with a portal note", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    api.lessons = [lesson({ id, attendance: "PRESENT", lessonStatus: "COMPLETED", tutorNote: "Earlier feedback" })];
    const read = vi.spyOn(feedback, "getStudentFeedback").mockResolvedValue({
      id, tutorNote: "Latest feedback", noteUpdatedAt: null, className: "Math", tutorName: "Lan",
      topic: null, startsAt: "2026-07-01T10:00:00Z", endsAt: "2026-07-01T11:00:00Z",
    });
    try {
      render(<MemoryRouter><StudentSchedulePage /></MemoryRouter>);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: /19:30.*Present/ }));
      const dialog = within(screen.getByRole("dialog"));
      expect(await dialog.findByText("Latest feedback")).toBeTruthy();
      expect(dialog.queryByText("Earlier feedback")).toBeNull();
      expect(dialog.queryByRole("textbox")).toBeNull();
      expect(read.mock.calls[0][0]).toBe(id);
    } finally {
      read.mockRestore();
    }
  });

  it("shows no-show as its own status in the week, month and lesson details", async () => {
    api.lessons = [lesson({ attendance: "NO_SHOW", lessonStatus: "COMPLETED" })];
    render(
      <MemoryRouter>
        <StudentSchedulePage />
      </MemoryRouter>,
    );

    const user = userEvent.setup();
    expect(await screen.findByRole("button", { name: /19:30.*No-show/ })).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Month" }));
    await user.click(screen.getByRole("button", { name: /View .* at 19:30/ }));
    const dialog = screen.getByRole("dialog");
    // Once as the status badge, once as the attendance value.
    expect(within(dialog).getAllByText("No-show")).toHaveLength(2);
    expect(within(dialog).queryByText("Absent")).toBeNull();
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
    await waitFor(() => expect(grid.querySelector(".pw-week__hour")?.textContent).toBe("06:00"));
    const hours = Array.from(grid.querySelectorAll(".pw-week__hour"), label => label.textContent);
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
    const hours = Array.from(grid.querySelectorAll(".pw-week__hour"), label => label.textContent);
    expect(hours[0]).toBe("08:00");
    expect(hours.at(-1)).toBe("21:00");
  });

  it("keeps the calendar and says so when there are no lessons", async () => {
    render(
      <MemoryRouter>
        <StudentSchedulePage />
      </MemoryRouter>,
    );
    expect(await screen.findByText("No sessions scheduled")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Week schedule" })).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("radio", { name: "Month" }));
    expect(screen.getByText("No lessons scheduled for this period.")).toBeTruthy();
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

  it("keeps the class header and section tabs visible while the class loads", async () => {
    let finishClasses!: () => void;
    api.classesGate = new Promise<void>((resolve) => { finishClasses = resolve; });
    renderClass("cls-fullstack");

    expect(screen.getByRole("heading", { name: "Class", level: 1 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "All classes" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Schedule" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Loading class…");

    await act(async () => { finishClasses(); });
    expect(await screen.findByRole("heading", { name: "MeomeoCamp Full-Stack", level: 1 })).toBeTruthy();
  });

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

  it("lists and counts no-show separately from absent", async () => {
    api.lessons = [
      lesson({ id: "a", date: "2026-11-03", attendance: "ABSENT", lessonStatus: "COMPLETED", topic: "Excused" }),
      lesson({ id: "b", date: "2026-11-05", attendance: "NO_SHOW", lessonStatus: "COMPLETED", topic: "Missed one" }),
      lesson({ id: "c", date: "2026-11-07", attendance: "NO_SHOW", lessonStatus: "COMPLETED", topic: "Missed two" }),
    ];
    renderClass("cls-fullstack");

    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: /Attendance/ }));
    const table = screen.getByRole("table", { name: "Attendance history" });
    expect(within(within(table).getByRole("row", { name: /Excused/ })).getByText("Absent")).toBeTruthy();
    expect(within(within(table).getByRole("row", { name: /Missed one/ })).getByText("No-show")).toBeTruthy();
    const card = (label: string) =>
      screen.getAllByText(label).map((el) => el.closest(".pw-stat")).find((el) => el)?.querySelector(".pw-stat__value")?.textContent;
    expect(card("Absent")).toBe("1");
    expect(card("No-show")).toBe("2");
  });

  it("does not open a class the student is not enrolled in", async () => {
    renderClass("cls-ielts-open");
    expect(await screen.findByText("Class not found")).toBeTruthy();
    expect(api.requests).toEqual([]);
  });
});

describe("Header", () => {
  it("does not display route breadcrumbs", () => {
    render(<MemoryRouter initialEntries={["/student/classes/cls-fullstack"]}><Header /></MemoryRouter>);
    expect(document.querySelector(".layout-header__title")).toBeNull();
    expect(screen.queryByText(/Student \/ Classes/)).toBeNull();
  });
});

describe("StudentBalancePage", () => {
  it("keeps tuition summaries and payment history visible while bills load", async () => {
    let finishBills!: () => void;
    api.billsGate = new Promise<void>((resolve) => { finishBills = resolve; });
    render(<MemoryRouter><StudentBalancePage /></MemoryRouter>);

    expect(screen.getByRole("heading", { name: "My Tuition" })).toBeTruthy();
    expect(screen.getByText("Remaining").closest(".pw-stat")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Payment history" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Loading tuition…");

    await act(async () => { finishBills(); });
    expect(await screen.findByText("No tuition bills yet")).toBeTruthy();
  });

  it("does not highlight Remaining once everything is paid", async () => {
    api.bills = { items: [BILL], summary: { total: 3000000, paid: 3000000, remaining: 0 }, prepaid: [] };
    render(<MemoryRouter><StudentBalancePage /></MemoryRouter>);
    expect((await screen.findByText("All settled")).closest(".pw-card--accent")).toBeNull();
    expect(screen.queryByText(/Pay your tutor/)).toBeNull();
  });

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
    expect(await screen.findByText("4 left")).toBeTruthy();
    expect(screen.getByText("Unpaid")).toBeTruthy();
    expect(screen.getByText("1 unpaid bill · Pay your tutor directly").closest(".pw-card--accent")).toBeTruthy();
    // Only the unpaid bill explains how to pay.
    expect(screen.getAllByText(/Pay your tutor directly by bank/)).toHaveLength(1);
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

  it("offers a class that only has prepaid sessions in the class filter", async () => {
    api.bills = {
      items: [BILL],
      summary: { total: 3000000, paid: 3000000, remaining: 0 },
      prepaid: [{ classId: "cls-adv-cs", className: "Advanced CS 1-on-1", sessionsLeft: 4 }],
    };
    render(
      <MemoryRouter>
        <StudentBalancePage />
      </MemoryRouter>,
    );

    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText("Filter by class"), "Advanced CS 1-on-1");
    expect(await screen.findByText("4 left")).toBeTruthy();
    expect(screen.getByText(/^No tuition bills yet\./)).toBeTruthy();
    expect(screen.queryByText("All settled")).toBeNull();
    expect(screen.queryByText("Course fee")).toBeNull();
  });

  it("keeps bill amounts in view on a phone by moving date, quantity and price under the item", async () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }) as never;
    api.bills = { items: [BILL], summary: { total: 3000000, paid: 3000000, remaining: 0 }, prepaid: [] };
    render(
      <MemoryRouter>
        <StudentBalancePage />
      </MemoryRouter>,
    );

    const table = await screen.findByRole("table", { name: "Charges for MeomeoCamp Full-Stack" });
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Item", "Amount"]);
    expect(within(table).getByRole("cell", { name: /Course fee.*01\/12\/2026 · 1 × 3\.500\.000/ })).toBeTruthy();
    expect(within(table).getByRole("row", { name: /^Early-bird discount -500\.000/ })).toBeTruthy();
    expect(within(table).getByRole("row", { name: /^Total 3\.000\.000/ })).toBeTruthy();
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
    expect(lessonDisplayStatus({ lessonStatus: "COMPLETED", attendance: "ABSENT", makeUpFor: null })).toBe("absent");
    expect(lessonDisplayStatus({ lessonStatus: "COMPLETED", attendance: "NO_SHOW", makeUpFor: null })).toBe("no-show");
    expect(lessonDisplayStatus({ lessonStatus: "SCHEDULED", attendance: "PENDING", makeUpFor: "2026-12-01" })).toBe("makeup");
    expect(lessonDisplayStatus({ lessonStatus: "COMPLETED", attendance: "PENDING", makeUpFor: null })).toBe("completed");
    expect(lessonDisplayStatus({ lessonStatus: "SCHEDULED", attendance: "PENDING", makeUpFor: null })).toBe("scheduled");
  });
});
