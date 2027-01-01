import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { ClassesPage } from "../src/pages/tutor/classes";
import { TutorClassMembersPage } from "../src/pages/tutor/class-members";
import * as classService from "../src/services/class-service";
import type { ClassItem } from "../src/services/class-service";

vi.mock("../src/services/class-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/services/class-service")>()),
  fetchClasses: vi.fn(),
  fetchClass: vi.fn(),
  fetchClassMembers: vi.fn(),
  updateClass: vi.fn(),
  generateClassCode: vi.fn(),
}));

const CLASS: ClassItem = {
  id: "cls-1", tutorId: "t-1", name: "Toán 9", subject: null, description: null, coverImagePath: null,
  classType: "FIXED_GROUP", tuitionPolicy: "FIXED_MONTHLY", tuitionAmount: 500000, capacity: 8,
  totalSessions: null, selfEnrollmentEnabled: true, publicCode: null, enrollmentCount: 2,
  status: "PUBLISHED", publishedAt: null, archivedAt: null, createdAt: "", updatedAt: "",
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

function renderOverview(cls: ClassItem) {
  vi.mocked(classService.fetchClass).mockResolvedValue(cls);
  vi.mocked(classService.fetchClassMembers).mockResolvedValue({
    class: { ...cls, activeStudentCount: 2, scheduledLessonCount: 0 }, items: [], recurringSchedules: [],
  });
  render(<MemoryRouter initialEntries={["/tutor/classes/cls-1"]}>
    <Routes><Route path="/tutor/classes/:classId" element={<TutorClassMembersPage />} /></Routes>
  </MemoryRouter>);
}

it("generates a code, shows it on the overview, and asks before replacing it", async () => {
  vi.mocked(classService.generateClassCode)
    .mockResolvedValueOnce({ ...CLASS, publicCode: "K7MPX2QA", enrollmentCount: 0 })
    .mockResolvedValueOnce({ ...CLASS, publicCode: "B3NRT8WY", enrollmentCount: 0 });
  const user = userEvent.setup();
  renderOverview(CLASS);

  await user.click(await screen.findByRole("button", { name: "Class code" }));
  await user.click(screen.getByRole("button", { name: "Generate code" }));
  await waitFor(() => expect(screen.getByRole("status", { name: "Class code" }).textContent).toBe("K7MPX2QA"));
  expect(screen.getByText("Active students").nextElementSibling?.textContent).toBe("2");

  await user.click(screen.getByRole("button", { name: "Replace with a new code" }));
  expect(classService.generateClassCode).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Replace code" }));
  await waitFor(() => expect(screen.getByRole("status", { name: "Class code" }).textContent).toBe("B3NRT8WY"));

  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.getByText("B3NRT8WY")).toBeTruthy();
});

it("explains why a code does not work yet and fixes it in place", async () => {
  const closed = { ...CLASS, publicCode: "K7MPX2QA", selfEnrollmentEnabled: false };
  vi.mocked(classService.updateClass).mockResolvedValue({ ...closed, selfEnrollmentEnabled: true });
  const user = userEvent.setup();
  renderOverview(closed);

  await user.click(await screen.findByRole("button", { name: "Class code" }));
  expect(screen.getByText("Self-enrollment is off")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Turn on" }));
  expect(classService.updateClass).toHaveBeenCalledWith("cls-1", { selfEnrollmentEnabled: true });
  await waitFor(() => expect(screen.queryByText("Self-enrollment is off")).toBeNull());
});

it("opens just the selected class from global search and restores all classes", async () => {
  vi.mocked(classService.fetchClasses).mockResolvedValue([CLASS, { ...CLASS, id: "other", name: "English" }]);
  render(<MemoryRouter><ClassesPage initialClassId="other" /></MemoryRouter>);
  expect((await screen.findByRole("link", { name: "English", exact: true })).getAttribute("href")).toBe("/tutor/classes/other");
  expect(screen.queryByRole("link", { name: "View students in English" })).toBeNull();
  expect(screen.queryByText(CLASS.name)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Show all classes" }));
  expect(screen.getByText(CLASS.name)).toBeTruthy();
});
