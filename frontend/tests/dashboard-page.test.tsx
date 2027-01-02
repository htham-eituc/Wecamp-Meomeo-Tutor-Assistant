import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import * as service from "../src/features/dashboard/dashboard-service";
import type { DashboardLesson } from "../src/features/dashboard/types";
import { mockLessons } from "../src/features/dashboard/fixtures";
import { canTakeAttendance, lessonPhase, splitLessons } from "../src/features/dashboard/logic";
import { DashboardPage } from "../src/pages/tutor/dashboard";

vi.mock("../src/features/dashboard/dashboard-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/dashboard/dashboard-service")>();
  return {
    ...actual,
    getDashboardLessons: vi.fn(actual.getDashboardLessons),
    getRevenueTrend: vi.fn(actual.getRevenueTrend),
    getPaymentStatus: vi.fn(actual.getPaymentStatus),
  };
});

// The page reads the dashboard API. The fixtures stand in for it so the page can be tested without a backend.
vi.mock("../src/services/authed", async () => {
  const fixtures = await import("../src/features/dashboard/fixtures");
  return {
    authedRequest: vi.fn(async (path: string) => {
      const now = new Date();
      if (path === "/api/dashboard/stats") return fixtures.MOCK_STATS;
      if (path === "/api/dashboard/lessons") return fixtures.mockLessons(now);
      if (path === "/api/dashboard/unpaid-bills") return fixtures.mockUnpaidBills(now);
      if (path === "/api/dashboard/trends") return fixtures.mockTrends(now);
      throw new Error("Unexpected request " + path);
    }),
  };
});

const real = await vi.importActual<typeof import("../src/features/dashboard/dashboard-service")>("../src/features/dashboard/dashboard-service");

beforeEach(() => {
  vi.mocked(service.getDashboardLessons).mockImplementation(real.getDashboardLessons);
  vi.mocked(service.getRevenueTrend).mockImplementation(real.getRevenueTrend);
  vi.mocked(service.getPaymentStatus).mockImplementation(real.getPaymentStatus);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderPage() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

it("puts the lessons and unpaid bills above Trends, each part in its own box", async () => {
  renderPage();
  expect(screen.getByRole("heading", { name: "Dashboard" })).toBeTruthy();
  expect(screen.queryByText("Today's lessons, unpaid tuition and key figures.")).toBeNull();
  const trends = await screen.findByRole("heading", { name: "Trends" });
  const lessons = screen.getByRole("heading", { name: "Today's lessons" });
  const unpaid = screen.getByRole("heading", { name: "Unpaid bills" });
  expect(lessons.compareDocumentPosition(trends) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(unpaid.compareDocumentPosition(trends) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(lessons.closest(".pw-card")).not.toBeNull();
  expect(unpaid.closest(".pw-card")).not.toBeNull();
  expect(lessons.closest(".pw-card")).not.toBe(unpaid.closest(".pw-card"));
  expect((await screen.findByRole("heading", { name: "Billed revenue" })).closest(".pw-card")).not.toBeNull();
  expect(screen.getByRole("heading", { name: "Payment status this month" }).closest(".pw-card")).not.toBeNull();
});

it("gives the lessons and bills boxes their shortcuts", async () => {
  renderPage();
  await screen.findByRole("heading", { name: "Trends" });
  expect(screen.getByRole("link", { name: "View calendar" }).getAttribute("href")).toBe("/tutor/calendar");
  expect((await screen.findByRole("link", { name: "View all 5 bills" })).getAttribute("href")).toBe("/tutor/tuition?status=unpaid");
  expect(screen.getByText("Showing 3 of 5")).toBeTruthy();
  const tuitionLinks = await screen.findAllByRole("link", { name: "View tuition" });
  expect(tuitionLinks.map((link) => link.getAttribute("href"))).toEqual(["/tutor/tuition", "/tutor/tuition"]);
});

it("one failing chart shows its own error with Retry and the others keep working", async () => {
  vi.mocked(service.getRevenueTrend).mockRejectedValueOnce(new Error("boom"));
  renderPage();
  expect(await screen.findByText("Could not load billed revenue")).toBeTruthy();
  expect(await screen.findByRole("img", { name: /Payment status this month/ })).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "Unpaid bills" })).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("img", { name: /Billed revenue rose from/ })).toBeTruthy();
  expect(screen.queryByText("Could not load billed revenue")).toBeNull();
});

it("shows the loading status per chart, then 'Not enough data yet' for an empty chart", async () => {
  vi.mocked(service.getPaymentStatus).mockResolvedValueOnce({ paid: 0, unpaid: 0, overdue: 0 });
  renderPage();
  expect(screen.getAllByRole("status").some((node) => node.textContent?.includes("Loading billed revenue"))).toBe(true);
  expect(screen.getAllByRole("status").some((node) => node.textContent?.includes("Loading payment status"))).toBe(true);
  const card = (await screen.findByRole("heading", { name: "Payment status this month" })).closest(".pw-card") as HTMLElement;
  expect(await within(card).findByText("Not enough data yet")).toBeTruthy();
  expect(await screen.findByRole("img", { name: /Billed revenue/ })).toBeTruthy();
});

// Wednesday 23 December 2026, 08:30. Only the clock functions are faked, so the mock service still resolves.
const TODAY = "2026-12-23";
function lessonAt(id: string, className: string, startTime: string, endTime: string, extra: Partial<DashboardLesson> = {}): DashboardLesson {
  return { id, classId: "class-" + id, date: TODAY, startTime, endTime, className, studentCount: 2, status: "scheduled", ...extra };
}
function freezeClock(h: number, m: number) {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date(2026, 11, 23, h, m));
}
const attendanceButton = (className: string) => screen.queryByRole("link", { name: new RegExp("Take attendance for " + className) });
const continueButton = (className: string) => screen.queryByRole("link", { name: new RegExp("Continue attendance for " + className) });

it("an upcoming lesson has the Upcoming badge and no Take attendance button", async () => {
  freezeClock(8, 30);
  vi.mocked(service.getDashboardLessons).mockResolvedValue([lessonAt("a", "Later class", "09:00", "10:00")]);
  renderPage();
  const row = (await screen.findByText("Later class")).closest("li") as HTMLElement;
  expect(within(row).getByText("Upcoming")).toBeTruthy();
  expect(attendanceButton("Later class")).toBeNull();
});

it("the button follows the lesson: Take for in progress and unmarked-ended, Continue once marking began, none for cancelled or completed", async () => {
  freezeClock(8, 30);
  vi.mocked(service.getDashboardLessons).mockResolvedValue([
    lessonAt("a", "Running class", "08:00", "09:00"),
    lessonAt("b", "Ended class", "07:00", "08:00"),
    lessonAt("c", "Marking class", "06:00", "07:00", { attendanceStarted: true }),
    lessonAt("d", "Cancelled class", "10:00", "11:00", { status: "cancelled" }),
    lessonAt("e", "Done class", "05:00", "06:00", { status: "completed" }),
  ]);
  renderPage();
  await screen.findByText("Running class");
  expect(attendanceButton("Running class")).not.toBeNull();
  expect(attendanceButton("Ended class")).not.toBeNull();
  expect(attendanceButton("Marking class")).toBeNull();
  const resume = continueButton("Marking class");
  expect(resume).not.toBeNull();
  expect(resume!.getAttribute("href")).toContain("/tutor/attendance?lessonId=c");
  expect(continueButton("Running class")).toBeNull();
  for (const name of ["Cancelled class", "Done class"]) {
    expect(attendanceButton(name)).toBeNull();
    expect(continueButton(name)).toBeNull();
  }
});

it("the badge colours separate the states: in progress is yellow, completed is green", async () => {
  freezeClock(8, 30);
  vi.mocked(service.getDashboardLessons).mockResolvedValue([
    lessonAt("a", "Running class", "08:00", "09:00"),
    lessonAt("e", "Done class", "05:00", "06:00", { status: "completed" }),
  ]);
  renderPage();
  await screen.findByText("Running class");
  expect(screen.getByText("In progress").closest(".pw-badge")!.className).toContain("pw-badge--warning");
  expect(screen.getByText("Completed").closest(".pw-badge")!.className).toContain("pw-badge--success");
});

it("the button appears when the lesson starts, without reloading the page", async () => {
  freezeClock(8, 30);
  vi.mocked(service.getDashboardLessons).mockResolvedValue([lessonAt("a", "Nine o'clock class", "09:00", "10:00")]);
  renderPage();
  const row = (await screen.findByText("Nine o'clock class")).closest("li") as HTMLElement;
  expect(attendanceButton("Nine")).toBeNull();
  await act(async () => {
    vi.advanceTimersByTime(31 * 60 * 1000);
  });
  expect(within(row).getByText("In progress")).toBeTruthy();
  expect(attendanceButton("Nine")).not.toBeNull();
});

it("the mock lessons show every state at any hour, and only the right ones offer attendance", () => {
  for (const [h, m] of [[0, 20], [6, 0], [12, 10], [18, 45]]) {
    const now = new Date(2026, 11, 23, h, m);
    const { today } = splitLessons(mockLessons(now), now);
    const phases = today.map((lesson) => lessonPhase(lesson, now));
    if (h === 12) {
      expect(new Set(phases)).toEqual(new Set(["completed", "awaiting-confirmation", "in-progress", "upcoming", "cancelled"]));
      // in progress and ended-but-unmarked yes; the one already being marked, upcoming, cancelled and completed no
      expect(today.filter((lesson) => canTakeAttendance(lesson, now)).map((lesson) => lesson.className)).toEqual(["Academic writing", "IELTS speaking"]);
    }
    for (const lesson of today) expect(lesson.startTime < lesson.endTime).toBe(true);
  }
});
