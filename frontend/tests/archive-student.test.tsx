import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StudentsPage } from "../src/pages/tutor/students";
import { ApiError } from "../src/services/api";
import * as service from "../src/features/students/student-service";

vi.mock("../src/features/students/student-service");
const student: service.Student = {
  id: "s1", fullName: "An Nguyen", status: "ACTIVE", linked: false, correctionNote: null,
  inviteState: "none", canInvite: false,
  phone: "0900000000", parentName: null, parentPhone: null, notes: null, email: null, parentEmail: null,
};
const lesson = {
  lessonId: "lesson1", className: "English", startsAt: "2026-01-15T01:00:00Z",
  endsAt: "2026-01-15T02:00:00Z", ongoing: false,
};
beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.mocked(service.listStudents).mockResolvedValue([student]);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

async function selectStudentAction(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name: "Actions for An Nguyen" }));
  await user.click(screen.getByRole("menuitem", { name }));
}

it("lists multiple classes with targeted links and restores focus on Escape", async () => {
  const user = userEvent.setup();
  vi.mocked(service.setStudentStatus).mockRejectedValueOnce(new ApiError(409, "Attendance", {
    code: "ATTENDANCE_PENDING", lessons: [lesson, { ...lesson, lessonId: "lesson2", className: "Math" }],
  }));
  render(<StudentsPage />);
  const trigger = await screen.findByRole("button", { name: "Actions for An Nguyen" });
  trigger.focus();
  await user.keyboard("{Enter}");
  await user.keyboard("{Enter}");
  expect(await screen.findByText(/An Nguyen has 2 past lessons/)).toBeTruthy();
  expect(screen.getAllByText(/08:00/)).toHaveLength(2);
  for (const [i, name] of ["English", "Math"].entries()) {
    const link = screen.getByRole("link", { name: new RegExp("Review attendance for " + name) });
    expect(link.getAttribute("href")).toBe("/tutor/attendance?lessonId=lesson" + (i + 1) + "&studentId=s1");
  }
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it("waits for an ongoing lesson without offering an early attendance action", async () => {
  const user = userEvent.setup();
  vi.mocked(service.setStudentStatus).mockRejectedValueOnce(new ApiError(409, "Wait", {
    code: "LESSON_IN_PROGRESS", lessons: [{ ...lesson, ongoing: true }],
  }));
  render(<StudentsPage />);
  await selectStudentAction(user, "Archive");
  expect(await screen.findByText(/Wait until it ends/)).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Review attendance/ })).toBeNull();
  await user.click(screen.getByText("Cancel"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("handles errors, guards duplicate submissions and retries successfully", async () => {
  const user = userEvent.setup();
  let finish!: (value: service.Student) => void;
  vi.mocked(service.setStudentStatus).mockRejectedValueOnce(new Error("Try again"))
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(<StudentsPage />);
  await selectStudentAction(user, "Archive");
  expect(await screen.findByText("Try again")).toBeTruthy();
  await selectStudentAction(user, "Archive");
  await user.click(screen.getByRole("button", { name: "Actions for An Nguyen" }));
  expect((screen.getByRole("menuitem", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  expect(service.setStudentStatus).toHaveBeenCalledTimes(2);
  finish({ ...student, status: "ARCHIVED" });
  expect(await screen.findByText("Student archived")).toBeTruthy();
});

it("restores the profile without calling an enrollment endpoint", async () => {
  vi.mocked(service.listStudents).mockResolvedValue([{ ...student, status: "ARCHIVED" }]);
  vi.mocked(service.setStudentStatus).mockResolvedValueOnce(student);
  const user = userEvent.setup();
  render(<StudentsPage />);
  await user.selectOptions(await screen.findByLabelText("Student status"), "ARCHIVED");
  await selectStudentAction(user, "Restore");
  expect(service.setStudentStatus).toHaveBeenCalledWith("s1", "ACTIVE");
  expect(await screen.findByText("Student restored")).toBeTruthy();
});

it("uses the singular pending count for a single lesson", async () => {
  const user = userEvent.setup();
  vi.mocked(service.setStudentStatus).mockRejectedValueOnce(new ApiError(409, "Attendance", {
    code: "ATTENDANCE_PENDING", lessons: [lesson],
  }));
  render(<StudentsPage />);
  await selectStudentAction(user, "Archive");
  expect(await screen.findByText(/1 past lesson with pending attendance/)).toBeTruthy();
});

it.each(["BOOKING_CONFLICT", "PRIVATE_LESSON_CONFLICT"])("links %s to the exact Vietnam calendar day", async code => {
  const user = userEvent.setup();
  vi.mocked(service.setStudentStatus).mockRejectedValueOnce(new ApiError(409, "Review this lesson.", {
    code, lessons: [{ ...lesson, startsAt: "2026-01-14T17:15:00Z" }],
  }));
  render(<StudentsPage />);
  await selectStudentAction(user, "Archive");
  const link = await screen.findByRole("link", { name: "Review English in Calendar" });
  expect(link.getAttribute("href")).toBe("/tutor/calendar?lessonId=lesson1&calendarDate=2026-01-15");
  expect(screen.queryByRole("dialog")).toBeNull();
});
